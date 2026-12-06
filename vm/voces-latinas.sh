#!/usr/bin/env bash
# Prepara voces con acento latino y genera una muestra de cada una en ~/vm/muestras/latinas.
# Uso: bash ~/vm/voces-latinas.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
TEXT="Hola, gracias por acompañarme hoy. Cuéntame, ¿cuál ha sido el proyecto que más te ha retado y cómo lo resolviste?"

echo "==> 1/3 Descargando grabaciones de referencia"
venv-voz/bin/python voces_latinas.py

echo "==> 2/3 Reiniciando la voz"
sudo systemctl restart entrevistame-voz
for i in $(seq 1 60); do
  curl -sf http://127.0.0.1:8001/health > /dev/null && break
  if [ "$i" = 60 ]; then
    echo "La voz no arrancó:"
    sudo journalctl -u entrevistame-voz --no-pager -n 20
    exit 1
  fi
  sleep 5
done

echo "==> 3/3 Generando muestras"
rm -rf muestras/latinas
mkdir -p muestras/latinas
for dir in referencias/*/; do
  name="$(basename "$dir")"
  if ! curl -sS --fail -H 'Content-Type: application/json' -o "muestras/latinas/$name.wav" -w "$name  (%{time_total} s)\n" \
    -d "{\"text\":\"$TEXT\",\"speaker\":\"$name\"}" http://127.0.0.1:8001/tts; then
    rm -f "muestras/latinas/$name.wav"
    echo "$name: no disponible"
  fi
done

echo
echo "Descarga la carpeta $PWD/muestras/latinas y escúchalas."
echo "Para elegir una: bash $PWD/elegir-voz.sh hombre NOMBRE   (o mujer NOMBRE)"
