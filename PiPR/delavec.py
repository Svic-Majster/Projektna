"""
DELAVEC - tece na vsakem racunalniku, ki pomaga pri obdelavi.
Prejme paket slik, ga obdela na vseh jedrih in vrne rezultate.

Zagon: python delavec.py
"""

import argparse
import multiprocessing as mp
from multiprocessing.pool import ThreadPool
import os
import signal
import socket
import threading
import time

import cv2

from obdelava import obdelaj_sliko
from protokol import poslji, prejmi


# priprava vsakega procesa: en proces = eno jedro, Ctrl+C obravnava glavni proces
def pripravi_proces() -> None:
	cv2.setNumThreads(1)
	signal.signal(signal.SIGINT, signal.SIG_IGN)


# vrne naslov tega racunalnika v lokalnem omrezju
def moj_naslov() -> str:
	try:
		with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
			s.connect(("192.0.2.1", 9))  # UDP: nic se ne poslje, sistem samo izbere omrezje
			return s.getsockname()[0]
	except OSError: return "ni omrezja"


# obdeluje pakete enega koordinatorja, dokler ta ne zapre povezave
def obravnavaj_povezavo(sock: socket.socket, naslov: str, pool) -> None:
	print(f"[delavec] povezan {naslov}", flush=True)
	try:
		with sock:
			while True:
				t0           = time.perf_counter()
				glava, slike = prejmi(sock)
				mb           = sum(len(s) for s in slike) / 1e6
				print(f"[delavec] prejel {len(slike)} slik ({mb:.1f} MB) v {time.perf_counter() - t0:.2f} s, obdelujem ...", flush=True)
				zacetek      = time.perf_counter()
				rezultati    = pool.map(obdelaj_sliko, list(zip(glava["imena"], slike)))
				cas_s        = time.perf_counter() - zacetek
				print(f"[delavec] obdelano v {cas_s:.2f} s, posiljam nazaj ...", flush=True)

				# "stevila" pove, koliko obdelanih slik pripada posameznemu imenu
				odgovor = {
					"tip": "rezultat",
					"imena": [ime for ime, _ in rezultati],
					"stevila": [len(obdelane) for _, obdelane in rezultati],
					"cas_s": cas_s,
				}
				poslji(sock, odgovor, [png for _, obdelane in rezultati for png in obdelane])
				print(f"[delavec] {len(slike)} slik v {cas_s:.2f} s", flush=True)
	except (OSError, ValueError, KeyError) as e: print(f"[delavec] {naslov}: {e}", flush=True)


# ob zagonu preveri, ali procesi delujejo (obdelajo majhno testno sliko); vrne True/False
def procesi_delujejo(pool, stevilo: int) -> bool:
	import numpy as np
	testna = cv2.imencode(".jpg", np.full((100, 100, 3), 128, np.uint8))[1].tobytes()
	print("[delavec] preizkus procesov ...", flush=True)
	try:
		pool.map_async(obdelaj_sliko, [("test", testna)] * stevilo).get(timeout=60)
		return True
	except Exception as e:
		print(f"[delavec] procesi ne delujejo ({type(e).__name__}), uporabim niti", flush=True)
		return False


# vrne bazen procesov; ce ti na tem racunalniku ne delujejo (npr. Anaconda + venv na Windows),
# bazen niti - OpenCV med obdelavo sprosti GIL, zato niti tecejo vzporedno na vec jedrih
def ustvari_bazen(stevilo: int):
	pool = mp.Pool(stevilo, initializer=pripravi_proces)
	if procesi_delujejo(pool, stevilo): return pool, "procesov"
	pool.terminate()
	cv2.setNumThreads(1)
	return ThreadPool(stevilo), "niti"


# zazene bazen in caka na koordinatorje, vsak dobi svojo nit
def main() -> None:
	p = argparse.ArgumentParser(description="Delavec za porazdeljeno obdelavo slik")
	p.add_argument("--host", default="0.0.0.0")
	p.add_argument("--port", type=int, default=5000)
	p.add_argument("--procesi", type=int, default=os.cpu_count())
	a = p.parse_args()

	pool, vrsta = ustvari_bazen(a.procesi)
	with pool, socket.create_server((a.host, a.port)) as streznik:
		streznik.settimeout(1)  # da Ctrl+C deluje tudi na Windows
		print(f"[delavec] naslov tega racunalnika: {moj_naslov()}:{a.port} ({a.procesi} {vrsta})", flush=True)
		print("[delavec] caka na koordinatorja, okno pusti odprto (konec: Ctrl+C)", flush=True)
		while True:
			try: sock, naslov = streznik.accept()
			except TimeoutError: continue
			sock.settimeout(None)
			threading.Thread(target=obravnavaj_povezavo, args=(sock, naslov[0], pool), daemon=True).start()


if __name__ == "__main__":
	try: main()
	except KeyboardInterrupt: print("\n[delavec] ustavljen")