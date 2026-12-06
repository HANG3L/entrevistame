#!/usr/bin/env bash
# Instala el video del entrevistador (MuseTalk 1.5). Ejecuta antes install-voz.sh. Se puede repetir.
# Necesita avatares/hombre.mp4 y avatares/mujer.mp4 (personas ficticias o con permiso).
# Uso: bash ~/vm/install-video.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"

echo "==> 1/3 Entorno de Python (descarga varios GB, tarda unos minutos)"
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q python3-venv ffmpeg curl libgles2 libegl1 > /dev/null
[ -x venv-video/bin/pip ] || python3 -m venv venv-video
venv-video/bin/pip install -q --upgrade pip
venv-video/bin/pip install -q torch==2.9.1 torchvision==0.24.1
venv-video/bin/pip install -q "diffusers==0.35.2" "transformers==4.57.6" "huggingface-hub<1" accelerate einops soundfile \
  mediapipe fastapi uvicorn httpx

echo "==> 2/3 Modelos (unos 4 GB)"
mkdir -p modelos-video
venv-video/bin/python - <<'PY'
from huggingface_hub import hf_hub_download, snapshot_download

for name in ("musetalk.json", "unet.pth"):
    hf_hub_download("TMElyralab/MuseTalk", f"musetalkV15/{name}", local_dir="modelos-video")
snapshot_download("stabilityai/sd-vae-ft-mse", allow_patterns=["config.json", "diffusion_pytorch_model.safetensors"], local_dir="modelos-video/vae")
snapshot_download("madebyollin/taesd", allow_patterns=["config.json", "diffusion_pytorch_model.safetensors"], local_dir="modelos-video/taesd")
snapshot_download("openai/whisper-tiny", allow_patterns=["config.json", "model.safetensors", "preprocessor_config.json"], local_dir="modelos-video/whisper")
PY
[ -s modelos-video/face_landmarker.task ] || curl -sfL -o modelos-video/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task

echo "==> 3/3 Servicio"
sudo tee /etc/systemd/system/entrevistame-video.service > /dev/null <<UNIT
[Unit]
Description=Entrevistame - video del entrevistador
After=network-online.target entrevistame-voz.service
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$DIR
ExecStart=$DIR/venv-video/bin/python -m uvicorn video:app --host 127.0.0.1 --port 8002
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q entrevistame-video
sudo systemctl restart entrevistame-video entrevistame

echo "Esperando a que prepare los avatares..."
for _ in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8002/health; then
    echo
    echo "LISTO."
    exit 0
  fi
  sleep 5
done
echo "El video no arrancó (la app sigue funcionando solo con voz). Últimas líneas del registro:"
sudo journalctl -u entrevistame-video --no-pager -n 40
exit 1
