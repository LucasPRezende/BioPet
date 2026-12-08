#!/bin/bash
# Registra o webhook do bot de alertas do Telegram (comandos /qr, /codigo,
# /reiniciar, /status). Rodar NA VPS, depois do deploy da rota:
#
#   bash scripts/telegram-registrar-webhook.sh /var/www/biopet https://biopetvet.com
#
# - Gera TELEGRAM_WEBHOOK_SECRET no .env.local se ainda nao existir
#   (o app le esse segredo e recusa chamadas sem ele).
# - Nao imprime token nem segredo.
# - Depois de rodar, reinicie o app (pm2 restart biopet) para ele ler o segredo.
set -eu

DIR="${1:-/var/www/biopet}"
BASE="${2:-https://biopetvet.com}"
ENVF="$DIR/.env.local"

TOKEN=$(grep ^TELEGRAM_BOT_TOKEN= "$ENVF" | cut -d= -f2-)
CHAT=$(grep ^TELEGRAM_CHAT_ID= "$ENVF" | cut -d= -f2-)
if [ -z "$TOKEN" ] || [ -z "$CHAT" ]; then echo "ERRO: TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID ausentes em $ENVF"; exit 1; fi

SECRET=$(grep ^TELEGRAM_WEBHOOK_SECRET= "$ENVF" | cut -d= -f2- || true)
if [ -z "$SECRET" ]; then
  SECRET=$(openssl rand -hex 32)
  printf '\nTELEGRAM_WEBHOOK_SECRET=%s\n' "$SECRET" >> "$ENVF"
  echo "segredo do webhook gerado e gravado em $ENVF"
fi

echo -n "setWebhook: "
curl -s -m 20 "https://api.telegram.org/bot$TOKEN/setWebhook" \
  --data-urlencode "url=$BASE/api/telegram/webhook" \
  --data-urlencode "secret_token=$SECRET" \
  --data-urlencode 'allowed_updates=["message"]' \
  --data-urlencode "drop_pending_updates=true" | sed 's/"ok":\(true\|false\).*"description":"\([^"]*\)".*/ok=\1 \2/'
echo

echo -n "menu de comandos: "
curl -s -m 20 "https://api.telegram.org/bot$TOKEN/setMyCommands" \
  --data-urlencode 'commands=[{"command":"status","description":"Estado do WhatsApp"},{"command":"qr","description":"QR para reconectar"},{"command":"codigo","description":"Codigo de pareamento"},{"command":"reiniciar","description":"Reiniciar a Evolution"},{"command":"desconectar","description":"Desconectar para parear de novo"}]' \
  | sed 's/.*"ok":\(true\|false\).*/ok=\1/'
echo

echo "estado do webhook:"
curl -s -m 20 "https://api.telegram.org/bot$TOKEN/getWebhookInfo" \
  | sed 's/"url":"[^"]*"/"url":"<oculto>"/' | cut -c1-400
echo
