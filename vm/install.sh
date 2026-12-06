#!/usr/bin/env bash
# Instala el servidor de modelos en la VM. Se puede ejecutar varias veces.
# Uso: bash ~/vm/install.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"

echo "==> 1/6 Paquetes del sistema"
sudo apt-get update -q
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q python3-venv curl openssl fail2ban

echo "==> 2/6 Entorno de Python (tarda unos minutos)"
[ -x venv/bin/pip ] || python3 -m venv venv
venv/bin/pip install -q --upgrade pip
venv/bin/pip install -q -r requirements.txt

echo "==> 3/6 Voz en español"
mkdir -p voces
[ -s voces/es_MX-claude-high.onnx.json ] || (cd voces && ../venv/bin/python -m piper.download_voices es_MX-claude-high)

echo "==> 4/6 Token de acceso"
if [ ! -s token.txt ]; then
  (umask 077 && openssl rand -hex 32 > token.txt)
fi
chmod 600 token.txt

echo "==> 5/6 Modelo de lenguaje"
ollama pull qwen2.5:7b

echo "==> 6/6 Servicio (arranca solo al encender la VM)"
sudo tee /etc/systemd/system/entrevistame.service > /dev/null <<EOF
[Unit]
Description=Entrevistame - servidor de modelos
After=network-online.target ollama.service
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$DIR
ExecStart=/usr/bin/env bash $DIR/start.sh
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable -q entrevistame
sudo systemctl restart entrevistame

echo "Esperando a que carguen los modelos (la primera vez descarga Whisper)..."
for _ in $(seq 1 120); do
  if curl -sf -H "x-api-token: $(cat token.txt)" http://127.0.0.1:8000/health > /dev/null; then
    echo
    echo "LISTO. Ahora pruébalo con: bash $DIR/test.sh"
    exit 0
  fi
  sleep 5
done

echo "El servidor no arrancó. Últimas líneas del registro:"
sudo journalctl -u entrevistame --no-pager -n 40
exit 1
