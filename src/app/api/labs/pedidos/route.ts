import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import {
  formaCobrancaPedido, resumoLucro, tipoCobrancaFromOrigem,
  STATUS_PAGAMENTO, STATUS_PEDIDO, type OrigemPedido,
} from '@/lib/lab-financeiro'
import { lucroPedido, montarItensPedido, PEDIDO_COLS } from '@/lib/lab-pedidos-db'

export const dynamic = 'force-dynamic'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  return { session }
}

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

type Rel<T> = T | T[] | null
const um = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r)

/** Labs para onde o pedido vai (um pedido pode ter exames de mais de um lab). */
function labsDoPedido(itens: { laboratorio_id: number; lab_laboratorios: Rel<{ nome: string }> }[]) {
  const m = new Map<number, string>()
  for (const i of itens) m.set(Number(i.laboratorio_id), um(i.lab_laboratorios)?.nome ?? `Lab #${i.laboratorio_id}`)
  return Array.from(m.entries()).map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

// Lista os pedidos (mais novo primeiro) com filtros e o resumo de lucro do filtro.
export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const sp = request.nextUrl.searchParams
  const status = sp.get('status') || ''
  const statusPag = sp.get('status_pagamento') || ''
  const de = sp.get('de') || ''
  const ate = sp.get('ate') || ''
  const q = (sp.get('q') || '').trim()
  const labFiltro = sp.get('laboratorio_id') ? Number(sp.get('laboratorio_id')) : null

  if (status && !(STATUS_PEDIDO as readonly string[]).includes(status)) {
    return NextResponse.json({ error: 'Status inválido.' }, { status: 400 })
  }
  if (statusPag && !(STATUS_PAGAMENTO as readonly string[]).includes(statusPag)) {
    return NextResponse.json({ error: 'Status de pagamento inválido.' }, { status: 400 })
  }
  if (labFiltro !== null && (!Number.isInteger(labFiltro) || labFiltro <= 0)) {
    return NextResponse.json({ error: 'Laboratório inválido.' }, { status: 400 })
  }
  if ((de && !DATA_RE.test(de)) || (ate && !DATA_RE.test(ate))) {
    return NextResponse.json({ error: 'Data inválida (use AAAA-MM-DD).' }, { status: 400 })
  }

  let query = supabase
    .from('pedido_lab')
    .select(`${PEDIDO_COLS}, tutores(nome, telefone), pets(nome), clinicas(nome), veterinarios(nome), pedido_lab_item(id, laboratorio_id, lab_laboratorios(nome))`)
    .order('criado_em', { ascending: false })
    .limit(2000)

  if (status) query = query.eq('status', status)
  if (statusPag) query = query.eq('status_pagamento', statusPag)
  // Período no fuso de Brasília (sem horário de verão desde 2019).
  if (de) query = query.gte('criado_em', `${de}T00:00:00-03:00`)
  if (ate) query = query.lte('criado_em', `${ate}T23:59:59.999-03:00`)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  type Linha = Record<string, unknown> & {
    valor_total: number; custo_total: number; status: string; status_pagamento: string
    tutores: Rel<{ nome: string | null; telefone: string | null }>
    pets: Rel<{ nome: string | null }>
    clinicas: Rel<{ nome: string | null }>
    veterinarios: Rel<{ nome: string | null }>
    pedido_lab_item: { id: number; laboratorio_id: number; lab_laboratorios: Rel<{ nome: string }> }[] | null
  }

  let pedidos = ((data ?? []) as Linha[]).map(({ pedido_lab_item, ...p }) => ({
    ...p,
    valor_total: Number(p.valor_total),
    custo_total: Number(p.custo_total),
    tutores: um(p.tutores),
    pets: um(p.pets),
    clinicas: um(p.clinicas),
    veterinarios: um(p.veterinarios),
    qtd_itens: (pedido_lab_item ?? []).length,
    labs: labsDoPedido(pedido_lab_item ?? []),
    lucro: lucroPedido(p),
  }))

  if (labFiltro !== null) pedidos = pedidos.filter(p => p.labs.some(l => l.id === labFiltro))

  if (q) {
    const alvo = normalizar(q)
    pedidos = pedidos.filter(p =>
      normalizar(`${p.tutores?.nome ?? ''} ${p.pets?.nome ?? ''}`).includes(alvo),
    )
  }

  return NextResponse.json({ pedidos, resumo: resumoLucro(pedidos) })
}

