-- Migration v59: Labs Parceiros — histórico das faturas + operações atômicas
--
-- Pré-requisito: v58 (lab_fatura, pedido_lab).
--
-- 1. lab_fatura_pedido: quais pedidos entraram em cada fatura e com que valor.
--    Fica gravado mesmo depois que a fatura é cancelada (o pedido volta para
--    "a faturar", mas a fatura cancelada continua mostrando o que tinha).
-- 2. lab_fatura ganha cancelada_em / cancelada_por.
-- 3. Funções que fazem cada operação da fatura numa transação só (ou tudo
--    acontece, ou nada): gerar, pagar, cancelar e estornar. Antes eram vários
--    passos separados vindos do servidor, com "desfazer" se algo falhasse.
--    Erros saem como RAISE EXCEPTION com um código (LAB_...) que a rota
--    traduz para a mensagem da tela.
--
-- Rodar no DEV primeiro. Idempotente.

BEGIN;

-- ── 1. Histórico ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lab_fatura_pedido (
  fatura_id   INTEGER NOT NULL REFERENCES lab_fatura(id),
  pedido_id   INTEGER NOT NULL REFERENCES pedido_lab(id),
  valor       NUMERIC(10,2) NOT NULL,       -- valor do pedido quando entrou na fatura
  incluido_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (fatura_id, pedido_id)
);
CREATE INDEX IF NOT EXISTS lab_fatura_pedido_pedido_idx ON lab_fatura_pedido (pedido_id);
ALTER TABLE lab_fatura_pedido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lab_fatura_pedido FROM anon, authenticated;

-- Faturas que já existiam (geradas antes da v59): grava o vínculo atual.
INSERT INTO lab_fatura_pedido (fatura_id, pedido_id, valor)
SELECT fatura_id, id, valor_total FROM pedido_lab WHERE fatura_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- ── 2. Quem cancelou ──────────────────────────────────────────────────────────
ALTER TABLE lab_fatura
  ADD COLUMN IF NOT EXISTS cancelada_em  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelada_por INTEGER REFERENCES system_users(id);

-- ── 3. Operações ──────────────────────────────────────────────────────────────

-- Gera a fatura de UM pagador com os pedidos informados. Trava os pedidos,
-- confere que todos ainda podem entrar (fatura, não cancelado, sem fatura,
-- pendente, do pagador) e grava fatura + histórico + pedidos juntos.
-- O total vem do banco, nunca de quem chamou.
CREATE OR REPLACE FUNCTION lab_gerar_fatura(
  p_clinica_id  integer,
  p_vet_id      integer,
  p_vencimento  date,
  p_pedido_ids  integer[],
  p_observacoes text,
  p_criado_por  integer
) RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_pedidos  integer[];
  v_qtd_pedi integer;
  v_total    numeric;
  v_fatura   integer;
BEGIN
  IF (p_clinica_id IS NULL) = (p_vet_id IS NULL) THEN
    RAISE EXCEPTION 'LAB_PAGADOR_INVALIDO';
  END IF;
  IF p_vencimento IS NULL THEN
    RAISE EXCEPTION 'LAB_VENCIMENTO_INVALIDO';
  END IF;

  SELECT count(DISTINCT x) INTO v_qtd_pedi FROM unnest(p_pedido_ids) AS x;
  IF COALESCE(v_qtd_pedi, 0) = 0 THEN
    RAISE EXCEPTION 'LAB_SEM_PEDIDOS';
  END IF;

  -- Trava os pedidos: outra fatura/pagamento/cancelamento espera esta terminar.
  PERFORM 1 FROM pedido_lab WHERE id = ANY(p_pedido_ids) ORDER BY id FOR UPDATE;

  SELECT array_agg(id ORDER BY id), SUM(valor_total)
    INTO v_pedidos, v_total
    FROM pedido_lab
   WHERE id = ANY(p_pedido_ids)
     AND forma_cobranca = 'fatura'
     AND status <> 'cancelado'
     AND fatura_id IS NULL
     AND status_pagamento = 'pendente'
     AND (
       (p_clinica_id IS NOT NULL AND clinica_id = p_clinica_id)
       OR (p_vet_id IS NOT NULL AND vet_id = p_vet_id AND clinica_id IS NULL)
     );

  IF COALESCE(cardinality(v_pedidos), 0) <> v_qtd_pedi THEN
    RAISE EXCEPTION 'LAB_PEDIDO_INELEGIVEL';
  END IF;

  INSERT INTO lab_fatura (clinica_id, vet_id, vencimento, valor_total, status, observacoes, criado_por)
  VALUES (p_clinica_id, p_vet_id, p_vencimento, ROUND(v_total, 2), 'aberta', p_observacoes, p_criado_por)
  RETURNING id INTO v_fatura;

  INSERT INTO lab_fatura_pedido (fatura_id, pedido_id, valor)
  SELECT v_fatura, id, valor_total FROM pedido_lab WHERE id = ANY(v_pedidos);

  UPDATE pedido_lab
     SET fatura_id = v_fatura, status_pagamento = 'faturado'
   WHERE id = ANY(v_pedidos);

  RETURN v_fatura;
