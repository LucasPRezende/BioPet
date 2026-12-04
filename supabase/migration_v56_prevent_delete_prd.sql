-- Migration v56: Expansão do bloqueio de deleção (prevent_delete) para tabelas financeiras e cadastrais
--
-- ATENÇÃO: APLICAR SOMENTE NO BANCO DE PRODUÇÃO (ykhshkgdikjplnedtxye) PELO SUPABASE SQL EDITOR!
-- (Não executar via scripts/migrate.mjs pois contém bloco PL/pgSQL com $$).
-- O banco de DEV permanece sem bloqueio para permitir limpeza de dados de teste.
--
-- Para executar uma exclusão legítima como DBA em produção:
--   BEGIN;
--   SET LOCAL app.allow_delete = 'true';
--   DELETE FROM <tabela> WHERE ...;
--   COMMIT;
--
-- Tabelas INTENCIONALMENTE FORA deste bloqueio (o sistema executa DELETE legítimo nelas):
--   - consumivel_compras          (DELETE /api/estoque/compras/[id] exclui lote intacto lançado errado)
--   - agendamento_exames          (recriado ao editar exames de um agendamento)
--   - agendamento_bioquimica      (recriado ao editar sub-exames de um agendamento)
--   - agendamento_testes_rapidos  (recriado ao editar testes rápidos de um agendamento)
--   - clinica_exames_permitidos   (recriado ao atualizar exames liberados para uma clínica)
--   - push_subscriptions          (removido quando o navegador cancela assinatura Web Push)
--   - feriados                    (exclusão administrativa de feriado)
--   - bioquimica_referencia       (exclusão administrativa de referência)
--   - comissoes_exame             (exclusão administrativa de tipo de exame sem uso)
--   - hemograma_referencia, urinalise_referencia, exame_pcr_consumiveis (edição de referências/kits)

CREATE OR REPLACE FUNCTION public.prevent_delete()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF current_setting('app.allow_delete', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION
      '[BioPet] Deleção bloqueada na tabela "%". '
      'Esta tabela é protegida contra exclusão. '
      'Para deletar como DBA: SET LOCAL app.allow_delete = ''true'' dentro de uma transação explícita.',
      TG_TABLE_NAME;
  END IF;

  RETURN NULL;
END;
$$;

-- Reafirma as 4 tabelas originais da migration_v24 (idempotente)
DROP TRIGGER IF EXISTS trg_no_delete_agendamentos ON agendamentos;
CREATE TRIGGER trg_no_delete_agendamentos
AFTER DELETE ON agendamentos
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_laudos ON laudos;
CREATE TRIGGER trg_no_delete_laudos
AFTER DELETE ON laudos
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_tutores ON tutores;
CREATE TRIGGER trg_no_delete_tutores
AFTER DELETE ON tutores
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_pets ON pets;
CREATE TRIGGER trg_no_delete_pets
AFTER DELETE ON pets
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

-- Expande para tabelas financeiras, auditoria de estoque e cadastros mestres
DROP TRIGGER IF EXISTS trg_no_delete_pagamentos_comissao ON pagamentos_comissao;
CREATE TRIGGER trg_no_delete_pagamentos_comissao
AFTER DELETE ON pagamentos_comissao
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_saldo_inicial_comissao ON saldo_inicial_comissao;
CREATE TRIGGER trg_no_delete_saldo_inicial_comissao
AFTER DELETE ON saldo_inicial_comissao
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_consumivel_movimentos ON consumivel_movimentos;
CREATE TRIGGER trg_no_delete_consumivel_movimentos
AFTER DELETE ON consumivel_movimentos
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_consumiveis ON consumiveis;
CREATE TRIGGER trg_no_delete_consumiveis
AFTER DELETE ON consumiveis
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_clinicas ON clinicas;
CREATE TRIGGER trg_no_delete_clinicas
AFTER DELETE ON clinicas
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_veterinarios ON veterinarios;
CREATE TRIGGER trg_no_delete_veterinarios
AFTER DELETE ON veterinarios
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

DROP TRIGGER IF EXISTS trg_no_delete_system_users ON system_users;
CREATE TRIGGER trg_no_delete_system_users
AFTER DELETE ON system_users
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();

-- Histórico de preços (Preços 2a, v49) é trilha de auditoria: nunca é apagado pelo sistema
DROP TRIGGER IF EXISTS trg_no_delete_historico_precos ON historico_precos;
CREATE TRIGGER trg_no_delete_historico_precos
AFTER DELETE ON historico_precos
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_delete();
