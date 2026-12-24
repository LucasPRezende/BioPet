-- Migration v62: PIX dividido entre contas, com descontos
--
-- Um PIX só pode pagar mais de uma conta da mesma clínica (ex.: aluguel e
-- comissões) e ter descontos combinados (ex.: um produto que a BioPet comprou
-- para a clínica). Ele é gravado como um GRUPO de lançamentos:
--   • um "pagamento" por conta, com a parte do PIX que foi para ela;
--   • um "desconto" por abatimento, que também abate a conta mas não é
--     dinheiro que saiu do banco. O motivo vai na observação (obrigatória
--     pela regra clinica_lanc_carga_observacao, da v61).
-- Todas as linhas têm o mesmo grupo_id e o valor total do PIX em grupo_total.
--
-- Só a primeira linha do grupo guarda comprovante_sha256 e pix_id_transacao:
-- os índices únicos da v61 continuam barrando o comprovante repetido.
--
-- Rodar nos dois bancos (dev e PRD) pelo SQL Editor do Supabase, ANTES do
-- deploy. Idempotente. O código anterior continua funcionando com ela aplicada.

BEGIN;

ALTER TABLE public.clinica_lancamentos ADD COLUMN IF NOT EXISTS grupo_id    UUID;
ALTER TABLE public.clinica_lancamentos ADD COLUMN IF NOT EXISTS grupo_total NUMERIC(10,2);

ALTER TABLE public.clinica_lancamentos DROP CONSTRAINT IF EXISTS clinica_lancamentos_tipo_check;
ALTER TABLE public.clinica_lancamentos ADD CONSTRAINT clinica_lancamentos_tipo_check
  CHECK (tipo IN ('pagamento', 'pagamento_anterior', 'saldo_inicial', 'desconto'));

-- Grupo sempre com o total do PIX; desconto só existe dentro de um grupo.
ALTER TABLE public.clinica_lancamentos DROP CONSTRAINT IF EXISTS clinica_lanc_grupo_total;
ALTER TABLE public.clinica_lancamentos ADD CONSTRAINT clinica_lanc_grupo_total
  CHECK ((grupo_id IS NULL AND grupo_total IS NULL)
      OR (grupo_id IS NOT NULL AND grupo_total IS NOT NULL AND grupo_total > 0));

ALTER TABLE public.clinica_lancamentos DROP CONSTRAINT IF EXISTS clinica_lanc_desconto_grupo;
ALTER TABLE public.clinica_lancamentos ADD CONSTRAINT clinica_lanc_desconto_grupo
  CHECK (tipo <> 'desconto' OR (grupo_id IS NOT NULL AND forma IS NULL));

CREATE INDEX IF NOT EXISTS clinica_lancamentos_grupo_idx
  ON public.clinica_lancamentos (grupo_id) WHERE grupo_id IS NOT NULL;

COMMIT;

-- ── Conferência (rodar depois, opcional) ─────────────────────────────────────
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--  WHERE conrelid = 'public.clinica_lancamentos'::regclass
--    AND conname IN ('clinica_lancamentos_tipo_check', 'clinica_lanc_grupo_total', 'clinica_lanc_desconto_grupo');
