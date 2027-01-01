import os
import socket
import sys
import threading

import cv2
import numpy as np

KOREN = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
sys.path.append(os.path.join(KOREN, "PiPR"))
from koordinator import Zbiralnik, porazdeljeno, razdeli_na_pakete  # type: ignore
from obdelava import obdelaj_sliko  # type: ignore
from protokol import poslji, prejmi  # type: ignore


# sporocilo pride cez vticnico nespremenjeno, tudi s praznim delom
def test_protokol():
	a, b = socket.socketpair()
	with a, b:
		poslji(a, {"tip": "paket", "imena": ["č.jpg", "b.jpg"]}, [b"abc", b""])
		glava, podatki = prejmi(b)
	assert glava["imena"] == ["č.jpg", "b.jpg"]
	assert podatki == [b"abc", b""]


# zadnji paket je lahko manjsi
def test_razdeli_na_pakete():
	assert razdeli_na_pakete(["a", "b", "c"], 2) == [["a", "b"], ["c"]]


# pokvarjena ali prazna slika ne sme podreti delavca
def test_obdelaj_pokvarjeno_sliko():
	assert obdelaj_sliko(("x.jpg", b"ni slika")) == ("x.jpg", [])
	assert obdelaj_sliko(("x.jpg", b"")) == ("x.jpg", [])


# ce en delavec odpade, vse slike dobi drugi
def test_odpadli_delavec(tmp_path):
	poti = [str(tmp_path / f"{i}.jpg") for i in range(5)]
	for pot in poti:
		with open(pot, "wb") as f: f.write(b"slika")

	# lazni delavec: za vsako sliko vrne 4 rezultate; pokvarjeni takoj zapre povezavo
	def delavec(streznik, pokvarjen):
		sock, _ = streznik.accept()
		with sock:
			if pokvarjen: return
			while True:
				try: glava, slike = prejmi(sock)
				except ConnectionError: return
				poslji(sock, {"stevila": [4] * len(slike), "cas_s": 0.1}, [b"png"] * 4 * len(slike))

	with socket.create_server(("127.0.0.1", 0)) as dober, socket.create_server(("127.0.0.1", 0)) as slab:
		# dober delavec sprejme vec povezav, ker koordinator lahko poskusi znova
		def dober_zanka():
			while True:
				try: delavec(dober, False)
				except OSError: return
		threading.Thread(target=dober_zanka, daemon=True).start()
		threading.Thread(target=delavec, args=(slab, True), daemon=True).start()
		naslovi = [f"127.0.0.1:{s.getsockname()[1]}" for s in (slab, dober)]
		z       = Zbiralnik(str(tmp_path / "izhod"))
		porazdeljeno(poti, naslovi, 2, z, str(tmp_path))
	assert len(z.imena) == 20
	assert z.po_delavcih == {naslovi[1]: 5}


# registracija 6 slik brez obraza vrne, da obraz ni zaznan, in ne shrani modela
def test_registracija_brez_obraza(tmp_path, monkeypatch):
	monkeypatch.setenv("FACE_MODELS_DIR", str(tmp_path))
	monkeypatch.syspath_prepend(os.path.join(KOREN, "RAI", "face-service"))
	import face_logic  # type: ignore
	monkeypatch.setattr(face_logic.koordinator, "SEZNAM_DELAVCEV", str(tmp_path / "ni.txt"))

	slika = cv2.imencode(".jpg", np.zeros((200, 200, 3), np.uint8))[1].tobytes()
	assert face_logic.enroll(1, [slika] * 6) == {"ok": False, "reason": "obraz_ni_zaznan", "used": 0, "skipped": 6}
	assert os.listdir(tmp_path) == []
