# PiPR – porazdeljena obdelava slik obrazov

Koordinator razdeli slike na pakete in jih po TCP pošlje delavcem na drugih računalnikih.
Vsak delavec obdela svoj paket na vseh jedrih (`multiprocessing`) in vrne obdelane slike.
Če procesi na računalniku ne delujejo (npr. Python iz Anaconde na Windows), delavec sam preklopi na niti;
OpenCV med obdelavo sprosti GIL, zato tudi niti tečejo vzporedno.
Slike, večje od 1000 px (npr. z mobitela), se pred iskanjem obraza pomanjšajo.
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

Naslovi se shranijo v `delavci.txt` (en na vrstico). Za nov računalnik dodaj vrstico, npr.:

```
192.168.1.90:5000
192.168.1.154:5000
```

Če naj pomaga tudi glavni računalnik, na njem v drugem oknu zaženi še delavca in dodaj njegov naslov.
Uporabi njegov IP v lokalnem omrežju, ne `localhost` (face-service teče v Dockerju, kjer `localhost` pomeni zabojnik).

Da delavec res deluje, preveriš s PowerShell na glavnem računalniku:

```powershell
Test-NetConnection 192.168.1.90 -Port 5000    # mora izpisati TcpTestSucceeded : True
```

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
Datoteko prebere ob vsaki registraciji, zato ponovni zagon ni potreben.

Preverjanje po registraciji v aplikaciji:

- v oknu vsakega delavca se izpiše `prejel 1 slik ...` (face-service pošilja po eno sliko),
- `docker logs svicmajster_face` izpiše, koliko slik je obdelal kateri delavec, npr.
  `obdelava slik: {'192.168.1.90:5000': 3, '192.168.1.154:5000': 3}`.

## Pogoste težave

| Težava | Rešitev |
|---|---|
| `zazeni.bat`: *Python ni bilo mogoče najti* | namesti Python s python.org in obkljukaj *Add python.exe to PATH*; po potrebi izklopi *App execution aliases* za python.exe |
| `Test-NetConnection` vrne `False` | na delavcu dovoli Python v požarnem zidu, omrežje v Windows nastavi na *Zasebno*, izklopi VPN (npr. Cloudflare WARP); omrežje za goste in eduroam lahko blokirata povezave med napravami |
| koordinator: `delavec ... izlocen: timed out` | delavec se je zataknil: preveri izpis delavca (`preizkus procesov`); novejša različica sama preklopi na niti |
| delavec se ustavi, v naslovu okna piše *Select* / *Izberi* | v Windows cmd klik v okno zamrzne program; pritisni Esc in ne klikaj v okno |
| napačen IP v `delavci.txt` | naslov, ki ga ob zagonu izpiše delavec, je pravi (ne uporabljaj naslovov VirtualBox, VMware, WSL ali VPN adapterjev) |

Povezava ni šifrirana in nima prijave, zato delavce zaganjaj samo v zaupanja vrednem omrežju (ali prek VPN).