# PiPR – porazdeljena obdelava slik obrazov

Koordinator razdeli slike na pakete in jih po TCP pošlje delavcem na drugih računalnikih.
Vsak delavec obdela svoj paket na vseh jedrih (`multiprocessing`) in vrne obdelane slike.
Računalniki imajo lahko Windows ali Linux, tudi mešano.

| Datoteka | Vloga |
|---|---|
| `protokol.py` | pošiljanje in prejemanje sporočil po TCP |
| `koordinator.py` | razdelitev, pošiljanje, zbiranje, odločitev |
| `delavec.py` | sprejem paketov in vzporedna obdelava |
| `obdelava.py` | obdelava ene slike (enaka kot v `RAI/face-service`) |
| `zazeni.bat`, `zazeni.sh` | pripravi Python okolje in zažene delavca ali koordinatorja |

Prost delavec dobi naslednji paket, zato hitrejši računalnik obdela več.
Če delavec odpade, njegov paket dobi drug delavec; če ni nobenega, ga obdela koordinator sam.

## Zagon

Potrebuješ Python in ta repozitorij. Vsi računalniki naj bodo v istem omrežju.

1. Na vsakem računalniku, ki pomaga, zaženi `zazeni.bat` (Linux: `./zazeni.sh`) in izberi **1**.
   Če požarni zid vpraša, dovoli dostop. Izpiše se naslov računalnika.
2. Na glavnem računalniku zaženi isto datoteko in izberi **2**. Vpiši naslove delavcev in mapo s slikami.

Naslovi se shranijo v `delavci.txt` (en na vrstico). Za nov računalnik dodaj vrstico.
Če naj pomaga tudi glavni računalnik, na njem v drugem oknu zaženi še delavca in dodaj njegov naslov.

Primerjava z enim procesom (pohitritev = ta čas / čas z delavci):

```bash
.venv/bin/python koordinator.py --vhod slike --lokalno        # Windows: .venv\Scripts\python
```

Z `--model lbph_<user_id>.yml` (model iz face-service) izpiše še odločitev `POTRJEN` / `ZAVRNJEN`
glede na povprečno oceno vseh slik (nižja = boljše ujemanje, prag 50).

## Povezava z mobilno aplikacijo

Pri registraciji obraza aplikacija zajame 6 slik (2x naravnost, 2x levo, 2x desno):

`aplikacija → backend /face-enroll → face-service /enroll → delavci → model uporabnika`

Face-service uporabi delavce iz `delavci.txt`, tudi v Dockerju. Brez te datoteke slike obdela sam.

Povezava ni šifrirana in nima prijave, zato delavce zaganjaj samo v zaupanja vrednem omrežju (ali prek VPN).
