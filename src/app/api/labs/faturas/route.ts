// Faturas de Labs Parceiros para clínica / vet (contas a receber). Só admin.
//
// GET  → { hoje, a_faturar, faturas, resumo }
//   a_faturar: pedidos de cobrança por fatura, não cancelados, sem fatura e
//              pendentes, agrupados por pagador (clínica tem prioridade sobre vet),
//              com vencimento sugerido pelo dia configurado no cadastro.
//   faturas:   lab_fatura com nome do pagador, qtd de pedidos e flag vencida.
//              ?status=aberta|vencida|paga|cancelada filtra.
// POST → gera a fatura de um pagador. Pedidos e total são recalculados aqui;
//        o front só escolhe o pagador, o vencimento e (opcional) quais pedidos.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import {
  agruparAFaturar, dataSP, faturaVencida, pagadorDoPedido, round2, vencimentoFatura,
} from '@/lib/lab-financeiro'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') {
    return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  }
  return { session }
}

interface PedidoRow {
  id:          number
  clinica_id:  number | null
  vet_id:      number | null
  valor_total: number
  criado_em?:  string
}

interface PagadorRow {
  id:                 number
  nome:               string | null
  lab_dia_vencimento: number | null
}

const STATUS_FILTRO = ['aberta', 'vencida', 'paga', 'cancelada'] as const

/** Data 'YYYY-MM-DD' que existe de verdade no calendário. */
function dataValida(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** Pedidos que podem entrar numa fatura (mesmo critério no GET e no POST). */
function consultaElegiveis(colunas: string) {
  return supabase
    .from('pedido_lab')
    .select(colunas)
    .eq('forma_cobranca', 'fatura')
    .neq('status', 'cancelado')
    .is('fatura_id', null)
    .eq('status_pagamento', 'pendente')
}

async function carregarPagadores(clinicaIds: number[], vetIds: number[]) {
  const [c, v] = await Promise.all([
    clinicaIds.length
      ? supabase.from('clinicas').select('id, nome, lab_dia_vencimento').in('id', clinicaIds)
      : Promise.resolve({ data: [] as PagadorRow[], error: null }),
    vetIds.length
      ? supabase.from('veterinarios').select('id, nome, lab_dia_vencimento').in('id', vetIds)
      : Promise.resolve({ data: [] as PagadorRow[], error: null }),
  ])
  return {
    clinicas: new Map(((c.data ?? []) as PagadorRow[]).map(r => [r.id, r])),
    vets:     new Map(((v.data ?? []) as PagadorRow[]).map(r => [r.id, r])),
  }
}

const unicos = (xs: (number | null)[]) =>
  Array.from(new Set(xs.filter((x): x is number => x !== null && x !== undefined)))

export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const hoje = dataSP(new Date())
  const filtro = request.nextUrl.searchParams.get('status')
  if (filtro && !(STATUS_FILTRO as readonly string[]).includes(filtro)) {
    return NextResponse.json({ error: 'Filtro de status inválido.' }, { status: 400 })
  }

  // ── A faturar ──
  const { data: pedidosData, error: errPed } = await consultaElegiveis('id, clinica_id, vet_id, valor_total, criado_em')
    .order('criado_em', { ascending: true })
  if (errPed) {
    console.error('[labs/faturas GET pedidos]', errPed)
    return NextResponse.json({ error: 'Erro ao carregar pedidos a faturar.' }, { status: 500 })
  }
  const pedidos = ((pedidosData ?? []) as unknown as PedidoRow[])
  const grupos = agruparAFaturar(pedidos)

  // ── Faturas ──
  let q = supabase
    .from('lab_fatura')
    .select('id, clinica_id, vet_id, vencimento, valor_total, status, forma_pagamento, pago_em, observacoes, criado_em')
  if (filtro === 'vencida') q = q.eq('status', 'aberta').lt('vencimento', hoje)
  else if (filtro) q = q.eq('status', filtro)
  const { data: faturasData, error: errFat } = await q
    .order('criado_em', { ascending: false })
    .limit(500)
  if (errFat) {
    console.error('[labs/faturas GET faturas]', errFat)
    return NextResponse.json({ error: 'Erro ao carregar faturas.' }, { status: 500 })
  }
  const faturas = (faturasData ?? []) as {
    id: number; clinica_id: number | null; vet_id: number | null; vencimento: string
    valor_total: number; status: string; forma_pagamento: string | null; pago_em: string | null
    observacoes: string | null; criado_em: string
  }[]

  // Resumo das abertas (independe do filtro)
  const { data: abertasData } = await supabase
    .from('lab_fatura')
    .select('id, valor_total, vencimento, status')
    .eq('status', 'aberta')
  const abertas = (abertasData ?? []) as { valor_total: number; vencimento: string; status: string }[]
  const vencidas = abertas.filter(f => faturaVencida(f, hoje))
  const resumo = {
    total_aberto:  round2(abertas.reduce((s, f) => s + Number(f.valor_total), 0)),
    qtd_aberto:    abertas.length,
    total_vencido: round2(vencidas.reduce((s, f) => s + Number(f.valor_total), 0)),
    qtd_vencido:   vencidas.length,
  }

  // Qtd de pedidos por fatura
  const qtdPorFatura = new Map<number, number>()
  if (faturas.length) {
    const { data: pf } = await supabase
      .from('pedido_lab')
      .select('id, fatura_id')
      .in('fatura_id', faturas.map(f => f.id))
    for (const p of (pf ?? []) as { fatura_id: number | null }[]) {
      if (p.fatura_id) qtdPorFatura.set(p.fatura_id, (qtdPorFatura.get(p.fatura_id) ?? 0) + 1)
    }
  }

  // Nomes e dia de vencimento dos pagadores
  const pag = await carregarPagadores(
    unicos([...grupos.map(g => g.clinica_id), ...faturas.map(f => f.clinica_id)]),
    unicos([...grupos.map(g => g.vet_id), ...faturas.map(f => f.vet_id)]),
  )
  const pagadorDe = (clinicaId: number | null, vetId: number | null) =>
    clinicaId !== null ? pag.clinicas.get(clinicaId) : vetId !== null ? pag.vets.get(vetId) : undefined

  const pedidoPorId = new Map(pedidos.map(p => [p.id, p]))
  const a_faturar = grupos.map(g => {
    const p = pagadorDe(g.clinica_id, g.vet_id)
    const dia = p?.lab_dia_vencimento ?? null
    return {
      clinica_id:          g.clinica_id,
      vet_id:              g.vet_id,
      tipo_pagador:        g.clinica_id !== null ? 'clinica' : 'vet',
      pagador_nome:        p?.nome ?? (g.clinica_id !== null ? `Clínica #${g.clinica_id}` : `Vet #${g.vet_id}`),
      valor_total:         g.valor_total,
      qtd_pedidos:         g.pedido_ids.length,
      pedido_ids:          g.pedido_ids,
      pedidos:             g.pedido_ids.map(id => {
        const pd = pedidoPorId.get(id)
        return { id, valor_total: Number(pd?.valor_total ?? 0), criado_em: pd?.criado_em ?? null }
      }),
      lab_dia_vencimento:  dia,
      vencimento_sugerido: vencimentoFatura(hoje, dia),
    }
  })

  return NextResponse.json({
    hoje,
    a_faturar,
    faturas: faturas.map(f => {
      const p = pagadorDe(f.clinica_id, f.vet_id)
      return {
        ...f,
        valor_total:  Number(f.valor_total),
        tipo_pagador: f.clinica_id !== null ? 'clinica' : 'vet',
        pagador_nome: p?.nome ?? (f.clinica_id !== null ? `Clínica #${f.clinica_id}` : `Vet #${f.vet_id}`),
        qtd_pedidos:  qtdPorFatura.get(f.id) ?? 0,
        vencida:      faturaVencida(f, hoje),
      }
    }),
    resumo,
  })
}

