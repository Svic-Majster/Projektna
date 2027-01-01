@echo off
rem ob prvem zagonu pripravi Python okolje, nato zazene delavca ali koordinatorja
cd /d "%~dp0"

if not exist .venv\Scripts\python.exe python -m venv .venv
.venv\Scripts\python -c "import cv2, numpy" >nul 2>nul
if errorlevel 1 .venv\Scripts\python -m pip install opencv-contrib-python numpy
if errorlevel 1 (
	echo NAPAKA: namestitev ni uspela. Je Python namescen in v PATH?
	pause
	exit /b 1
)

echo 1 = delavec (pomaga pri obdelavi)
echo 2 = koordinator (ima slike)
set VLOGA=1
set /p VLOGA=Izbira: 
if "%VLOGA%"=="2" (.venv\Scripts\python koordinator.py) else (.venv\Scripts\python delavec.py)
pause
