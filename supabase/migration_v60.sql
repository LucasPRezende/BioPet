-- Migration v60: Labs Parceiros — tubos de coleta e cobrança pelo WhatsApp
--
-- Pré-requisito: v58 (lab_exames, pedido_lab).
--
-- 1. lab_exames.tubos: tubo(s) que o exame usa, quando a equipe corrige a
--    sugestão automática do sistema. NULL = usa a sugestão (regra em
--    src/lib/lab-tubos.ts, pelo nome e pela categoria do exame).
--    Valores: edta, soro, citrato, fluoreto, heparina, urina, fezes, swab,
--    formol, lamina, parafina. Um perfil pode usar mais de um (ex.: edta + soro).
-- 2. pedido_lab ganha os campos do link de pagamento do Mercado Pago enviado
--    pelo WhatsApp (tutor, vet ou clínica que paga na hora). O webhook do MP dá
--    baixa sozinho; mp_payment_id único impede baixa dupla do mesmo pagamento.
--
-- Rodar no DEV primeiro. Idempotente.

BEGIN;

-- ── 1. Tubo do exame ──────────────────────────────────────────────────────────
ALTER TABLE lab_exames
  ADD COLUMN IF NOT EXISTS tubos TEXT[];

ALTER TABLE lab_exames DROP CONSTRAINT IF EXISTS lab_exames_tubos_validos;
ALTER TABLE lab_exames ADD CONSTRAINT lab_exames_tubos_validos CHECK (
  tubos IS NULL OR (
    cardinality(tubos) > 0 AND
    tubos <@ ARRAY['edta','soro','citrato','fluoreto','heparina','urina','fezes','swab','formol','lamina','parafina']::TEXT[]
  )
);

-- ── 2. Cobrança pelo WhatsApp (link do Mercado Pago) ─────────────────────────
ALTER TABLE pedido_lab
  ADD COLUMN IF NOT EXISTS mp_preference_id     TEXT,
  ADD COLUMN IF NOT EXISTS mp_init_point        TEXT,
  ADD COLUMN IF NOT EXISTS mp_payment_id        TEXT,
  ADD COLUMN IF NOT EXISTS cobranca_enviada_em  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cobranca_telefone    TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS pedido_lab_mp_payment_id_uniq
  ON pedido_lab(mp_payment_id) WHERE mp_payment_id IS NOT NULL;

COMMIT;
