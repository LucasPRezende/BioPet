/**
 * Qual exame de um agendamento (possivelmente combinado, ex.: "Raio-X, Ultrassom
 * Abdominal Total") está sendo revisado. A revisão grava SÓ esse tipo — antes
 * herdava o tipo_exame inteiro do original e o Raio-X vinha junto da ultra.
 * Compartilhado entre o painel admin, o agente de WhatsApp e a listagem de
 * revisões disponíveis.
 */
import { supabase } from '@/lib/supabase'

export function splitTipos(tipoExame: string | null | undefined): string[] {
  return (tipoExame ?? '').split(',').map(t => t.trim()).filter(Boolean)
}

/** Configs elegíveis (permite_revisao) na ordem em que aparecem no agendamento. */
export function configsElegiveis<C extends { tipo_exame: string; permite_revisao?: boolean }>(
  tipoExameOriginal: string,
  configs: C[],
): C[] {
  return splitTipos(tipoExameOriginal)
    .map(t => configs.find(c => c.tipo_exame === t && c.permite_revisao !== false))
    .filter((c): c is C => !!c)
}

export type EscolhaConfig<C> =
  | { ok: true; config: C }
  | { ok: false; erro: string }

/**
 * Escolhe a config da revisão. Sem `tipoPedido`, usa o primeiro tipo elegível
 * (comportamento histórico). Com `tipoPedido`, exige que seja um dos tipos do
 * original e que permita revisão.
 */
export function escolherConfigRevisao<C extends { tipo_exame: string; permite_revisao?: boolean }>(
  tipoExameOriginal: string,
  configs: C[],
  tipoPedido?: string | null,
): EscolhaConfig<C> {
  const elegiveis = configsElegiveis(tipoExameOriginal, configs)
  if (elegiveis.length === 0) {
    return { ok: false, erro: `O exame "${tipoExameOriginal}" não permite revisão.` }
  }
  const pedido = tipoPedido?.trim()
  if (!pedido) return { ok: true, config: elegiveis[0] }
  const achado = elegiveis.find(c => c.tipo_exame === pedido)
  if (!achado) {
    const opcoes = elegiveis.map(c => c.tipo_exame).join(', ')
    return {
      ok: false,
      erro: `"${pedido}" não é um exame revisável deste agendamento. Opções: ${opcoes}.`,
    }
  }
  return { ok: true, config: achado }
}

/**
 * Quantas revisões ativas já existem para ESTE tipo de exame. Conta pelo tipo
 * gravado na revisão (linhas antigas combinadas também contam para cada tipo
 * que continham, o que é o lado seguro).
 */
export function contarRevisoesDoTipo(
  revisoes: { tipo_exame: string | null }[],
  tipo: string,
): number {
  return revisoes.filter(r => splitTipos(r.tipo_exame).includes(tipo)).length
}

/**
 * Duração do exame revisado, pela tabela comissoes_exame (mesma fonte do
 * `agendar`). Lança em falha de consulta — duração errada mexeria em horário
 * especial/conflito sem avisar. Default 30 min se o tipo não tiver cadastro.
 */
export async function duracaoDoTipo(tipo: string): Promise<number> {
  const { data, error } = await supabase
    .from('comissoes_exame')
    .select('duracao_minutos')
    .eq('tipo_exame', tipo)
    .maybeSingle()
  if (error) throw new Error(`duracaoDoTipo: falha ao consultar comissoes_exame — ${error.message}`)
  return data?.duracao_minutos ?? 30
}