export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro
  const session = auth.session!

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  // ── Pagador: exatamente um ──
  const temClinica = body.clinica_id !== undefined && body.clinica_id !== null && body.clinica_id !== ''
  const temVet     = body.vet_id !== undefined && body.vet_id !== null && body.vet_id !== ''
  if (temClinica === temVet) {
    return NextResponse.json({ error: 'Informe a clínica OU o veterinário da fatura.' }, { status: 400 })
  }
  const pagadorId = Number(temClinica ? body.clinica_id : body.vet_id)
  if (!Number.isInteger(pagadorId) || pagadorId <= 0) {
    return NextResponse.json({ error: 'Pagador inválido.' }, { status: 400 })
  }
  const clinicaId = temClinica ? pagadorId : null
  const vetId     = temVet ? pagadorId : null

  // ── Vencimento ──
  const hoje = dataSP(new Date())
  if (!dataValida(body.vencimento)) {
    return NextResponse.json({ error: 'Vencimento inválido (use AAAA-MM-DD).' }, { status: 400 })
  }
  const vencimento = body.vencimento
  if (vencimento < hoje) {
    return NextResponse.json({ error: 'Vencimento não pode ser no passado.' }, { status: 400 })
  }

  // ── Pedidos escolhidos (opcional) ──
  let escolhidos: number[] | null = null
  if (body.pedido_ids !== undefined && body.pedido_ids !== null) {
    if (!Array.isArray(body.pedido_ids) || body.pedido_ids.length === 0) {
      return NextResponse.json({ error: 'Lista de pedidos inválida.' }, { status: 400 })
    }
    const ids = body.pedido_ids.map(Number)
    if (ids.some(n => !Number.isInteger(n) || n <= 0)) {
      return NextResponse.json({ error: 'Lista de pedidos inválida.' }, { status: 400 })
    }
    escolhidos = Array.from(new Set(ids))
  }

  const observacoes = typeof body.observacoes === 'string' && body.observacoes.trim()
    ? body.observacoes.trim().slice(0, 1000)
    : null

  // ── Pagador existe? ──
  const { data: pagador } = await supabase
    .from(clinicaId !== null ? 'clinicas' : 'veterinarios')
    .select('id, nome')
    .eq('id', pagadorId)
    .maybeSingle()
  if (!pagador) {
    return NextResponse.json({ error: clinicaId !== null ? 'Clínica não encontrada.' : 'Veterinário não encontrado.' }, { status: 404 })
  }

  // ── Pedidos elegíveis do pagador, recalculados aqui ──
  let qEleg = consultaElegiveis('id, clinica_id, vet_id, valor_total')
  qEleg = clinicaId !== null
    ? qEleg.eq('clinica_id', clinicaId)
    : qEleg.eq('vet_id', vetId).is('clinica_id', null)
  const { data: elegData, error: errEleg } = await qEleg
  if (errEleg) {
    console.error('[labs/faturas POST elegiveis]', errEleg)
    return NextResponse.json({ error: 'Erro ao carregar pedidos.' }, { status: 500 })
  }
  // Confere o pagador também em memória (clínica tem prioridade sobre vet)
  const elegiveis = ((elegData ?? []) as unknown as PedidoRow[]).filter(p => {
    const pg = pagadorDoPedido(p)
    return !!pg && pg.clinica_id === clinicaId && pg.vet_id === vetId
  })

  let selecionados = elegiveis
  if (escolhidos) {
    const porId = new Map(elegiveis.map(p => [p.id, p]))
    const fora = escolhidos.filter(id => !porId.has(id))
    if (fora.length) {
      return NextResponse.json({
        error: `Pedido(s) ${fora.map(n => `#${n}`).join(', ')} não pode(m) entrar nesta fatura (já faturado, pago, cancelado, de outro pagador ou cobrado na hora).`,
        pedidos_invalidos: fora,
      }, { status: 409 })
    }
    selecionados = escolhidos.map(id => porId.get(id)!)
  }

  if (selecionados.length === 0) {
    return NextResponse.json({ error: 'Nenhum pedido a faturar para este pagador.' }, { status: 400 })
  }

  const ids = selecionados.map(p => p.id)
  const valorTotal = round2(selecionados.reduce((s, p) => s + Number(p.valor_total), 0))

  // ── Cria a fatura ──
  const { data: fatura, error: errIns } = await supabase
    .from('lab_fatura')
    .insert({
      clinica_id:  clinicaId,
      vet_id:      vetId,
      vencimento,
      valor_total: valorTotal,
      status:      'aberta',
      observacoes,
      criado_por:  session.userId,
    })
    .select('id, clinica_id, vet_id, vencimento, valor_total, status, observacoes, criado_em')
    .single()
  if (errIns || !fatura) {
    console.error('[labs/faturas POST insert]', errIns)
    return NextResponse.json({ error: 'Erro ao criar a fatura.' }, { status: 500 })
  }
  const faturaId = (fatura as { id: number }).id

  // ── Prende os pedidos à fatura (só os que continuam livres) ──
  const { data: presos, error: errUpd } = await supabase
    .from('pedido_lab')
    .update({ fatura_id: faturaId, status_pagamento: 'faturado' })
    .in('id', ids)
    .is('fatura_id', null)
    .eq('status_pagamento', 'pendente')
    .eq('forma_cobranca', 'fatura')
    .neq('status', 'cancelado')
    .select('id')

  const qtdPresos = (presos ?? []).length
  if (errUpd || qtdPresos !== ids.length) {
    // Outro usuário pegou algum pedido no meio: desfaz tudo
    await supabase.from('pedido_lab')
      .update({ fatura_id: null, status_pagamento: 'pendente' })
      .eq('fatura_id', faturaId)
    await supabase.from('lab_fatura').delete().eq('id', faturaId)
    if (errUpd) {
      console.error('[labs/faturas POST update pedidos]', errUpd)
      return NextResponse.json({ error: 'Erro ao vincular os pedidos à fatura.' }, { status: 500 })
    }
    return NextResponse.json({
      error: 'Algum pedido mudou enquanto a fatura era gerada (outra fatura, pagamento ou cancelamento). Recarregue e tente de novo.',
    }, { status: 409 })
  }

  return NextResponse.json({ ok: true, fatura: { ...fatura, qtd_pedidos: ids.length } }, { status: 201 })
}
