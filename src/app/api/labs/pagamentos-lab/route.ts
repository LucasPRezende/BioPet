import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { parseMoeda } from '@/lib/moeda'
import { agruparAPagar, dataSP, round2, FORMAS_PAGAMENTO } from '@/lib/lab-financeiro'
import {
  STATUS_DEVE_AO_LAB, buscarPorIds, carregarAPagar, carregarLabs, dataValida, num, resumirExames, rotuloReferencia,
} from '@/lib/lab-pagar-db'

// Pagamento da BioPet aos labs parceiros sem frete (Labocani, Hormonalle).
// Só admin. A dívida nasce quando o pedido é enviado ao lab: custo_snapshot de
// cada item, agrupado pela regra do lab (mensal ou por pedido).

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  return { session }
}

const erro = (msg: string, status: number) => NextResponse.json({ error: msg }, { status })

// GET — a pagar (agrupado), histórico de pagamentos e totais.
//   ?laboratorio_id=N filtra o histórico
export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const filtroLab = Number(request.nextUrl.searchParams.get('laboratorio_id'))
  const hoje = dataSP(new Date())

  try {
    const labs = await carregarLabs()
    const { grupos, totais } = await carregarAPagar(hoje, labs)

    let q = supabase
      .from('lab_pagamento')
      .select('id, laboratorio_id, referencia, vencimento, valor_previsto, valor_pago, pago_em, forma_pagamento, observacoes, registrado_por, criado_em')
      .order('pago_em', { ascending: false })
      .order('id', { ascending: false })
      .limit(500)
    if (Number.isInteger(filtroLab) && filtroLab > 0) q = q.eq('laboratorio_id', filtroLab)
    const { data: pags, error } = await q
    if (error) return erro(error.message, 500)

    const pagIds = (pags ?? []).map(p => Number(p.id))
    const itensPagos = pagIds.length
      ? await buscarPorIds<{ id: number; pedido_id: number; pagamento_lab_id: number; nome: string | null; custo_snapshot: number | string }>(pagIds, l => supabase
        .from('pedido_lab_item').select('id, pedido_id, pagamento_lab_id, nome, custo_snapshot').in('pagamento_lab_id', l).order('id'))
      : []
    const autorIds = Array.from(new Set((pags ?? []).map(p => p.registrado_por).filter(Boolean))) as number[]
    const { data: autores } = autorIds.length
      ? await supabase.from('system_users').select('id, nome').in('id', autorIds)
      : { data: [] as { id: number; nome: string }[] }
    const autorNome = new Map((autores ?? []).map(a => [Number(a.id), a.nome as string]))
    const labNome = new Map(labs.map(l => [l.id, l.nome]))

    const pagamentos = (pags ?? []).map(p => {
      const itens = itensPagos.filter(i => Number(i.pagamento_lab_id) === Number(p.id))
      const previsto = Number(p.valor_previsto)
      const pago = Number(p.valor_pago)
      return {
        ...p,
        valor_previsto:    previsto,
        valor_pago:        pago,
        diferenca:         round2(pago - previsto),
        laboratorio_nome:  labNome.get(Number(p.laboratorio_id)) ?? `Lab #${p.laboratorio_id}`,
        referencia_label:  rotuloReferencia(String(p.referencia)),
        qtd_exames:        itens.length,
        exames:            resumirExames(itens),
        pedido_ids:        Array.from(new Set(itens.map(i => Number(i.pedido_id)))).sort((a, b) => a - b),
        registrado_por_nome: p.registrado_por ? autorNome.get(Number(p.registrado_por)) ?? null : null,
      }
    })

    return NextResponse.json({
      hoje,
      laboratorios: labs.map(l => ({
        id: l.id, nome: l.nome, ativo: l.ativo,
        pagamento_modo: l.pagamento_modo,
        pagamento_dia_vencimento: l.pagamento_dia_vencimento,
        pagamento_prazo_dias: l.pagamento_prazo_dias,
      })),
      a_pagar: grupos,
      pagamentos,
      totais,
    })
  } catch (e) {
    return erro(e instanceof Error ? e.message : 'Erro ao carregar.', 500)
  }
}

