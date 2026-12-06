#!/usr/bin/env bash
# Instala la voz natural (XTTS-v2). Ejecuta antes install.sh. Se puede repetir.
# Uso: bash ~/vm/install-voz.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"

if [ ! -f .licencia-xtts ]; then
  echo "XTTS-v2 usa la licencia Coqui Public Model License: solo permite uso NO comercial."
  echo "Léela en https://coqui.ai/cpml.txt"
  read -r -p "¿Aceptas la licencia? (s/n) " answer
  [ "$answer" = "s" ] || { echo "Cancelado: se sigue usando la voz actual."; exit 1; }
  touch .licencia-xtts
fi

echo "==> 1/4 Paquetes del sistema"
sudo apt-get update -q
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q python3-venv ffmpeg libsndfile1 curl

echo "==> 2/4 Entorno de Python (descarga varios GB, tarda unos minutos)"
[ -x venv-voz/bin/pip ] || python3 -m venv venv-voz
venv-voz/bin/pip install -q --upgrade pip
venv-voz/bin/pip install -q torch torchaudio torchcodec
# coqui-tts usa six sin instalarlo, y su versión 0.28.0 falla con transformers 5.24 o superior.
venv-voz/bin/pip install -q "coqui-tts==0.28.0" "transformers==5.20.2" six requests fastapi uvicorn

echo "==> 3/4 Voz de respaldo de hombre (Piper)"
[ -s voces/es_MX-ald-medium.onnx.json ] || (cd voces && ../venv/bin/python -m piper.download_voices es_MX-ald-medium)

echo "==> 4/4 Servicio"
# Aquí se eligen las voces; escucha las opciones con muestras.sh
[ -f voces.conf ] || printf 'VOZ_HOMBRE="Luis Moray"\nVOZ_MUJER="Alma María"\n' > voces.conf
sudo tee /etc/systemd/system/entrevistame-voz.service > /dev/null <<EOF
[Unit]
Description=Entrevistame - voz natural
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$DIR
Environment=COQUI_TOS_AGREED=1
EnvironmentFile=$DIR/voces.conf
ExecStart=$DIR/venv-voz/bin/python -m uvicorn voz:app --host 127.0.0.1 --port 8001
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable -q entrevistame-voz
sudo systemctl restart entrevistame-voz entrevistame

echo "Esperando a que cargue (la primera vez descarga unos 2 GB)..."
for _ in $(seq 1 120); do
  if curl -sf http://127.0.0.1:8001/health > /dev/null; then
    echo
    echo "LISTO. Genera muestras de las voces con: bash $DIR/muestras.sh"
    exit 0
  fi
  sleep 5
done

echo "La voz no arrancó (la app sigue funcionando con Piper). Últimas líneas del registro:"
sudo journalctl -u entrevistame-voz --no-pager -n 40
exit 1
