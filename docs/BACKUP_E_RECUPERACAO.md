# Guia de Backup 3-2-1, Storage Seguro e Deploy — BioPet

Este documento descreve a arquitetura operacional para proteger banco de dados PostgreSQL (Supabase), PDFs de laudos e execução segura do Puppeteer na VPS Hostinger.

---

## 1. Arquitetura 3-2-1

- **3 cópias:** banco/laudos ativos (`Supabase PRD` + `/var/lib/biopet/laudos`), backup criptografado local (`/var/backups/biopet/db`) e cópia off-site (`Cloudflare R2` / `Backblaze B2` via `rclone`).
- **2 mídias distintas:** disco NVMe da VPS + Object Storage em nuvem com versionamento de objetos.
- **1 cópia fora do servidor:** bucket privado configurado em `RCLONE_REMOTE`, criptografado **antes** do envio com `age` (ou fallback `openssl` PBKDF2-SHA256) por LGPD.

Arquivos versionados no repositório:
- [biopet-backup.sh](../scripts/backup/biopet-backup.sh)
- [biopet-restore-test.sh](../scripts/backup/biopet-restore-test.sh)
- [backup.env.example](../scripts/backup/backup.env.example)
- [biopet-backup.service](../scripts/backup/biopet-backup.service)
- [biopet-backup.timer](../scripts/backup/biopet-backup.timer)

---

## 2. Configuração na VPS Hostinger

### 2.1 Mover os PDFs para fora do repositório Git + Usuário não-root
Execute uma vez na VPS como `root`:

```bash
# 1. Criar usuário dedicado sem privilégios de root (exigido para rodar Chrome com sandbox)
id -u biopet >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash biopet

# 2. Criar diretório persistente externo para laudos e migrar arquivos existentes
mkdir -p /var/lib/biopet/laudos
if [ -d /var/www/biopet/storage/laudos ]; then
  rsync -av /var/www/biopet/storage/laudos/ /var/lib/biopet/laudos/
fi
chown -R biopet:biopet /var/lib/biopet/laudos
chmod 750 /var/lib/biopet/laudos
```

No `.env.local` de produção da aplicação, configure:
```env
LAUDOS_STORAGE_DIR=/var/lib/biopet/laudos
PUPPETEER_NO_SANDBOX=false
```
> Quando rodar o PM2 sob o usuário `biopet`, `PUPPETEER_NO_SANDBOX=false` remove `--no-sandbox` do Chromium, mantendo o isolamento de processo durante a geração de PDFs.

### 2.2 Instalar scripts de backup e `systemd timer`

```bash
# Instalar dependências (Debian/Ubuntu)
apt-get update && apt-get install -y postgresql-client age rclone util-linux curl

# Gerar par de chaves age para criptografia dos dumps
mkdir -p /etc/biopet /var/backups/biopet/db
age-keygen -o /etc/biopet/backup-age.key
chmod 600 /etc/biopet/backup-age.key
# Anote a linha "# public key: age1..." e coloque em BACKUP_AGE_RECIPIENT no backup.env
# IMPORTANTE: guarde uma cópia da chave privada (/etc/biopet/backup-age.key) em cofre/1Password fora da VPS!

# Configurar /etc/biopet/backup.env
cp scripts/backup/backup.env.example /etc/biopet/backup.env
chmod 600 /etc/biopet/backup.env
nano /etc/biopet/backup.env

# Configurar rclone remote (ex.: nome "r2")
rclone config

# Instalar scripts e timer diário (03:00 e 13:00)
install -m 750 scripts/backup/biopet-backup.sh /usr/local/bin/biopet-backup.sh
install -m 750 scripts/backup/biopet-restore-test.sh /usr/local/bin/biopet-restore-test.sh
install -m 644 scripts/backup/biopet-backup.service /etc/systemd/system/biopet-backup.service
install -m 644 scripts/backup/biopet-backup.timer /etc/systemd/system/biopet-backup.timer

systemctl daemon-reload
systemctl enable --now biopet-backup.timer

# Teste manual imediato + teste de leitura/descriptografia
/usr/local/bin/biopet-backup.sh
/usr/local/bin/biopet-restore-test.sh
```

---

## 3. Checklist de Banco e Deploy

### 3.1 Ordem de aplicação das migrations pendentes
1. [migration_v54_limpar_tokens_convite.sql](../supabase/migration_v54_limpar_tokens_convite.sql) — **DEV e PRODUÇÃO** (limpa tokens de convite residuais já aceitos).
2. [migration_v55_rls_e_integridade.sql](../supabase/migration_v55_rls_e_integridade.sql) — **DEV e PRODUÇÃO** (habilita RLS e revoga `anon`/`authenticated` em todas as tabelas do schema `public` + índice único de `mp_payment_id`).
3. [migration_v56_prevent_delete_prd.sql](../supabase/migration_v56_prevent_delete_prd.sql) — **SOMENTE PRODUÇÃO (`ykhshkgdikjplnedtxye`) via Supabase SQL Editor** (expande `prevent_delete` para tabelas financeiras e cadastrais sem bloquear tabelas com `DELETE` legítimo).

### 3.2 Build e reinício controlado na VPS
```bash
git pull origin main
npm ci
npm test
npm run build
pm2 reload all
```
