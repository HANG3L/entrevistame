#!/usr/bin/env bash
# Genera un audio por voz en ~/vm/muestras para escucharlas y elegir.
# Uso: bash ~/vm/muestras.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
mkdir -p muestras
TEXT="Hola, gracias por acompañarme hoy. Cuéntame, ¿cuál ha sido el proyecto que más te ha retado y cómo lo resolviste?"

sample() { # tipo, nombre
  local file="muestras/$1-${2// /_}.wav"
  if curl -sS --fail -H 'Content-Type: application/json' -o "$file" -w "$1  $2  (%{time_total} s)\n" \
    -d "{\"text\":\"$TEXT\",\"speaker\":\"$2\"}" http://127.0.0.1:8001/tts; then :; else
    rm -f "$file"
    echo "$1  $2: no disponible"
  fi
}

for v in "Luis Moray" "Marcos Rudaski" "Ferran Simen" "Gilberto Mathias" "Andrew Chipper" "Damien Black"; do sample hombre "$v"; done
for v in "Alma María" "Ana Florence" "Sofia Hellen" "Daisy Studious" "Brenda Stern" "Nova Hogarth"; do sample mujer "$v"; done

echo
echo "Descarga la carpeta $PWD/muestras y escúchalas."
echo "Para cambiar las voces edita $PWD/voces.conf y ejecuta: sudo systemctl restart entrevistame-voz"
