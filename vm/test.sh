#!/usr/bin/env bash
# Prueba los tres modelos: genera una voz, la transcribe y le pregunta al LLM.
# Uso: bash ~/vm/test.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
URL="${1:-http://127.0.0.1:8000}"
AUTH="x-api-token: $(cat token.txt)"
WAV="$(mktemp --suffix=.wav)"
trap 'rm -f "$WAV"' EXIT
TIME='\n   (%{time_total} s)\n'

echo "1) Sin token debe dar 401:"
curl -s -o /dev/null -w '   %{http_code}\n' "$URL/health"

echo "2) Texto a voz (Piper):"
curl -sS --fail-with-body -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"text":"Hola, cuéntame sobre un proyecto del que te sientas orgulloso."}' \
  -o "$WAV" -w "   %{size_download} bytes$TIME" "$URL/tts"

echo "3) Voz a texto (Whisper), debe repetir la frase anterior:"
curl -sS --fail-with-body -H "$AUTH" -F "audio=@$WAV" -w "$TIME" "$URL/stt"

echo "4) Modelo de lenguaje (Ollama), debe devolver JSON:"
curl -sS --fail-with-body -H "$AUTH" -H 'Content-Type: application/json' -w "$TIME" "$URL/llm" -d '{
  "system": "Eres un entrevistador de trabajo. Responde en español.",
  "prompt": "Haz una pregunta para un desarrollador junior.",
  "schema": {"type":"object","properties":{"pregunta":{"type":"string"}},"required":["pregunta"]}
}'

echo
echo "TODO BIEN"
nvidia-smi --query-gpu=memory.used,memory.total --format=csv
