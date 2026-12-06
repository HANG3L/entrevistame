#!/usr/bin/env bash
# Publica la API de la VM con HTTPS para que la app en Vercel pueda usarla.
#
# Usa Caddy, que saca y renueva solo el certificado (Let's Encrypt), y un dominio gratis
# de sslip.io que apunta a la IP de la VM: 44.205.81.87 -> 44-205-81-87.sslip.io
#
# Antes: en AWS abre los puertos 80 y 443 (TCP) en el grupo de seguridad de la instancia.
# Uso:   bash ~/vm/https.sh            (o bash ~/vm/https.sh midominio.com si tienes uno)
#
# Solo se expone el puerto 8000 (nuestra API, que exige el token) a través de Caddy.
# Ollama (11434) y los servicios internos (8001, 8002) siguen sin salir a internet.
set -euo pipefail

IP=$(curl -fsS https://checkip.amazonaws.com)
DOMINIO="${1:-${IP//./-}.sslip.io}"

echo "==> Instalando Caddy"
sudo apt-get update -qq
sudo apt-get install -y -qq caddy

echo "==> Configurando https://$DOMINIO"
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
$DOMINIO {
	reverse_proxy 127.0.0.1:8000 {
		# El video del entrevistador llega por partes: se reenvía sin esperar.
		flush_interval -1
	}
	# Audios y textos de la entrevista; nada pesa más que esto.
	request_body {
		max_size 10MB
	}
}
EOF

sudo systemctl enable --now caddy
sudo systemctl reload caddy

echo "==> Esperando el certificado (puede tardar hasta un minuto)"
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w "%{http_code}" "https://$DOMINIO/health" || true)
  if [ "$code" = "401" ] || [ "$code" = "200" ]; then
    echo
    echo "LISTO. La API responde con HTTPS."
    echo "En Vercel usa:  VM_URL=https://$DOMINIO"
    echo "(Responde 401 sin el token: es lo esperado.)"
    exit 0
  fi
  sleep 3
done

echo "No respondió todavía. Revisa que los puertos 80 y 443 estén abiertos en AWS y mira:"
echo "  sudo journalctl -u caddy -n 50 --no-pager"
exit 1
