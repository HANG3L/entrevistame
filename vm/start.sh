#!/usr/bin/env bash
# Arranca el servidor. Lo ejecuta systemd (servicio "entrevistame").
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

# faster-whisper necesita encontrar las librerías de CUDA instaladas con pip.
SITE="$(venv/bin/python -c 'import sysconfig; print(sysconfig.get_path("purelib"))')"
export LD_LIBRARY_PATH="$SITE/nvidia/cublas/lib:$SITE/nvidia/cudnn/lib:${LD_LIBRARY_PATH:-}"

# 127.0.0.1: nunca se expone directo a internet, solo a través de Nginx.
exec venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
