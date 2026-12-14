-- Migration v61: Financeiro das clínicas (aluguel, repasse, comissões e comprovantes)
--
-- Cada clínica passa a ter contas separadas, sem encontro de contas entre elas:
--   • repasse   — exames que a clínica cobrou do tutor (clínica → BioPet)
--   • comissao  — comissão de clínica quando a BioPet recebeu direto (BioPet → clínica)
--   • aluguel   — só para clínica com contrato cadastrado (BioPet → clínica)
--
-- As cobranças de repasse e comissão continuam vindo dos agendamentos; as de
-- aluguel são calculadas a partir do contrato (clinica_aluguel), sem rotina
-- agendada. Os pagamentos ficam em clinica_lancamentos, sempre com comprovante:
--   • PIX: o comprovante vai junto no lançamento.
--   • Dinheiro: nasce "aguardando_assinatura" (fora do saldo) e só vira
--     "confirmado" quando a foto do recibo assinado é anexada.
--   • pagamento_anterior / saldo_inicial: carga do que aconteceu antes do
--     sistema; exigem observação e dispensam comprovante.
--
-- Exames cujo repasse/comissão já estava confirmado fora do extrato não entram
-- nas contas novas (já foram acertados). Os pendentes entram normalmente.
--
-- Rodar nos dois bancos (dev e PRD) pelo SQL Editor do Supabase, ANTES do deploy.
-- Idempotente: pode rodar de novo sem efeito colateral.

BEGIN;

