-- Migration v58: Labs Parceiros sem frete (Labocani e Hormonalle) — financeiro
--
-- Encaminhamento de exames a laboratórios que NÃO usam frete (o lab recolhe a
-- amostra / rota própria). O foco é dinheiro:
--   - catálogo com custo do lab e preço de venda (margem % por lab + ajuste por exame)
--   - pedido separado (pedido_lab) com snapshot de custo e preço
--   - cobrança: tutor paga na hora; clínica/vet paga na hora OU acumula em fatura
--   - pagamento ao lab: cada lab tem sua regra (mensal ou por pedido)
--   - lucro = preço cobrado − custo do lab
--
-- COMPATÍVEL COM OS DOIS CENÁRIOS (pode rodar de novo sem erro):
--   - banco limpo (PRD): cria tudo.
--   - banco que já tem as tabelas da branch antiga feature/labs-parceiros
--     (v39–v42, aplicadas no DEV): lab_laboratorios, lab_exames, pedido_lab e
--     pedido_lab_item já existem com outro formato. O CREATE TABLE é pulado e
--     os ALTER TABLE ... ADD COLUMN IF NOT EXISTS completam as colunas novas.
--     Nada é apagado; colunas antigas (cor_tubo, endereco_json...) ficam.
--   - Sem índice único no catálogo: os dados antigos do DEV têm nome repetido
--     na mesma categoria. O seed evita duplicar com WHERE NOT EXISTS.
--   - CHECKs só valem nas tabelas criadas aqui; nas antigas as colunas são
--     adicionadas sem CHECK para não quebrar com linhas de teste antigas.
--
-- Regras de negócio na Etapa 15 de docs/REGRAS_DE_NEGOCIO.md.
-- Acesso 100% service role (RLS ligado sem policy).

-- ── Laboratórios ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lab_laboratorios (
  id          SERIAL PRIMARY KEY,
  nome        TEXT NOT NULL UNIQUE,
  ativo       BOOLEAN NOT NULL DEFAULT TRUE,
  observacoes TEXT,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Como a BioPet paga o lab:
--   'mensal'     → acumula o mês (competência = mês do envio), vence no
--                  pagamento_dia_vencimento do mês seguinte
--   'por_pedido' → cada pedido enviado é pago à parte, vence
--                  pagamento_prazo_dias depois do envio (0 = à vista)
-- Margem padrão sobre o custo (preço de venda = custo × (1 + margem/100)).
ALTER TABLE lab_laboratorios
  ADD COLUMN IF NOT EXISTS pagamento_modo           TEXT NOT NULL DEFAULT 'mensal'
    CHECK (pagamento_modo IN ('mensal', 'por_pedido')),
  ADD COLUMN IF NOT EXISTS pagamento_dia_vencimento INTEGER
    CHECK (pagamento_dia_vencimento BETWEEN 1 AND 28),
  ADD COLUMN IF NOT EXISTS pagamento_prazo_dias     INTEGER NOT NULL DEFAULT 0
    CHECK (pagamento_prazo_dias >= 0),
  ADD COLUMN IF NOT EXISTS margem_cliente_pct       NUMERIC(6,2) NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS margem_parceiro_pct      NUMERIC(6,2) NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS contato                  TEXT,
  ADD COLUMN IF NOT EXISTS observacoes              TEXT;

-- ── Catálogo ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lab_exames (
  id               SERIAL PRIMARY KEY,
  laboratorio_id   INTEGER NOT NULL REFERENCES lab_laboratorios(id),
  codigo           TEXT,
  nome             TEXT NOT NULL,
  categoria        TEXT,
  prazo_dias_uteis INTEGER,
  custo            NUMERIC(10,2),            -- o que a BioPet paga ao lab
  preco_cliente    NUMERIC(10,2),            -- ajuste manual; NULL = custo + margem cliente do lab
  preco_parceiro   NUMERIC(10,2),            -- ajuste manual; NULL = custo + margem parceiro do lab
  sob_consulta     BOOLEAN NOT NULL DEFAULT FALSE,  -- sem preço fechado: fora do pedido
  ativo            BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE lab_exames
  ADD COLUMN IF NOT EXISTS material      TEXT,
  ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS lab_exames_lab_cat_nome_idx ON lab_exames (laboratorio_id, categoria, nome);

-- ── Como cada clínica / vet parceiro paga a BioPet ────────────────────────────
-- 'na_hora' → paga cada pedido (como o tutor); 'fatura' → acumula e recebe
-- fatura com vencimento (dia sugerido em lab_dia_vencimento, editável na fatura).
ALTER TABLE clinicas
  ADD COLUMN IF NOT EXISTS lab_cobranca TEXT NOT NULL DEFAULT 'na_hora'
    CHECK (lab_cobranca IN ('na_hora', 'fatura')),
  ADD COLUMN IF NOT EXISTS lab_dia_vencimento INTEGER
    CHECK (lab_dia_vencimento BETWEEN 1 AND 28);
ALTER TABLE veterinarios
  ADD COLUMN IF NOT EXISTS lab_cobranca TEXT NOT NULL DEFAULT 'na_hora'
    CHECK (lab_cobranca IN ('na_hora', 'fatura')),
  ADD COLUMN IF NOT EXISTS lab_dia_vencimento INTEGER
    CHECK (lab_dia_vencimento BETWEEN 1 AND 28);

-- ── Fatura para clínica / vet (contas a receber) ─────────────────────────────
CREATE TABLE IF NOT EXISTS lab_fatura (
  id              SERIAL PRIMARY KEY,
  clinica_id      INTEGER REFERENCES clinicas(id),
  vet_id          INTEGER REFERENCES veterinarios(id),
  vencimento      DATE NOT NULL,
  valor_total     NUMERIC(10,2) NOT NULL,
  status          TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'paga', 'cancelada')),
  forma_pagamento TEXT,
  pago_em         TIMESTAMPTZ,
  observacoes     TEXT,
  criado_por      INTEGER REFERENCES system_users(id),
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((clinica_id IS NULL) <> (vet_id IS NULL))
);
CREATE INDEX IF NOT EXISTS lab_fatura_status_idx ON lab_fatura (status, vencimento);