// Cria o pedido. Preço, custo, tipo e forma de cobrança são decididos aqui —
// nada de valor vem do front.
export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro
  const { session } = auth

  let body: {
    tutor_id?: unknown; pet_id?: unknown; origem?: unknown
    clinica_id?: unknown; vet_id?: unknown; itens?: unknown; observacoes?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const tutorId = Number(body.tutor_id)
  const petId = Number(body.pet_id)
  if (!Number.isInteger(tutorId) || tutorId <= 0 || !Number.isInteger(petId) || petId <= 0) {
    return NextResponse.json({ error: 'Informe o responsável legal e o pet.' }, { status: 400 })
  }
  const origem = body.origem as OrigemPedido
  if (origem !== 'admin' && origem !== 'clinica' && origem !== 'vet') {
    return NextResponse.json({ error: 'Origem inválida — use admin, clinica ou vet.' }, { status: 400 })
  }
  if (!Array.isArray(body.itens) || body.itens.length === 0) {
    return NextResponse.json({ error: 'Selecione ao menos um exame.' }, { status: 400 })
  }
  const observacoes = typeof body.observacoes === 'string' ? body.observacoes.trim() || null : null

  // Pagador (clínica ou vet) e como ele paga
  let clinicaId: number | null = null
  let vetId: number | null = null
  let pagador: { lab_cobranca?: string | null } | null = null

  if (origem === 'clinica') {
    clinicaId = Number(body.clinica_id)
    if (!Number.isInteger(clinicaId) || clinicaId <= 0) {
      return NextResponse.json({ error: 'Selecione a clínica.' }, { status: 400 })
    }
    const { data: clinica } = await supabase
      .from('clinicas').select('id, ativo, lab_cobranca').eq('id', clinicaId).maybeSingle()
    if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })
    if (clinica.ativo === false) return NextResponse.json({ error: 'Clínica inativa.' }, { status: 400 })
    pagador = clinica
  } else if (origem === 'vet') {
    // Pedido de vet: o pagador é o próprio vet, mesmo que ele seja de uma clínica.
    vetId = Number(body.vet_id)
    if (!Number.isInteger(vetId) || vetId <= 0) {
      return NextResponse.json({ error: 'Selecione o veterinário.' }, { status: 400 })
    }
    const { data: vet } = await supabase
      .from('veterinarios').select('id, lab_cobranca').eq('id', vetId).maybeSingle()
    if (!vet) return NextResponse.json({ error: 'Veterinário não encontrado.' }, { status: 404 })
    pagador = vet
  }

  const { data: pet } = await supabase
    .from('pets').select('id').eq('id', petId).eq('tutor_id', tutorId).maybeSingle()
  if (!pet) return NextResponse.json({ error: 'Pet não encontrado para esse responsável legal.' }, { status: 404 })

  const tipoCobranca = tipoCobrancaFromOrigem(origem)
  const formaCobranca = formaCobrancaPedido(origem, pagador)

  const montagem = await montarItensPedido(body.itens as number[], tipoCobranca)
  if (montagem.error !== undefined) {
    return NextResponse.json({ error: montagem.error }, { status: 400 })
  }

  const { data: pedido, error: errPedido } = await supabase
    .from('pedido_lab')
    .insert({
      tutor_id:         tutorId,
      pet_id:           petId,
      origem,
      tipo_cobranca:    tipoCobranca,
      forma_cobranca:   formaCobranca,
      clinica_id:       clinicaId,
      vet_id:           vetId,
      status:           'confirmado',
      status_pagamento: 'pendente',
      valor_total:      montagem.valorTotal,
      custo_total:      montagem.custoTotal,
      observacoes,
      criado_por:       session.userId,
    })
    .select('id')
    .single()
  if (errPedido || !pedido) {
    return NextResponse.json({ error: errPedido?.message ?? 'Erro ao criar o pedido.' }, { status: 500 })
  }

  const { error: errItens } = await supabase
    .from('pedido_lab_item')
    .insert(montagem.itens.map(i => ({ ...i, pedido_id: pedido.id })))
  if (errItens) {
    // Sem itens o pedido fica órfão — desfaz o cabeçalho.
    await supabase.from('pedido_lab').delete().eq('id', pedido.id)
    return NextResponse.json({ error: errItens.message }, { status: 500 })
  }

  return NextResponse.json({ id: pedido.id }, { status: 201 })
}
