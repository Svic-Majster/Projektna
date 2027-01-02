"""
KOORDINATOR - glavni proces, ki ima slike.
Razdeli slike na pakete, jih poslje delavcem, zbere rezultate in (z --model) vrne odlocitev.
Naslovi delavcev so v delavci.txt (en na vrstico), uporablja jih tudi face-service.

Zagon:
    python koordinator.py --vhod slike
    python koordinator.py --vhod slike --lokalno     # en proces, za primerjavo casa
"""

import argparse
import os
import queue
import socket
import threading
import time

import cv2
import numpy as np

from obdelava import VARIANTE, obdelaj_sliko
from protokol import poslji, prejmi

SEZNAM_DELAVCEV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "delavci.txt")
PORT            = 5000
KONCNICE        = (".jpg", ".jpeg", ".png")
PRAG            = 50  # isti kot FACE_THRESHOLD v face-service, nizje = strozje


# vrne naslove delavcev iz delavci.txt, prazen seznam ce datoteke ni
def preberi_delavce() -> list[str]:
	if not os.path.exists(SEZNAM_DELAVCEV): return []
	with open(SEZNAM_DELAVCEV) as f: return f.read().split()


# vrne poti vseh slik v mapi in podmapah
def najdi_slike(mapa: str) -> list[str]:
	return sorted(os.path.join(m, d) for m, _, datoteke in os.walk(mapa) for d in datoteke if d.lower().endswith(KONCNICE))


# razdeli seznam poti na pakete dane velikosti
def razdeli_na_pakete(poti: list[str], velikost: int) -> list[list[str]]:
	return [poti[i:i + velikost] for i in range(0, len(poti), velikost)]


# prebere surove bajte datoteke
def preberi(pot: str) -> bytes:
	with open(pot, "rb") as f: return f.read()


# enolicno ime slike, tudi ce je v podmapi
def ime_slike(pot: str, vhod: str) -> str:
	return os.path.relpath(pot, vhod).replace(os.sep, "__")


# zbira rezultate iz vec niti in jih shranjuje v mapo
class Zbiralnik:
	def __init__(self, izhod: str) -> None:
		self.izhod       = izhod
		self.lock        = threading.Lock()
		self.imena       = set()  # shranjene slike
		self.cas_s       = 0.0    # skupni cas obdelave pri vseh delavcih
		self.po_delavcih = {}     # naslov -> stevilo slik
		os.makedirs(izhod, exist_ok=True)

	# shrani eno obdelano sliko
	def dodaj(self, ime: str, slika_png: bytes, cas_s: float) -> None:
		with open(os.path.join(self.izhod, ime + ".png"), "wb") as f: f.write(slika_png)
		with self.lock:
			self.imena.add(ime)
			self.cas_s += cas_s

	# zabelezi, koliko slik je obdelal delavec
	def prestej(self, delavec: str, stevilo: int) -> None:
		with self.lock: self.po_delavcih[delavec] = self.po_delavcih.get(delavec, 0) + stevilo


# nit za enega delavca: jemlje pakete iz vrste, dokler ni prazna; ob napaki paket vrne in delavca izloci
def nit_delavca(naslov: str, vrsta: queue.Queue, zbiralnik: Zbiralnik, vhod: str, aktivni: list[str]) -> None:
	paket = None
	try:
		host, _, port = naslov.partition(":")
		with socket.create_connection((host, int(port or PORT)), timeout=3) as sock:
			sock.settimeout(300)  # pocasen racunalnik lahko paket obdeluje dlje
			while True:
				try: paket = vrsta.get_nowait()
				except queue.Empty: return

				imena = [ime_slike(p, vhod) for p in paket]
				poslji(sock, {"tip": "paket", "imena": imena}, [preberi(p) for p in paket])
				glava, obdelane = prejmi(sock)

				png = iter(obdelane)
				for ime, stevilo in zip(imena, glava["stevila"]):
					for varianta in VARIANTE[:stevilo]: zbiralnik.dodaj(f"{ime}_{varianta}", next(png), glava["cas_s"] / len(obdelane))
				zbiralnik.prestej(naslov, len(paket))
				paket = None
	except (OSError, ValueError, KeyError) as e:
		print(f"[koordinator] delavec {naslov} izlocen: {e}", flush=True)
		aktivni.remove(naslov)
		if paket: vrsta.put(paket)


