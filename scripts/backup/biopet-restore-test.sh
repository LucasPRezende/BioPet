#!/usr/bin/env bash
# Teste automatizado de restauração e integridade do backup — BioPet
# Instalar em: /usr/local/bin/biopet-restore-test.sh (chmod 750)
set -Eeuo pipefail
umask 077

ENV_FILE="${BIOPET_BACKUP_ENV:-/etc/biopet/backup.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "[biopet-restore-test] ERRO: arquivo $ENV_FILE não encontrado." >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

WORK_DB="${BACKUP_WORK_DIR:-/var/backups/biopet}/db"
TMP_DIR="$(mktemp -d /tmp/biopet-restore-test.XXXXXX)"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

send_whatsapp_msg() {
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
  echo "[biopet-restore-test] FALHA na linha ${line}." >&2
  send_whatsapp_msg "⚠️ [RESTORE TEST BIOPET] Falha na verificação do backup (linha ${line})."
}
trap 'on_error $LINENO' ERR

LATEST_FILE="$(find "$WORK_DB" -maxdepth 1 -type f \( -name "*.age" -o -name "*.enc" \) -printf '%T@ %p\n' | sort -nr | head -n1 | cut -d' ' -f2-)"
if [[ -z "$LATEST_FILE" || ! -f "$LATEST_FILE" ]]; then
  echo "[biopet-restore-test] ERRO: nenhum backup criptografado encontrado em $WORK_DB" >&2
  exit 1
fi

RESTORED_DUMP="${TMP_DIR}/restored.dump"
echo "[biopet-restore-test] Descriptografando ${LATEST_FILE}..."
if [[ "$LATEST_FILE" == *.age ]]; then
  IDENTITY="${BACKUP_AGE_IDENTITY_FILE:-/etc/biopet/backup-age.key}"
  age --decrypt -i "$IDENTITY" -o "$RESTORED_DUMP" "$LATEST_FILE"
else
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
    -pass "file:${BACKUP_PASSPHRASE_FILE}" \
    -in "$LATEST_FILE" -out "$RESTORED_DUMP"
fi

TOC_FILE="${TMP_DIR}/toc.txt"
pg_restore --list "$RESTORED_DUMP" > "$TOC_FILE"

for tabela in agendamentos laudos tutores pets pagamentos_comissao consumivel_movimentos; do
  if ! grep -q "TABLE .* ${tabela}" "$TOC_FILE"; then
    echo "[biopet-restore-test] ERRO: tabela crítica '${tabela}' ausente no TOC do dump!" >&2
    exit 1
  fi
done
echo "[biopet-restore-test] Catálogo TOC íntegro (todas as tabelas críticas presentes)."

if [[ -n "${TEST_RESTORE_DB_URL:-}" ]]; then
  echo "[biopet-restore-test] Restaurando em banco de validação isolado..."
  pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$TEST_RESTORE_DB_URL" "$RESTORED_DUMP"

  SUMMARY="$(psql "$TEST_RESTORE_DB_URL" -Atc "
    SELECT 'agendamentos=' || count(*) FROM agendamentos
    UNION ALL SELECT 'laudos=' || count(*) FROM laudos
    UNION ALL SELECT 'tutores=' || count(*) FROM tutores
    UNION ALL SELECT 'pets=' || count(*) FROM pets
    UNION ALL SELECT 'pagamentos_comissao=' || count(*) FROM pagamentos_comissao;
  " | tr '\n' ' ')"
  echo "[biopet-restore-test] Contagens restauradas: ${SUMMARY}"
  send_whatsapp_msg "✅ [RESTORE TEST BIOPET] Backup validado com sucesso ($(basename "$LATEST_FILE")). ${SUMMARY}"
else
  send_whatsapp_msg "✅ [RESTORE TEST BIOPET] Descriptografia e TOC validados com sucesso ($(basename "$LATEST_FILE"))."
fi