END;
$$;

-- Fatura aberta → paga; todos os pedidos dela ficam pagos.
CREATE OR REPLACE FUNCTION lab_pagar_fatura(
  p_fatura_id    integer,
  p_forma        text,
  p_pago_em      timestamptz,
  p_recebido_por integer
) RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM lab_fatura WHERE id = p_fatura_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LAB_FATURA_NAO_ENCONTRADA'; END IF;
  IF v_status <> 'aberta' THEN RAISE EXCEPTION 'LAB_FATURA_STATUS:%', v_status; END IF;

  UPDATE lab_fatura
     SET status = 'paga', forma_pagamento = p_forma, pago_em = p_pago_em
   WHERE id = p_fatura_id;

  UPDATE pedido_lab
     SET status_pagamento = 'pago', forma_pagamento = p_forma,
         pago_em = p_pago_em, recebido_por = p_recebido_por
   WHERE fatura_id = p_fatura_id;
END;
$$;

-- Fatura aberta → cancelada; os pedidos voltam para "a faturar".
-- O histórico (lab_fatura_pedido) fica.
CREATE OR REPLACE FUNCTION lab_cancelar_fatura(
  p_fatura_id     integer,
  p_cancelada_por integer
) RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM lab_fatura WHERE id = p_fatura_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LAB_FATURA_NAO_ENCONTRADA'; END IF;
  IF v_status <> 'aberta' THEN RAISE EXCEPTION 'LAB_FATURA_STATUS:%', v_status; END IF;

  UPDATE lab_fatura
     SET status = 'cancelada', cancelada_em = NOW(), cancelada_por = p_cancelada_por
   WHERE id = p_fatura_id;

  UPDATE pedido_lab
     SET status_pagamento = 'pendente', fatura_id = NULL
   WHERE fatura_id = p_fatura_id;
END;
$$;

-- Fatura paga → aberta; os pedidos voltam para "faturado".
CREATE OR REPLACE FUNCTION lab_estornar_fatura(
  p_fatura_id integer
) RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM lab_fatura WHERE id = p_fatura_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LAB_FATURA_NAO_ENCONTRADA'; END IF;
  IF v_status <> 'paga' THEN RAISE EXCEPTION 'LAB_FATURA_STATUS:%', v_status; END IF;

  UPDATE lab_fatura
     SET status = 'aberta', forma_pagamento = NULL, pago_em = NULL
   WHERE id = p_fatura_id;

  UPDATE pedido_lab
     SET status_pagamento = 'faturado', forma_pagamento = NULL,
         pago_em = NULL, recebido_por = NULL
   WHERE fatura_id = p_fatura_id;
END;
$$;

-- Só o service role (servidor) executa.
REVOKE ALL ON FUNCTION lab_gerar_fatura(integer, integer, date, integer[], text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION lab_pagar_fatura(integer, text, timestamptz, integer)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION lab_cancelar_fatura(integer, integer)                              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION lab_estornar_fatura(integer)                                       FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION lab_gerar_fatura(integer, integer, date, integer[], text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION lab_pagar_fatura(integer, text, timestamptz, integer)              TO service_role;
GRANT EXECUTE ON FUNCTION lab_cancelar_fatura(integer, integer)                              TO service_role;
GRANT EXECUTE ON FUNCTION lab_estornar_fatura(integer)                                       TO service_role;

COMMIT;

-- Conferência:
-- SELECT proname FROM pg_proc WHERE proname LIKE 'lab\_%fatura';
-- SELECT count(*) FROM lab_fatura_pedido;
