-- Migration v63: anexos extras nos pagamentos das clínicas
--
-- Além do comprovante, um pagamento pode ter anexos extras (ex.: o print da
-- mensagem em que a conta foi combinada). Ficam numa lista JSON no próprio
-- lançamento; num PIX dividido, a lista se repete em todas as linhas do grupo,
-- como já acontece com comprovante_arquivo.
--   [{ arquivo, mime, descricao, para_clinica, criado_em, criado_por,
--      removido_em?, removido_por? }]
-- para_clinica = false (padrão): só a equipe da BioPet vê.
--
-- Rodar nos dois bancos (dev e PRD) pelo SQL Editor do Supabase, ANTES do
-- deploy. Idempotente. O código anterior continua funcionando com ela aplicada.

BEGIN;

ALTER TABLE public.clinica_lancamentos
  ADD COLUMN IF NOT EXISTS anexos JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.clinica_lancamentos DROP CONSTRAINT IF EXISTS clinica_lanc_anexos_lista;
ALTER TABLE public.clinica_lancamentos ADD CONSTRAINT clinica_lanc_anexos_lista
  CHECK (jsonb_typeof(anexos) = 'array');

COMMIT;
