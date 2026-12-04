-- Migration v55: RLS em todas as tabelas, revogação anon/authenticated e unicidade do pagamento MP
--
-- Idempotente. Aplicar em DEV e PRODUÇÃO pelo SQL Editor do Supabase (tem bloco DO $$, não
-- rodar pelo scripts/migrate.mjs).
-- Todo acesso legítimo do sistema é feito no servidor com a service role (BYPASSRLS), então
-- RLS ligado sem policy + REVOKE dos papéis públicos não muda nada para o app.
-- A lista de tabelas é lida do catálogo: cobre também as tabelas criadas depois desta
-- migration ter sido escrita (hemograma, PCR, urinálise, histórico de preços…).

-- ── 1 e 2. RLS ligado e privilégios de anon/authenticated revogados em todo o schema public ──
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END
$$;

-- Tabelas criadas no futuro também nascem sem privilégio para os papéis públicos
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- ── 3. Unicidade física do pagamento Mercado Pago ─────────────────────────────
-- O webhook já faz "claim" atômico (só grava se mp_payment_id ainda é NULL); o índice
-- é a segunda trava. ANTES de rodar em PRD, conferir que não há duplicado:
--   SELECT mp_payment_id, count(*) FROM agendamentos
--    WHERE mp_payment_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_agendamentos_mp_payment_id
  ON agendamentos(mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;