-- ── 1. Contrato de aluguel ────────────────────────────────────────────────────
-- Um reajuste é uma linha nova com vigencia_inicio no mês do novo valor.
CREATE TABLE IF NOT EXISTS public.clinica_aluguel (
  id               SERIAL        PRIMARY KEY,
  clinica_id       INTEGER       NOT NULL REFERENCES public.clinicas(id),
  valor            NUMERIC(10,2) NOT NULL CHECK (valor > 0),
  -- Dia do vencimento; NULL = último dia do mês.
  dia_vencimento   SMALLINT      CHECK (dia_vencimento BETWEEN 1 AND 31),
  -- Sempre o dia 1 do mês de competência em que o valor começa a valer.
  vigencia_inicio  DATE          NOT NULL CHECK (EXTRACT(DAY FROM vigencia_inicio) = 1),
  observacao       TEXT,
  criado_por       INTEGER       REFERENCES public.system_users(id),
  criado_em        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  removido_em      TIMESTAMPTZ,
  removido_por     INTEGER       REFERENCES public.system_users(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS clinica_aluguel_vigencia_uidx
  ON public.clinica_aluguel (clinica_id, vigencia_inicio)
  WHERE removido_em IS NULL;

-- ── 2. Lançamentos (pagamentos e carga inicial) ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.clinica_lancamentos (
  id                   BIGSERIAL     PRIMARY KEY,
  clinica_id           INTEGER       NOT NULL REFERENCES public.clinicas(id),
  conta                TEXT          NOT NULL CHECK (conta IN ('repasse', 'comissao', 'aluguel')),
  tipo                 TEXT          NOT NULL CHECK (tipo IN ('pagamento', 'pagamento_anterior', 'saldo_inicial')),
  valor                NUMERIC(10,2) NOT NULL CHECK (valor > 0),
  data                 DATE          NOT NULL,
  forma                TEXT          CHECK (forma IN ('pix', 'dinheiro')),
  status               TEXT          NOT NULL DEFAULT 'confirmado'
                                     CHECK (status IN ('confirmado', 'aguardando_assinatura')),
  comprovante_arquivo  TEXT,
  comprovante_mime     TEXT,
  comprovante_sha256   TEXT,
  pix_id_transacao     TEXT,
  -- Dinheiro: quem assinou o recibo pela clínica.
  assinado_por         TEXT,
  -- Resultado da leitura automática do comprovante (Gemini), para auditoria.
  leitura_ia           JSONB,
  observacao           TEXT,
  criado_por           INTEGER       REFERENCES public.system_users(id),
  criado_em            TIMESTAMPTZ   NOT NULL DEFAULT now(),
  confirmado_em        TIMESTAMPTZ,
  confirmado_por       INTEGER       REFERENCES public.system_users(id),
  cancelado_em         TIMESTAMPTZ,
  cancelado_por        INTEGER       REFERENCES public.system_users(id),
  cancelado_motivo     TEXT,
  CONSTRAINT clinica_lanc_cancel_motivo
    CHECK (cancelado_em IS NULL OR char_length(btrim(coalesce(cancelado_motivo, ''))) > 0),
  CONSTRAINT clinica_lanc_pagamento_forma
    CHECK (tipo <> 'pagamento' OR forma IS NOT NULL),
  -- Pagamento só conta como confirmado com comprovante anexado.
  CONSTRAINT clinica_lanc_confirmado_comprovante
    CHECK (tipo <> 'pagamento' OR status <> 'confirmado' OR comprovante_arquivo IS NOT NULL),
  -- PIX nunca fica aguardando: o comprovante vai junto.
  CONSTRAINT clinica_lanc_pix_confirmado
    CHECK (forma IS DISTINCT FROM 'pix' OR status = 'confirmado'),
  -- Carga inicial sempre explica de onde veio o valor.
  CONSTRAINT clinica_lanc_carga_observacao
    CHECK (tipo = 'pagamento' OR char_length(btrim(coalesce(observacao, ''))) > 0),
  CONSTRAINT clinica_lanc_carga_status
    CHECK (tipo = 'pagamento' OR status = 'confirmado')
);

CREATE INDEX IF NOT EXISTS clinica_lancamentos_conta_idx
  ON public.clinica_lancamentos (clinica_id, conta, data);

-- O mesmo comprovante (arquivo ou transação PIX) não entra duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS clinica_lancamentos_sha_uidx
  ON public.clinica_lancamentos (comprovante_sha256)
  WHERE cancelado_em IS NULL AND comprovante_sha256 IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS clinica_lancamentos_pix_uidx
  ON public.clinica_lancamentos (pix_id_transacao)
  WHERE cancelado_em IS NULL AND pix_id_transacao IS NOT NULL;

-- ── 3. Fechamento mensal assinado ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.clinica_fechamentos (
  id                  BIGSERIAL    PRIMARY KEY,
  clinica_id          INTEGER      NOT NULL REFERENCES public.clinicas(id),
  -- Dia 1 do mês fechado.
  competencia         DATE         NOT NULL CHECK (EXTRACT(DAY FROM competencia) = 1),
  arquivo_assinado    TEXT         NOT NULL,
  arquivo_mime        TEXT,
  arquivo_sha256      TEXT,
  assinado_por        TEXT,
  observacao          TEXT,
  criado_por          INTEGER      REFERENCES public.system_users(id),
  criado_em           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  removido_em         TIMESTAMPTZ,
  removido_por        INTEGER      REFERENCES public.system_users(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS clinica_fechamentos_mes_uidx
  ON public.clinica_fechamentos (clinica_id, competencia)
  WHERE removido_em IS NULL;

-- ── 4. Baixa do exame feita pelo extrato ─────────────────────────────────────
-- TRUE quando quem marcou repasse_confirmado / comissao_clinica_confirmada foi
-- um pagamento do extrato (e o extrato pode desfazer se o pagamento for
-- cancelado). Exame confirmado por outro caminho (antes desta versão) fica com
-- FALSE: já foi acertado fora do extrato e não entra nas contas novas.
ALTER TABLE public.agendamentos ADD COLUMN IF NOT EXISTS repasse_via_extrato  BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.agendamentos ADD COLUMN IF NOT EXISTS comissao_via_extrato BOOLEAN NOT NULL DEFAULT FALSE;

-- ── 5. RLS: acesso 100% service role server-side (como as demais) ─────────────
ALTER TABLE public.clinica_aluguel      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinica_lancamentos  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinica_fechamentos  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.clinica_aluguel     FROM anon, authenticated;
REVOKE ALL ON TABLE public.clinica_lancamentos FROM anon, authenticated;
REVOKE ALL ON TABLE public.clinica_fechamentos FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.clinica_aluguel_id_seq     FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.clinica_lancamentos_id_seq FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.clinica_fechamentos_id_seq FROM anon, authenticated;

COMMIT;

-- ── Conferência (rodar depois, opcional) ─────────────────────────────────────
-- SELECT column_name FROM information_schema.columns
--  WHERE table_name = 'agendamentos' AND column_name LIKE '%via_extrato';
-- SELECT count(*) FROM public.clinica_lancamentos;
-- SELECT count(*) AS repasses_pendentes FROM public.agendamentos
--  WHERE pagamento_responsavel = 'clinica' AND repasse_confirmado IS NOT TRUE
--    AND status NOT IN ('cancelado', 'faltou');
