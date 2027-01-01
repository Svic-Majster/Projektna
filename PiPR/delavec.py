"""
DELAVEC - tece na vsakem racunalniku, ki pomaga pri obdelavi.
Prejme paket slik, ga obdela na vseh jedrih in vrne rezultate.

Zagon: python delavec.py
"""

import argparse
import multiprocessing as mp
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
				glava, slike = prejmi(sock)
				zacetek      = time.perf_counter()
				rezultati    = pool.map(obdelaj_sliko, list(zip(glava["imena"], slike)))
				cas_s        = time.perf_counter() - zacetek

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


# zazene procese in caka na koordinatorje, vsak dobi svojo nit
def main() -> None:
	p = argparse.ArgumentParser(description="Delavec za porazdeljeno obdelavo slik")
	p.add_argument("--host", default="0.0.0.0")
	p.add_argument("--port", type=int, default=5000)
	p.add_argument("--procesi", type=int, default=os.cpu_count())
	a = p.parse_args()

	with mp.Pool(a.procesi, initializer=pripravi_proces) as pool, socket.create_server((a.host, a.port)) as streznik:
		streznik.settimeout(1)  # da Ctrl+C deluje tudi na Windows
		print(f"[delavec] naslov tega racunalnika: {moj_naslov()}:{a.port} ({a.procesi} procesov)", flush=True)
		print("[delavec] caka na koordinatorja, okno pusti odprto (konec: Ctrl+C)", flush=True)
		while True:
			try: sock, naslov = streznik.accept()
			except TimeoutError: continue
			sock.settimeout(None)
			threading.Thread(target=obravnavaj_povezavo, args=(sock, naslov[0], pool), daemon=True).start()


if __name__ == "__main__":
	try: main()
	except KeyboardInterrupt: print("\n[delavec] ustavljen")
