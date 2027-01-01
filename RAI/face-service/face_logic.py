"""
logika za prepoznavo obraza -> orv lbph

model na uporabnika: vsak uporabnik dobi models/lbph_<user_id>.yml,
treniran na registracijskih slikah.

enroll in verify zaganjata isti postopek: zaznaj obraz -> obrezi ->
clahe obdelava -> resize. enroll ga porazdeli med delavce (PiPR).
"""

import os
import sys
import tempfile

import cv2
import numpy as np

# pot do ORV skript (lokalno ../../ORV, v dockerju prek ORV_PATH)
ORV_PATH = os.environ.get(
    "ORV_PATH", os.path.join(os.path.dirname(__file__), "..", "..", "ORV")
)
if ORV_PATH not in sys.path:
    sys.path.insert(0, ORV_PATH)

# deljena obdelava iz ORV (procesiraj_slike.py)
try:
    from procesiraj_slike import izboljsaj_kontrast_obraza
except ImportError as e:
    raise RuntimeError(
        f"ne najdem ORV skript v '{ORV_PATH}'. "
        f"nastavi ORV_PATH ali primontiraj mapo ORV. ({e})"
    )

# porazdeljena obdelava registracijskih slik (v dockerju prek PIPR_PATH)
sys.path.insert(0, os.environ.get(
    "PIPR_PATH", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "PiPR")
))
import koordinator  # noqa: E402

# nastavitve (lahko prek env)
MODELS_DIR = os.environ.get(
    "FACE_MODELS_DIR", os.path.join(os.path.dirname(__file__), "models")
)
THRESHOLD = float(os.environ.get("FACE_THRESHOLD", "50"))  # nizje = strozje
FACE_SIZE = (200, 200)
TARGET_LABEL = 1

# lbph params (isto ko orv train_lbph.py)
LBPH_PARAMS = {"radius": 1, "neighbors": 8, "grid_x": 8, "grid_y": 8}

os.makedirs(MODELS_DIR, exist_ok=True)

# haar kaskada, prilozena opencv-ju
_CASCADE_PATH = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
_face_cascade = cv2.CascadeClassifier(_CASCADE_PATH)

# preprost predpomnilnik, da ne nalagamo .yml ob vsakem verify
_model_cache = {}  # user_id -> (cas_spremembe, model)


def _model_path(user_id):
    return os.path.join(MODELS_DIR, f"lbph_{user_id}.yml")


def decode_image(raw_bytes):
    # surovi bajti -> bgr slika, ali None ce dekodiranje ne uspe
    arr = np.frombuffer(raw_bytes, np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def detect_and_prepare(bgr_image):
    # zaznaj najvecji obraz, obrezi, obdelaj in resize; vrne sivo sliko ali None
    gray = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2GRAY)
    faces = _face_cascade.detectMultiScale(
        gray, scaleFactor=1.1, minNeighbors=5, minSize=(80, 80)
    )
    if len(faces) == 0:
        return None

    x, y, w, h = max(faces, key=lambda f: f[2] * f[3])  # najvecji obraz
    face_bgr = bgr_image[y:y + h, x:x + w]
    processed = izboljsaj_kontrast_obraza(face_bgr)
    return cv2.resize(processed, FACE_SIZE)


def _process_images(image_bytes_list):
    # obdela slike na delavcih iz PiPR/delavci.txt; vrne (ucni vzorci, stevilo slik z obrazom)
    with tempfile.TemporaryDirectory() as tmp:
        vhod = os.path.join(tmp, "vhod")
        izhod = os.path.join(tmp, "izhod")
        os.makedirs(vhod)
        for i, raw in enumerate(image_bytes_list):
            with open(os.path.join(vhod, f"{i}.jpg"), "wb") as f:
                f.write(raw)

        zbiralnik = koordinator.Zbiralnik(izhod)
        poti = koordinator.najdi_slike(vhod)
        delavci = koordinator.preberi_delavce()
        if delavci:
            koordinator.porazdeljeno(poti, delavci, 1, zbiralnik, vhod)
        else:
            koordinator.lokalno(poti, zbiralnik, vhod)
        print(f"obdelava slik: {zbiralnik.po_delavcih}", flush=True)

        imena = sorted(os.listdir(izhod))
        # np.fromfile namesto cv2.imread, ker ta na Windows ne podpira sumnikov v poti
        samples = [cv2.imdecode(np.fromfile(os.path.join(izhod, ime), np.uint8), cv2.IMREAD_GRAYSCALE) for ime in imena]
        return samples, sum(ime.endswith("_osnovna.png") for ime in imena)


def _load_model(user_id):
    # nalozi uporabnikov model (predpomnilnik glede na cas spremembe)
    path = _model_path(user_id)
    if not os.path.exists(path):
        return None

    mtime = os.path.getmtime(path)
    cached = _model_cache.get(user_id)
    if cached and cached[0] == mtime:
        return cached[1]

    model = cv2.face.LBPHFaceRecognizer_create(**LBPH_PARAMS)
    model.read(path)
    _model_cache[user_id] = (mtime, model)
    return model


def enroll(user_id, image_bytes_list):
    # nauci (ali znova nauci) uporabnikov model iz registracijskih slik
    samples, used = _process_images(image_bytes_list)
    skipped = len(image_bytes_list) - used

    if used == 0:
        return {"ok": False, "reason": "obraz_ni_zaznan", "used": 0, "skipped": skipped}

    model = cv2.face.LBPHFaceRecognizer_create(**LBPH_PARAMS)
    labels = np.array([TARGET_LABEL] * len(samples))
    model.train(samples, labels)
    model.save(_model_path(user_id))
    _model_cache.pop(user_id, None)  # pocisti predpomnilnik

    return {
        "ok": True,
        "used": used,
        "skipped": skipped,
        "training_samples": len(samples),
    }


def verify(user_id, image_bytes):
    """preveri, ali se slika ujema z uporabnikovim modelom"""
    model = _load_model(user_id)
    if model is None:
        return {"status": "ni_modela", "enrolled": False}

    img = decode_image(image_bytes)
    if img is None:
        return {"status": "obraz_ni_zaznan", "confidence": None}

    face = detect_and_prepare(img)
    if face is None:
        return {"status": "obraz_ni_zaznan", "confidence": None}

    label, confidence = model.predict(face)
    confirmed = label == TARGET_LABEL and confidence < THRESHOLD

    # statusi ustrezajo enumu login_status v bazi
    return {
        "status": "uspesno" if confirmed else "zavrnjeno_nizek_ujemanje",
        "confirmed": confirmed,
        "confidence": round(float(confidence), 2),
        "threshold": THRESHOLD,
    }