-- ── Pagamento ao laboratório (contas a pagar, registro do que foi pago) ──────
CREATE TABLE IF NOT EXISTS lab_pagamento (
  id              SERIAL PRIMARY KEY,
  laboratorio_id  INTEGER NOT NULL REFERENCES lab_laboratorios(id),
  referencia      TEXT NOT NULL,            -- '2026-12' (mensal) ou 'pedido:123' (por pedido)
  vencimento      DATE,
  valor_previsto  NUMERIC(10,2) NOT NULL,   -- soma dos custos no sistema
  valor_pago      NUMERIC(10,2) NOT NULL,   -- o que foi pago de fato (fatura do lab)
  pago_em         DATE NOT NULL,
  forma_pagamento TEXT,
  observacoes     TEXT,                     -- nº da NF/fatura do lab, diferença etc.
  registrado_por  INTEGER REFERENCES system_users(id),
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Pedido ────────────────────────────────────────────────────────────────────
-- status: confirmado → coleta_agendada → coletado → enviado → concluido
--         cancelado só antes de enviado e sem pagamento/fatura
-- status_pagamento: pendente → pago (na hora) | pendente → faturado → pago (fatura)
CREATE TABLE IF NOT EXISTS pedido_lab (
  id               SERIAL PRIMARY KEY,
  tutor_id         INTEGER NOT NULL REFERENCES tutores(id),
  pet_id           INTEGER NOT NULL REFERENCES pets(id),
  origem           TEXT NOT NULL CHECK (origem IN ('admin', 'clinica', 'vet')),
  tipo_cobranca    TEXT NOT NULL CHECK (tipo_cobranca IN ('cliente', 'parceiro')),
  clinica_id       INTEGER REFERENCES clinicas(id),
  vet_id           INTEGER REFERENCES veterinarios(id),
  agendamento_id   INTEGER REFERENCES agendamentos(id),   -- horário da coleta (opcional)
  status           TEXT NOT NULL DEFAULT 'confirmado'
                   CHECK (status IN ('confirmado', 'coleta_agendada', 'coletado', 'enviado', 'concluido', 'cancelado')),
  valor_total      NUMERIC(10,2) NOT NULL,
  status_pagamento TEXT NOT NULL DEFAULT 'pendente'
                   CHECK (status_pagamento IN ('pendente', 'faturado', 'pago')),
  observacoes      TEXT,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE pedido_lab
  ADD COLUMN IF NOT EXISTS forma_cobranca TEXT NOT NULL DEFAULT 'na_hora',  -- 'na_hora' | 'fatura'
  ADD COLUMN IF NOT EXISTS custo_total    NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS forma_pagamento TEXT,
  ADD COLUMN IF NOT EXISTS pago_em        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recebido_por   INTEGER REFERENCES system_users(id),
  ADD COLUMN IF NOT EXISTS fatura_id      INTEGER REFERENCES lab_fatura(id),
  ADD COLUMN IF NOT EXISTS enviado_em     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS concluido_em   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelado_em   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS criado_por     INTEGER REFERENCES system_users(id);
-- Na tabela antiga o padrão era 'rascunho'; o fluxo novo começa em 'confirmado'.
ALTER TABLE pedido_lab ALTER COLUMN status SET DEFAULT 'confirmado';
CREATE INDEX IF NOT EXISTS pedido_lab_status_pag_idx ON pedido_lab (status, status_pagamento);
CREATE INDEX IF NOT EXISTS pedido_lab_fatura_idx     ON pedido_lab (fatura_id);
CREATE INDEX IF NOT EXISTS pedido_lab_criado_idx     ON pedido_lab (criado_em);

CREATE TABLE IF NOT EXISTS pedido_lab_item (
  id               SERIAL PRIMARY KEY,
  pedido_id        INTEGER NOT NULL REFERENCES pedido_lab(id) ON DELETE CASCADE,
  lab_exame_id     INTEGER NOT NULL REFERENCES lab_exames(id),
  laboratorio_id   INTEGER NOT NULL REFERENCES lab_laboratorios(id),
  codigo           TEXT,
  nome             TEXT NOT NULL,
  custo_snapshot   NUMERIC(10,2) NOT NULL,
  preco_snapshot   NUMERIC(10,2) NOT NULL
);
ALTER TABLE pedido_lab_item
  ADD COLUMN IF NOT EXISTS prazo_dias_uteis INTEGER,
  ADD COLUMN IF NOT EXISTS pagamento_lab_id INTEGER REFERENCES lab_pagamento(id);
CREATE INDEX IF NOT EXISTS pedido_lab_item_pedido_idx ON pedido_lab_item (pedido_id);
CREATE INDEX IF NOT EXISTS pedido_lab_item_pagar_idx  ON pedido_lab_item (laboratorio_id, pagamento_lab_id);

ALTER TABLE lab_laboratorios ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_exames       ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_fatura       ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_pagamento    ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_lab       ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_lab_item  ENABLE ROW LEVEL SECURITY;

-- Mesmo padrão da v55: nada para anon/authenticated.
REVOKE ALL ON lab_laboratorios, lab_exames, lab_fatura, lab_pagamento, pedido_lab, pedido_lab_item
  FROM anon, authenticated;

-- Como a BioPet paga cada lab (decidido pelo Lucas em 08/12/2026):
--   Labocani   → por pedido, à vista (paga assim que manda a amostra)
--   Hormonalle → mensal, vence dia 10 do mês seguinte
INSERT INTO lab_laboratorios (nome, pagamento_modo, pagamento_dia_vencimento, pagamento_prazo_dias) VALUES
  ('Labocani',   'por_pedido', NULL, 0),
  ('Hormonalle', 'mensal',     10,   0)
ON CONFLICT (nome) DO NOTHING;

-- Hormonalle pode já existir (branch antiga, só no DEV): completa o dia sem sobrescrever.
UPDATE lab_laboratorios
   SET pagamento_dia_vencimento = COALESCE(pagamento_dia_vencimento, 10)
 WHERE nome = 'Hormonalle' AND pagamento_modo = 'mensal';

UPDATE lab_laboratorios
   SET contato = COALESCE(contato, CASE nome
         WHEN 'Labocani'   THEN 'Estrada do Areal, 1105, Cabral, Paracambi/RJ · (21) 3678-7726 / (21) 98582-1022 · CNPJ 20.093.692/0001-77'
         WHEN 'Hormonalle' THEN 'Rua Alvorada 1289, 214/215, Vila Olímpia, São Paulo/SP · (11) 5200-0993 / (11) 99372-8585'
       END)
 WHERE nome IN ('Labocani', 'Hormonalle');

-- O catálogo (custos das tabelas) entra por supabase/seed_labs_v58.sql.
