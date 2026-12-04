#!/usr/bin/env bash
# Rotina de Backup Automático 3-2-1 — BioPet
# Instalar em: /usr/local/bin/biopet-backup.sh (chmod 750)
set -Eeuo pipefail
umask 077

ENV_FILE="${BIOPET_BACKUP_ENV:-/etc/biopet/backup.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "[biopet-backup] ERRO: arquivo de configuração não encontrado em $ENV_FILE" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

TS="$(date +%Y-%m-%d_%H%M%S)"
WORK_DB="${BACKUP_WORK_DIR:-/var/backups/biopet}/db"
STORAGE_DIR="${LAUDOS_STORAGE_DIR:-/var/lib/biopet/laudos}"
RETENTION_DAYS="${LOCAL_RETENTION_DAYS:-14}"
LOCK_FILE="/var/lock/biopet-backup.lock"

mkdir -p "$WORK_DB" "$(dirname "$LOCK_FILE")"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[biopet-backup] Outra instância do backup já está em execução. Abortando." >&2
  exit 0
fi

DUMP_FILE="${WORK_DB}/biopet_prd_${TS}.dump"
ENC_FILE=""

send_whatsapp_alert() {
  local texto="$1"
  if [[ -n "${EVOLUTION_API_URL:-}" && -n "${EVOLUTION_INSTANCE:-}" && -n "${EVOLUTION_API_KEY:-}" && -n "${ADMIN_WHATSAPP_ALERT:-}" ]]; then
    curl -fsS --max-time 15 -X POST "${EVOLUTION_API_URL%/}/message/sendText/${EVOLUTION_INSTANCE}" \
      -H "apikey: ${EVOLUTION_API_KEY}" \
      -H "Content-Type: application/json" \
      -d "{\"number\":\"${ADMIN_WHATSAPP_ALERT}\",\"text\":\"${texto}\"}" >/dev/null || true
  fi
}

on_error() {
  local line="$1"
  rm -f "$DUMP_FILE"
  echo "[biopet-backup] FALHA na linha ${line} em ${TS}." >&2
  send_whatsapp_alert "⚠️ [BACKUP BIOPET] Falha na rotina de backup (${TS}, linha ${line}). Verifique journalctl -u biopet-backup.service."
}
trap 'on_error $LINENO' ERR

if [[ -z "${SUPABASE_DB_URL:-}" ]]; then
  echo "[biopet-backup] ERRO: SUPABASE_DB_URL não definido." >&2
  exit 1
fi

echo "[biopet-backup] (${TS}) 1/5 Gerando pg_dump lógico..."
pg_dump "$SUPABASE_DB_URL" \
  --format=custom \
  --compress=6 \
  --no-owner \
  --no-privileges \
  --schema=public \
  --file="$DUMP_FILE"

echo "[biopet-backup] (${TS}) 2/5 Validando catálogo do dump..."
pg_restore --list "$DUMP_FILE" >/dev/null

echo "[biopet-backup] (${TS}) 3/5 Criptografando dump (LGPD)..."
if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
  ENC_FILE="${DUMP_FILE}.age"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$ENC_FILE" "$DUMP_FILE"
elif [[ -n "${BACKUP_PASSPHRASE_FILE:-}" && -f "${BACKUP_PASSPHRASE_FILE}" ]]; then
  ENC_FILE="${DUMP_FILE}.enc"
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter 600000 \
    -pass "file:${BACKUP_PASSPHRASE_FILE}" \
    -in "$DUMP_FILE" -out "$ENC_FILE"
else
  echo "[biopet-backup] ERRO: configure BACKUP_AGE_RECIPIENT ou BACKUP_PASSPHRASE_FILE." >&2
  exit 1
fi
rm -f "$DUMP_FILE"

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  echo "[biopet-backup] (${TS}) 4/5 Enviando dump e sincronizando PDFs para ${RCLONE_REMOTE}..."
  rclone copy "$ENC_FILE" "${RCLONE_REMOTE%/}/db/daily/" --checksum

  if [[ -d "$STORAGE_DIR" ]]; then
    rclone sync "$STORAGE_DIR" "${RCLONE_REMOTE%/}/laudos/" \
      --backup-dir "${RCLONE_REMOTE%/}/laudos-historico/${TS}" \
      --checksum
  else
    echo "[biopet-backup] AVISO: diretório de laudos ($STORAGE_DIR) ainda não existe localmente."
  fi
else
  echo "[biopet-backup] AVISO: RCLONE_REMOTE vazio — mantendo apenas cópia local criptografada."
fi

echo "[biopet-backup] (${TS}) 5/5 Aplicando retenção local (${RETENTION_DAYS} dias)..."
find "$WORK_DB" -type f \( -name "*.age" -o -name "*.enc" \) -mtime +"$RETENTION_DAYS" -delete

echo "[biopet-backup] (${TS}) Concluído com sucesso: $ENC_FILE"
