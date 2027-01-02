"""
Obdelava ene slike, enaka kot v face-service:
zaznaj obraz -> obrezi -> blur + sivinska + CLAHE -> resize -> augmentacija.
"""

import os
import sys

import cv2
import numpy as np

# skupna koda iz ORV (v dockerju prek ORV_PATH)
sys.path.insert(0, os.environ.get("ORV_PATH", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ORV")))
from procesiraj_slike import augmentiraj_svetlost, izboljsaj_kontrast_obraza  # noqa: E402

VELIKOST_OBRAZA = (200, 200)
NAJVECJA_STRAN  = 1000  # vecje slike (npr. z mobitela) pomanjsamo, sicer je iskanje obraza zelo pocasno
VARIANTE        = ["osnovna", "temno", "svetlo", "zrcaljeno"]  # vrstni red izhoda obdelaj_sliko

kaskada = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))


# (ime, surovi bajti) -> (ime, PNG slike v vrstnem redu VARIANTE); prazen seznam = ni obraza ali pokvarjena slika
def obdelaj_sliko(argumenti: tuple[str, bytes]) -> tuple[str, list[bytes]]:
	ime, surovo = argumenti
	if not surovo: return ime, []
	slika = cv2.imdecode(np.frombuffer(surovo, np.uint8), cv2.IMREAD_COLOR)
	if slika is None: return ime, []
	faktor = NAJVECJA_STRAN / max(slika.shape[:2])
	if faktor < 1: slika = cv2.resize(slika, None, fx=faktor, fy=faktor, interpolation=cv2.INTER_AREA)

	siva   = cv2.cvtColor(slika, cv2.COLOR_BGR2GRAY)
	obrazi = kaskada.detectMultiScale(siva, scaleFactor=1.1, minNeighbors=5, minSize=(80, 80))
	if len(obrazi) == 0: return ime, []

	x, y, w, h = max(obrazi, key=lambda o: o[2] * o[3])  # najvecji obraz
	obraz      = cv2.resize(izboljsaj_kontrast_obraza(slika[y:y + h, x:x + w]), VELIKOST_OBRAZA)
	slike      = [obraz, augmentiraj_svetlost(obraz, 0.7), augmentiraj_svetlost(obraz, 1.3), cv2.flip(obraz, 1)]
	return ime, [cv2.imencode(".png", s)[1].tobytes() for s in slike]