// POST — registra o pagamento de um grupo (ou parte dele) a um lab.
// O valor previsto, a referência e o vencimento são recalculados aqui; do front
// só vêm os itens e o valor efetivamente pago (que pode diferir: a fatura do lab manda).
export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro
  const session = auth.session

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return erro('Requisição inválida.', 400)

  const laboratorioId = Number(body.laboratorio_id)
  if (!Number.isInteger(laboratorioId) || laboratorioId <= 0) return erro('Laboratório inválido.', 400)

  const brutos: unknown[] = Array.isArray(body.item_ids) ? body.item_ids : []
  const itemIds = Array.from(new Set(brutos.map(Number)))
  if (itemIds.length === 0 || brutos.length === 0 || itemIds.some(id => !Number.isInteger(id) || id <= 0)) {
    return erro('Selecione os exames a pagar.', 400)
  }

  const valorPago = typeof body.valor_pago === 'number' ? round2(body.valor_pago) : parseMoeda(String(body.valor_pago ?? ''))
  if (!Number.isFinite(valorPago) || valorPago < 0) return erro('Valor pago inválido.', 400)

  const hoje = dataSP(new Date())
  const pagoEm = body.pago_em ?? hoje
  if (!dataValida(pagoEm)) return erro('Data do pagamento inválida.', 400)
  if (pagoEm > hoje) return erro('A data do pagamento não pode ser no futuro.', 400)

  const forma = body.forma_pagamento ? String(body.forma_pagamento) : null
  if (forma && !(FORMAS_PAGAMENTO as readonly string[]).includes(forma)) return erro('Forma de pagamento inválida.', 400)

  const observacoes = typeof body.observacoes === 'string' && body.observacoes.trim()
    ? body.observacoes.trim().slice(0, 500) : null

  try {
    const labs = await carregarLabs()
    const lab = labs.find(l => l.id === laboratorioId)
    if (!lab) return erro('Laboratório não encontrado.', 404)

    // Revalida os itens: do lab, sem pagamento, de pedido enviado/concluído.
    const itens = await buscarPorIds<{
      id: number; pedido_id: number; laboratorio_id: number; custo_snapshot: number | string | null; pagamento_lab_id: number | null
    }>(itemIds, l => supabase
      .from('pedido_lab_item')
      .select('id, pedido_id, laboratorio_id, custo_snapshot, pagamento_lab_id')
      .in('id', l)
      .order('id'))
    if (itens.length !== itemIds.length) return erro('Algum exame selecionado não existe mais. Recarregue a página.', 409)
    if (itens.some(i => Number(i.laboratorio_id) !== laboratorioId)) {
      return erro('Há exame de outro laboratório na seleção.', 409)
    }
    if (itens.some(i => i.pagamento_lab_id !== null && i.pagamento_lab_id !== undefined)) {
      return erro('Algum exame selecionado já foi pago ao laboratório. Recarregue a página.', 409)
    }

    const pedidos = await buscarPorIds<{ id: number; status: string; enviado_em: string | null; criado_em: string | null }>(
      itens.map(i => i.pedido_id),
      l => supabase.from('pedido_lab').select('id, status, enviado_em, criado_em').in('id', l).order('id'),
    )
    const pedidoPorId = new Map(pedidos.map(p => [Number(p.id), p]))
    const naoEnviado = itens.find(i => {
      const p = pedidoPorId.get(Number(i.pedido_id))
      return !p || !(STATUS_DEVE_AO_LAB as readonly string[]).includes(p.status)
    })
    if (naoEnviado) {
      return erro(`O pedido #${naoEnviado.pedido_id} ainda não foi enviado ao laboratório: não há o que pagar.`, 409)
    }

    const grupos = agruparAPagar(itens.map(i => {
      const p = pedidoPorId.get(Number(i.pedido_id))!
      return {
        id:             Number(i.id),
        pedido_id:      Number(i.pedido_id),
        laboratorio_id: Number(i.laboratorio_id),
        custo_snapshot: num(i.custo_snapshot),   // nulo (dado antigo) conta 0
        enviado_em:     (p.enviado_em || p.criado_em) as string,
      }
    }), [lab])
    if (grupos.length !== 1) {
      return erro('Os exames selecionados são de referências diferentes (meses ou pedidos). Registre um pagamento por grupo.', 400)
    }
    const grupo = grupos[0]

    const { data: pag, error: errIns } = await supabase
      .from('lab_pagamento')
      .insert({
        laboratorio_id:  laboratorioId,
        referencia:      grupo.referencia,
        vencimento:      grupo.vencimento,
        valor_previsto:  grupo.valor_previsto,
        valor_pago:      valorPago,
        pago_em:         pagoEm,
        forma_pagamento: forma,
        observacoes,
        registrado_por:  session.userId,
      })
      .select('id')
      .single()
    if (errIns || !pag) return erro(errIns?.message ?? 'Erro ao registrar pagamento.', 500)
    const pagamentoId = Number(pag.id)

    // Liga os itens só se ainda estiverem sem pagamento (corrida com outro registro).
    const { data: ligados, error: errUpd } = await supabase
      .from('pedido_lab_item')
      .update({ pagamento_lab_id: pagamentoId })
      .in('id', itemIds)
      .is('pagamento_lab_id', null)
      .select('id')
    if (errUpd || (ligados ?? []).length !== itemIds.length) {
      await supabase.from('pedido_lab_item').update({ pagamento_lab_id: null }).eq('pagamento_lab_id', pagamentoId)
      await supabase.from('lab_pagamento').delete().eq('id', pagamentoId)
      if (errUpd) return erro(errUpd.message, 500)
      return erro('Algum exame foi pago por outro registro enquanto isso. Nada foi gravado; recarregue a página.', 409)
    }

    return NextResponse.json({
      ok: true,
      pagamento: {
        id:               pagamentoId,
        laboratorio_id:   laboratorioId,
        referencia:       grupo.referencia,
        referencia_label: rotuloReferencia(grupo.referencia),
        vencimento:       grupo.vencimento,
        valor_previsto:   grupo.valor_previsto,
        valor_pago:       valorPago,
        diferenca:        round2(valorPago - grupo.valor_previsto),
        pago_em:          pagoEm,
        qtd_exames:       itemIds.length,
      },
    }, { status: 201 })
  } catch (e) {
    return erro(e instanceof Error ? e.message : 'Erro ao registrar pagamento.', 500)
  }
}