# obdela slike zaporedno na tem racunalniku
def lokalno(poti: list[str], zbiralnik: Zbiralnik, vhod: str) -> None:
	for pot in poti:
		zacetek       = time.perf_counter()
		ime, obdelane = obdelaj_sliko((ime_slike(pot, vhod), preberi(pot)))
		cas_s         = time.perf_counter() - zacetek
		for varianta, png in zip(VARIANTE, obdelane): zbiralnik.dodaj(f"{ime}_{varianta}", png, cas_s / len(obdelane))
	zbiralnik.prestej("ta racunalnik", len(poti))


# obdela slike na delavcih; pakete odpadlih delavcev dobijo ostali, ce ni nobenega, jih obdela ta racunalnik
def porazdeljeno(poti: list[str], delavci: list[str], velikost: int, zbiralnik: Zbiralnik, vhod: str) -> None:
	vrsta   = queue.Queue()
	aktivni = list(dict.fromkeys(delavci))  # brez podvojenih
	for paket in razdeli_na_pakete(poti, velikost): vrsta.put(paket)

	while aktivni and not vrsta.empty():
		niti = [threading.Thread(target=nit_delavca, args=(d, vrsta, zbiralnik, vhod, aktivni)) for d in aktivni]
		for n in niti: n.start()
		for n in niti: n.join()

	preostale = []
	while not vrsta.empty(): preostale += vrsta.get()
	if preostale:
		print(f"[koordinator] OPOZORILO: ni delavcev, {len(preostale)} slik obdela ta racunalnik", flush=True)
		lokalno(preostale, zbiralnik, vhod)


# primerja obraze z LBPH modelom uporabnika; vrne povprecno oceno (nizja = boljse ujemanje)
def povprecna_ocena(zbiralnik: Zbiralnik, pot_modela: str) -> float:
	model = cv2.face.LBPHFaceRecognizer_create()
	model.read(pot_modela)
	ocene = []
	for ime in sorted(zbiralnik.imena):
		if not ime.endswith("_osnovna"): continue
		# imdecode namesto imread, ker ta na Windows ne podpira sumnikov v poti
		slika = cv2.imdecode(np.frombuffer(preberi(os.path.join(zbiralnik.izhod, ime + ".png")), np.uint8), cv2.IMREAD_GRAYSCALE)
		ocene.append(model.predict(slika)[1])
	return sum(ocene) / len(ocene)


# prebere argumente (kar manjka, vprasa), zazene obdelavo in izpise rezultat
def main() -> None:
	p = argparse.ArgumentParser(description="Koordinator porazdeljene obdelave slik")
	p.add_argument("--vhod", help="mapa s slikami")
	p.add_argument("--izhod", default="izhod")
	p.add_argument("--paket", type=int, default=16, help="stevilo slik v paketu")
	p.add_argument("--model", help="LBPH model uporabnika (.yml) za odlocitev")
	p.add_argument("--delavci", nargs="+", help="naslovi delavcev (privzeto iz delavci.txt)")
	p.add_argument("--lokalno", action="store_true", help="en proces, brez omrezja")
	a = p.parse_args()
	if a.paket < 1: p.error("--paket mora biti vsaj 1")

	delavci = a.delavci or preberi_delavce()
	if not a.lokalno and not delavci:
		delavci = input("Naslovi delavcev (loci jih s presledkom): ").split()
		if not delavci: raise SystemExit("ni delavcev, uporabi --lokalno")
		with open(SEZNAM_DELAVCEV, "w") as f: f.write("\n".join(delavci) + "\n")

	vhod = a.vhod or input("Mapa s slikami: ").strip().strip("\"'")
	poti = najdi_slike(vhod)
	if not poti: raise SystemExit(f"v mapi {vhod} ni slik")

	cv2.setNumThreads(1)  # posteno primerjanje: en proces = eno jedro
	zbiralnik = Zbiralnik(a.izhod)
	zacetek   = time.perf_counter()
	if a.lokalno: lokalno(poti, zbiralnik, vhod)
	else: porazdeljeno(poti, delavci, a.paket, zbiralnik, vhod)
	skupaj_s = time.perf_counter() - zacetek

	obrazov = len(zbiralnik.imena) // len(VARIANTE)
	for delavec, stevilo in zbiralnik.po_delavcih.items(): print(f"{delavec}: {stevilo} slik")
	print(f"slik: {len(poti)}, obrazov: {obrazov}, cas: {skupaj_s:.2f} s")

	if a.model and obrazov == 0: print("odlocitev: ZAVRNJEN (obraz ni zaznan)")
	elif a.model:
		ocena = povprecna_ocena(zbiralnik, a.model)
		print(f"odlocitev: {'POTRJEN' if ocena < PRAG else 'ZAVRNJEN'} (povprecna ocena {ocena:.1f}, prag {PRAG})")


if __name__ == "__main__": main()