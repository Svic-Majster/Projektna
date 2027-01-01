#!/bin/bash
# ob prvem zagonu pripravi Python okolje, nato zazene delavca ali koordinatorja
set -e
cd "$(dirname "$0")"

[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/python -c "import cv2, numpy" 2>/dev/null || .venv/bin/python -m pip install opencv-contrib-python numpy

echo "1 = delavec (pomaga pri obdelavi)"
echo "2 = koordinator (ima slike)"
read -rp "Izbira: " vloga
if [ "$vloga" = 2 ]; then exec .venv/bin/python koordinator.py; else exec .venv/bin/python delavec.py; fi
