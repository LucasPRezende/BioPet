/**
 * lab-pedidos-db.ts — montagem dos itens do pedido de Labs Parceiros
 * (Labocani, Hormonalle) a partir do catálogo, com snapshot de custo e preço.
 *
 * O preço é SEMPRE calculado aqui (backend), via precoVendaLab — nunca vem do
 * front. A parte que decide (validar e calcular) é pura (montarItensPuro) para
 * ser testada sem banco; montarItensPedido só busca as linhas e chama a pura.
 */

import { supabase } from '@/lib/supabase'
import { precoVendaLab, round2, type TipoCobranca } from '@/lib/lab-financeiro'

export interface LabExameLinha {
  id:               number
  laboratorio_id:   number
  codigo:           string | null
  nome:             string
  prazo_dias_uteis: number | null
  custo:            number | string | null
  preco_cliente:    number | string | null
  preco_parceiro:   number | string | null
  sob_consulta:     boolean
  ativo:            boolean
}

export interface LabLaboratorioLinha {
  id:                  number
  nome:                string
  ativo:               boolean
  margem_cliente_pct:  number | string
  margem_parceiro_pct: number | string
}

export interface ItemPedidoSnapshot {
  lab_exame_id:     number
  laboratorio_id:   number
  codigo:           string | null
  nome:             string
  prazo_dias_uteis: number | null
  custo_snapshot:   number
  preco_snapshot:   number
}

export type ResultadoMontagem =
  | { itens: ItemPedidoSnapshot[]; valorTotal: number; custoTotal: number; error?: undefined }
  | { error: string; itens?: undefined; valorTotal?: undefined; custoTotal?: undefined }

const numOuNull = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v)

/**
 * Valida e monta os itens (pura). Recusa: lista vazia, id inválido ou repetido,
 * exame inexistente/inativo, lab inexistente/inativo, exame sob consulta, sem
 * custo, ou sem preço de venda calculável.
 */
export function montarItensPuro(
  labExameIds: unknown[],
  exames: LabExameLinha[],
  labs: LabLaboratorioLinha[],
  tipo: TipoCobranca,
): ResultadoMontagem {
  if (!Array.isArray(labExameIds) || labExameIds.length === 0) {
    return { error: 'Selecione ao menos um exame.' }
  }
  const ids: number[] = []
  for (const bruto of labExameIds) {
    const id = Number(bruto)
    if (!Number.isInteger(id) || id <= 0) return { error: 'Exame inválido na lista.' }
    if (ids.includes(id)) return { error: 'O mesmo exame foi incluído mais de uma vez.' }
    ids.push(id)
  }

  const examePorId = new Map(exames.map(e => [Number(e.id), e]))
  const labPorId   = new Map(labs.map(l => [Number(l.id), l]))

  const itens: ItemPedidoSnapshot[] = []
  for (const id of ids) {
    const e = examePorId.get(id)
    if (!e) return { error: `Exame #${id} não encontrado no catálogo.` }
    if (!e.ativo) return { error: `O exame "${e.nome}" está inativo.` }
    const lab = labPorId.get(Number(e.laboratorio_id))
    if (!lab) return { error: `Laboratório do exame "${e.nome}" não encontrado.` }
    if (!lab.ativo) return { error: `O laboratório ${lab.nome} está inativo.` }
    if (e.sob_consulta) return { error: `O exame "${e.nome}" é sob consulta e não entra em pedido.` }

    const custo = numOuNull(e.custo)
    if (custo === null || !Number.isFinite(custo) || custo <= 0) {
      return { error: `O exame "${e.nome}" está sem custo cadastrado.` }
    }
    const preco = precoVendaLab(
      {
        custo,
        preco_cliente:  numOuNull(e.preco_cliente),
        preco_parceiro: numOuNull(e.preco_parceiro),
        sob_consulta:   e.sob_consulta,
      },
      { margem_cliente_pct: Number(lab.margem_cliente_pct), margem_parceiro_pct: Number(lab.margem_parceiro_pct) },
      tipo,
    )
    if (preco === null || !Number.isFinite(preco) || preco <= 0) {
      return { error: `O exame "${e.nome}" está sem preço de venda.` }
    }

    itens.push({
      lab_exame_id:     id,
      laboratorio_id:   Number(e.laboratorio_id),
      codigo:           e.codigo ?? null,
      nome:             e.nome,
      prazo_dias_uteis: e.prazo_dias_uteis ?? null,
      custo_snapshot:   round2(custo),
      preco_snapshot:   preco,
    })
  }

  return {
    itens,
    valorTotal: round2(itens.reduce((s, i) => s + i.preco_snapshot, 0)),
    custoTotal: round2(itens.reduce((s, i) => s + i.custo_snapshot, 0)),
  }
}

