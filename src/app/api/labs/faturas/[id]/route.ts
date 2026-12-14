// Uma fatura de Labs Parceiros (clínica / vet). Só admin.
//
// GET   → fatura + pagador (contato) + pedidos (tutor, pet, exames, valor)
// PATCH → { acao: 'pagar', forma_pagamento, pago_em? }   aberta → paga (pedidos pagos)
//         { acao: 'cancelar' }                           aberta → cancelada (pedidos voltam a faturar)
//         { acao: 'vencimento', vencimento }             só aberta
//         { acao: 'estornar' }                           paga → aberta (pedidos voltam a faturado)
//
// Pagar, cancelar e estornar são feitos pelas funções do banco (migration v59),
// cada uma numa transação só: trava a fatura, confere o status e atualiza
// fatura + pedidos juntos. Os pedidos da fatura vêm do histórico
// (lab_fatura_pedido), então fatura cancelada continua mostrando o que tinha.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { dataSP, erroFuncaoFatura, faturaVencida, FORMAS_PAGAMENTO, round2 } from '@/lib/lab-financeiro'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') {
    return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  }
  return { session }
}

function dataValida(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** Meio-dia de Brasília do dia informado: guarda a data sem escorregar de dia no fuso. */
const instanteSP = (data: string) => `${data}T12:00:00-03:00`

interface FaturaRow {
  id:              number
  clinica_id:      number | null
  vet_id:          number | null
  vencimento:      string
  valor_total:     number
  status:          string
  forma_pagamento: string | null
  pago_em:         string | null
  observacoes:     string | null
  criado_em:       string
  cancelada_em:    string | null
}

async function carregarFatura(id: number) {
  return supabase
    .from('lab_fatura')
    .select('id, clinica_id, vet_id, vencimento, valor_total, status, forma_pagamento, pago_em, observacoes, criado_em, cancelada_em')
    .eq('id', id)
    .maybeSingle()
}

function idDaRota(raw: string): number | null {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const id = idDaRota((await params).id)
  if (!id) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data: faturaData, error } = await carregarFatura(id)
  if (error) {
    console.error('[labs/faturas/[id] GET]', error)
    return NextResponse.json({ error: 'Erro ao carregar a fatura.' }, { status: 500 })
  }
  if (!faturaData) return NextResponse.json({ error: 'Fatura não encontrada.' }, { status: 404 })
  const fatura = faturaData as FaturaRow

  // ── Pagador ──
  let pagador: Record<string, unknown> | null = null
  if (fatura.clinica_id !== null) {
    const { data } = await supabase
      .from('clinicas')
      .select('id, nome, email, telefone, endereco')
      .eq('id', fatura.clinica_id)
      .maybeSingle()
    pagador = data ? { tipo: 'clinica', ...data } : { tipo: 'clinica', id: fatura.clinica_id, nome: `Clínica #${fatura.clinica_id}` }
  } else if (fatura.vet_id !== null) {
    const { data } = await supabase
      .from('veterinarios')
      .select('id, nome, email, whatsapp')
      .eq('id', fatura.vet_id)
      .maybeSingle()
    const v = data as { id: number; nome: string; email: string | null; whatsapp: string | null } | null
    pagador = v
      ? { tipo: 'vet', id: v.id, nome: v.nome, email: v.email, telefone: v.whatsapp }
      : { tipo: 'vet', id: fatura.vet_id, nome: `Vet #${fatura.vet_id}` }
  }

  // ── Pedidos (pelo histórico: vale também para fatura cancelada) ──
  const { data: histData } = await supabase
    .from('lab_fatura_pedido')
    .select('pedido_id, valor')
    .eq('fatura_id', id)
  const valorNaFatura = new Map(((histData ?? []) as { pedido_id: number; valor: number }[])
    .map(h => [h.pedido_id, Number(h.valor)]))
  const idsHistorico = Array.from(valorNaFatura.keys())

  const { data: pedData } = idsHistorico.length
    ? await supabase
        .from('pedido_lab')
        .select('id, criado_em, tutor_id, pet_id, valor_total, status, status_pagamento, observacoes')
        .in('id', idsHistorico)
        .order('criado_em', { ascending: true })
    : { data: [] }
  const pedidosRaw = (pedData ?? []) as {
    id: number; criado_em: string; tutor_id: number; pet_id: number; valor_total: number
    status: string; status_pagamento: string; observacoes: string | null
  }[]

  const pedidoIds = pedidosRaw.map(p => p.id)
  const tutorIds  = Array.from(new Set(pedidosRaw.map(p => p.tutor_id)))
  const petIds    = Array.from(new Set(pedidosRaw.map(p => p.pet_id)))

  const [tutRes, petRes, itensRes] = await Promise.all([
    tutorIds.length
      ? supabase.from('tutores').select('id, nome, telefone').in('id', tutorIds)
      : Promise.resolve({ data: [], error: null }),
    petIds.length
      ? supabase.from('pets').select('id, nome, especie').in('id', petIds)
      : Promise.resolve({ data: [], error: null }),
    pedidoIds.length
      ? supabase.from('pedido_lab_item').select('id, pedido_id, codigo, nome, preco_snapshot').in('pedido_id', pedidoIds).order('id')
      : Promise.resolve({ data: [], error: null }),
  ])
  const tutores = new Map(((tutRes.data ?? []) as { id: number; nome: string | null; telefone: string | null }[]).map(t => [t.id, t]))
  const pets    = new Map(((petRes.data ?? []) as { id: number; nome: string; especie: string | null }[]).map(p => [p.id, p]))
  const itensPorPedido = new Map<number, { id: number; codigo: string | null; nome: string; preco: number }[]>()
  for (const it of (itensRes.data ?? []) as { id: number; pedido_id: number; codigo: string | null; nome: string; preco_snapshot: number }[]) {
    const lista = itensPorPedido.get(it.pedido_id) ?? []
    lista.push({ id: it.id, codigo: it.codigo, nome: it.nome, preco: Number(it.preco_snapshot) })
    itensPorPedido.set(it.pedido_id, lista)
  }

  const pedidos = pedidosRaw.map(p => ({
    id:               p.id,
    data:             p.criado_em,
    tutor:            tutores.get(p.tutor_id)?.nome ?? null,
    pet:              pets.get(p.pet_id)?.nome ?? null,
    especie:          pets.get(p.pet_id)?.especie ?? null,
    valor_total:      valorNaFatura.get(p.id) ?? Number(p.valor_total),
    status:           p.status,
    status_pagamento: p.status_pagamento,
    itens:            itensPorPedido.get(p.id) ?? [],
  }))

  const hoje = dataSP(new Date())
  return NextResponse.json({
    hoje,
    fatura: {
      ...fatura,
      valor_total: Number(fatura.valor_total),
      vencida:     faturaVencida(fatura, hoje),
    },
    pagador,
    pedidos,
    soma_pedidos: round2(pedidos.reduce((s, p) => s + p.valor_total, 0)),
  })
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro
  const session = auth.session!

  const id = idDaRota((await params).id)
  if (!id) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  const acao = body.acao
  if (acao !== 'pagar' && acao !== 'cancelar' && acao !== 'vencimento' && acao !== 'estornar') {
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 })
  }

  const hoje = dataSP(new Date())

  // Validação do corpo antes de tocar no banco
  let forma: string | null = null
  let pagoEm: string | null = null
  let novoVencimento: string | null = null
  if (acao === 'pagar') {
    if (typeof body.forma_pagamento !== 'string' || !(FORMAS_PAGAMENTO as readonly string[]).includes(body.forma_pagamento)) {
      return NextResponse.json({ error: 'Forma de pagamento inválida.' }, { status: 400 })
    }
    forma = body.forma_pagamento
    const data = body.pago_em === undefined || body.pago_em === null || body.pago_em === '' ? hoje : body.pago_em
    if (!dataValida(data)) return NextResponse.json({ error: 'Data de pagamento inválida.' }, { status: 400 })
    if (data > hoje) return NextResponse.json({ error: 'Data de pagamento não pode ser no futuro.' }, { status: 400 })
    pagoEm = instanteSP(data)
  }
  if (acao === 'vencimento') {
    if (!dataValida(body.vencimento)) {
      return NextResponse.json({ error: 'Vencimento inválido (use AAAA-MM-DD).' }, { status: 400 })
    }
    if (body.vencimento < hoje) {
      return NextResponse.json({ error: 'Vencimento não pode ser no passado.' }, { status: 400 })
    }
    novoVencimento = body.vencimento
  }

  const { data: faturaData, error: errFat } = await carregarFatura(id)
  if (errFat) {
    console.error('[labs/faturas/[id] PATCH]', errFat)
    return NextResponse.json({ error: 'Erro ao carregar a fatura.' }, { status: 500 })
  }
  if (!faturaData) return NextResponse.json({ error: 'Fatura não encontrada.' }, { status: 404 })
  const fatura = faturaData as FaturaRow

  const statusExigido = acao === 'estornar' ? 'paga' : 'aberta'
  if (fatura.status !== statusExigido) {
    const msg = acao === 'estornar'
      ? 'Só fatura paga pode ter o pagamento estornado.'
      : `Fatura ${fatura.status}: só fatura aberta pode ser ${acao === 'pagar' ? 'paga' : acao === 'cancelar' ? 'cancelada' : 'alterada'}.`
    return NextResponse.json({ error: msg }, { status: 409 })
  }

  // ── Vencimento: um campo só, update condicionado ao status ──
  if (acao === 'vencimento') {
    const { data: atualizada, error: errUpd } = await supabase
      .from('lab_fatura')
      .update({ vencimento: novoVencimento })
      .eq('id', id)
      .eq('status', 'aberta')
      .select('id')
    if (errUpd) {
      console.error('[labs/faturas/[id] PATCH vencimento]', errUpd)
      return NextResponse.json({ error: 'Erro ao atualizar a fatura.' }, { status: 500 })
    }
    if (!atualizada || atualizada.length === 0) {
      return NextResponse.json({ error: 'A fatura mudou de status no meio da operação. Recarregue a página.' }, { status: 409 })
    }
    return NextResponse.json({ ok: true })
  }

  // ── Pagar / cancelar / estornar: função do banco, transação única ──
  const { error: errRpc } =
    acao === 'pagar'
      ? await supabase.rpc('lab_pagar_fatura', {
          p_fatura_id: id, p_forma: forma, p_pago_em: pagoEm, p_recebido_por: session.userId,
        })
      : acao === 'cancelar'
        ? await supabase.rpc('lab_cancelar_fatura', { p_fatura_id: id, p_cancelada_por: session.userId })
        : await supabase.rpc('lab_estornar_fatura', { p_fatura_id: id })
  if (errRpc) {
    const t = erroFuncaoFatura(errRpc.message)
    if (t.status === 500) console.error(`[labs/faturas/[id] PATCH ${acao}]`, errRpc)
    return NextResponse.json({ error: t.error }, { status: t.status })
  }

  return NextResponse.json({ ok: true })
}
