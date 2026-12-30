# RAI – backend, spletni vmesnik, face-service in scraper

Pregled celotnega projekta je v [glavnem README](../README.md).

| Mapa | Namen |
| ---- | ----- |
| `backend/` | Express API, MQTT odjemalec, dostop do PostgreSQL |
| `frontend/` | spletni vmesnik, ki ga streže backend |
| [`face-service/`](face-service/README.md) | prepoznava obraza (FastAPI) |
| `scraper/` | zajem vremena (ARSO), zažene ga backend |
| `mosquitto/` | nastavitve MQTT brokerja |

## Podatkovni model

![PodatkovniModel](podatkovniModel.webp)

## Nastavitev

### 1. Datoteke `.env`

V mapi `RAI`:

```bash
cp .env.example .env
```

```bash
cp backend/.env.example backend/.env
```

V obeh nastavi isto `DB_PASSWORD`, v `backend/.env` pa še `MQTT_PASSWORD` in `JWT_SECRET`. Ključ ustvariš z:

```bash
openssl rand -hex 32
```

Brez `JWT_SECRET` backend ob vsakem zagonu ustvari nov ključ, zato se morajo uporabniki po ponovnem zagonu znova prijaviti.

### 2. Geslo za MQTT

Broker brez datoteke `mosquitto/config/passwordfile` ne deluje. Uporabi isto ime in geslo kot v `MQTT_USER` in `MQTT_PASSWORD`:

```bash
docker run --rm -v "$PWD/mosquitto/config:/mosquitto/config" eclipse-mosquitto:2 mosquitto_passwd -b -c /mosquitto/config/passwordfile SvicMajsterAdmin tvoje_geslo
```

## Zagon v Dockerju

```bash
docker compose up --build -d
```

Naslove servisov znotraj Dockerja nastavi `docker-compose.yml`, zato lahko v `backend/.env` ostane `localhost`.

Testni podatki (skripto lahko poženeš večkrat):

```bash
docker compose exec backend node db/seed.js
```

## Lokalni razvoj

Backend teče lokalno, ostali servisi v Dockerju:

```bash
docker compose up -d db mosquitto faceid
```

```bash
cd backend && npm install && npm run dev
```

Scraper potrebuje Python in knjižnico `requests` (glej [`requirements.txt`](../requirements.txt)). Če `python3` ni na poti, nastavi `PYTHON_BIN`.

Preveri delovanje: <http://localhost:3000/api/health> in <http://localhost:3000>.

## Prijava in dostop

- `POST /api/auth/login` in `/api/auth/face-login` vrneta `token` in `mqtt_token`.
- REST zahtevki in Socket.IO uporabljajo `token` (`Authorization: Bearer <token>`).
- MQTT sporočila `app/workouts/*` morajo vsebovati polje `token` z vrednostjo `mqtt_token`. Uporabnika določi žeton.
- Uporabnik vidi in spreminja samo svoje podatke, lestvico skupine pa vidijo samo člani.

## Prekinjena povezava med treningom

Če telefon izgubi povezavo, backend počaka 5 minut. Če se naprava ne oglasi, trening zaključi s časom in razdaljo iz prejetih GPS točk.