/** Busca os exames e os labs no banco e monta os itens com snapshot. */
export async function montarItensPedido(labExameIds: number[], tipo: TipoCobranca): Promise<ResultadoMontagem> {
  if (!Array.isArray(labExameIds) || labExameIds.length === 0) {
    return { error: 'Selecione ao menos um exame.' }
  }
  const ids = labExameIds.map(Number).filter(n => Number.isInteger(n) && n > 0)

  const { data: exames, error: errEx } = await supabase
    .from('lab_exames')
    .select('id, laboratorio_id, codigo, nome, prazo_dias_uteis, custo, preco_cliente, preco_parceiro, sob_consulta, ativo')
    .in('id', ids)
  if (errEx) return { error: 'Erro ao carregar o catálogo de exames.' }

  const labIds = Array.from(new Set((exames ?? []).map(e => Number(e.laboratorio_id))))
  let labs: LabLaboratorioLinha[] = []
  if (labIds.length > 0) {
    const { data, error: errLab } = await supabase
      .from('lab_laboratorios')
      .select('id, nome, ativo, margem_cliente_pct, margem_parceiro_pct')
      .in('id', labIds)
    if (errLab) return { error: 'Erro ao carregar os laboratórios.' }
    labs = (data ?? []) as LabLaboratorioLinha[]
  }

  return montarItensPuro(labExameIds, (exames ?? []) as LabExameLinha[], labs, tipo)
}

/**
 * Desfazer o pagamento direto no pedido: só cobrança na hora, já pago e fora de
 * fatura (pagamento de fatura se desfaz pela fatura).
 */
export function podeDesfazerPagamento(p: {
  forma_cobranca: string
  status_pagamento: string
  fatura_id: number | null
  mp_payment_id?: string | null
}): { ok: true } | { ok: false; motivo: string } {
  if (p.forma_cobranca !== 'na_hora' || p.fatura_id !== null) {
    return { ok: false, motivo: 'Pedido de fatura: o pagamento se desfaz pela fatura.' }
  }
  if (p.status_pagamento !== 'pago') return { ok: false, motivo: 'Pedido não está pago.' }
  // Pago pelo link: o dinheiro está no Mercado Pago; desfazer aqui não devolve nada.
  if (p.mp_payment_id) return { ok: false, motivo: 'Pago pelo Mercado Pago: o estorno é feito no painel do Mercado Pago.' }
  return { ok: true }
}

/** Colunas do pedido (explícitas: no DEV a tabela tem colunas antigas que não usamos). */
export const PEDIDO_COLS =
  'id, tutor_id, pet_id, origem, tipo_cobranca, forma_cobranca, clinica_id, vet_id, agendamento_id, ' +
  'status, valor_total, custo_total, status_pagamento, forma_pagamento, pago_em, recebido_por, fatura_id, ' +
  'enviado_em, concluido_em, cancelado_em, observacoes, criado_por, criado_em'

export const ITEM_COLS =
  'id, pedido_id, lab_exame_id, laboratorio_id, codigo, nome, prazo_dias_uteis, custo_snapshot, preco_snapshot, pagamento_lab_id'

/** Lucro do pedido (preço cobrado − custo do lab). */
export function lucroPedido(p: { valor_total: number | string; custo_total: number | string }): number {
  return round2(Number(p.valor_total) - Number(p.custo_total))
}
