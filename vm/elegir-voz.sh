#!/usr/bin/env bash
# Cambia la voz del entrevistador o de la entrevistadora.
# Uso: bash ~/vm/elegir-voz.sh hombre colombia-hombre-1
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

case "${1:-}" in
  hombre) key=VOZ_HOMBRE ;;
  mujer) key=VOZ_MUJER ;;
  *) echo "Uso: bash elegir-voz.sh hombre|mujer NOMBRE"; exit 1 ;;
esac
name="${2:-}"
if [ -z "$name" ] || ! curl -sf http://127.0.0.1:8001/voces | grep -qxF -- "$name"; then
  echo "La voz \"$name\" no existe. Opciones:"
  curl -sS http://127.0.0.1:8001/voces
  exit 1
fi

grep -v "^$key=" voces.conf > voces.tmp || true
printf '%s="%s"\n' "$key" "$name" >> voces.tmp
mv voces.tmp voces.conf
sudo systemctl restart entrevistame-voz
echo "Listo: la voz de $1 ahora es $name. Tarda alrededor de un minuto en cargar."
