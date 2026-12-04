import 'server-only'
import { supabase } from '@/lib/supabase'

export class TesteRapidoInvalidoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TesteRapidoInvalidoError'
  }
}

/**
 * Preço do laudo de Teste Rápido calculado só no servidor (o `preco_exame` do
 * corpo da requisição é ignorado). Soma o PIX de cada teste, deduplicado:
 * se o laudo é de um agendamento com os testes gravados, vale o snapshot
 * da época do agendamento (agendamento_testes_rapidos.valor_pix); senão, o
 * catálogo (testes_rapidos.preco_pix).
 *
 * A comissão NÃO sai daqui: no laudo fica só a comissão de quem fez o laudo
 * (comissoes_exame.comissao_laudo, via `comissaoLaudo`); a da clínica fica nos
 * testes do agendamento.
 *
 * ID inválido/fora do catálogo ou lista vazia → {@link TesteRapidoInvalidoError} (HTTP 400).
 */
export async function calcularFinanceiroTesteRapido(
  testesIdsRaw: number[],
  agendamentoId: number | null,
): Promise<{ preco_exame: number; uniqueIds: number[] }> {
  const uniqueIds = Array.from(new Set(testesIdsRaw.filter(n => Number.isInteger(n) && n > 0)))
  if (uniqueIds.length === 0) {
    throw new TesteRapidoInvalidoError('Informe ao menos um teste rápido válido (testes_ids).')
  }

  const { data: catRows, error: errCat } = await supabase
    .from('testes_rapidos')
    .select('id, preco_pix')
    .in('id', uniqueIds)
  if (errCat) throw new Error(`Falha ao consultar catálogo de testes rápidos: ${errCat.message}`)

  const catMap = new Map<number, number>()
  for (const r of (catRows ?? []) as { id: number; preco_pix: number | null }[]) {
    catMap.set(Number(r.id), Number(r.preco_pix ?? 0))
  }
  for (const id of uniqueIds) {
    if (!catMap.has(id)) {
      throw new TesteRapidoInvalidoError(`Teste rápido #${id} não encontrado no catálogo.`)
    }
  }

  // Se houver agendamento com itens gravados, prioriza o snapshot histórico da época do agendamento
  const agMap = new Map<number, number>()
  if (agendamentoId) {
    const { data: agRows, error: errAg } = await supabase
      .from('agendamento_testes_rapidos')
      .select('teste_rapido_id, valor_pix')
      .eq('agendamento_id', agendamentoId)
    if (errAg) throw new Error(`Falha ao consultar testes rápidos do agendamento: ${errAg.message}`)
    for (const r of (agRows ?? []) as { teste_rapido_id: number; valor_pix: number | null }[]) {
      agMap.set(Number(r.teste_rapido_id), Number(r.valor_pix ?? 0))
    }
  }

  let preco_exame = 0
  for (const id of uniqueIds) {
    preco_exame += agMap.get(id) ?? catMap.get(id)!
  }

  return {
    preco_exame: Math.round(preco_exame * 100) / 100,
    uniqueIds,
  }
}
