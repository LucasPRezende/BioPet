import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { podeCancelar, transicaoValida, STATUS_PEDIDO } from '@/lib/lab-financeiro'
import { ITEM_COLS, lucroPedido, PEDIDO_COLS } from '@/lib/lab-pedidos-db'
import { planoDeTubos, type ItemDoPedido } from '@/lib/lab-tubos-db'
import { resumoTubos, type RecipienteColeta } from '@/lib/lab-tubos'
import { expirarLinkDoPedido } from '@/lib/lab-mp'
import { destinatarioCobranca, podeCobrar } from '@/lib/lab-cobranca'

export const dynamic = 'force-dynamic'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  return { session }
}

type Rel<T> = T | T[] | null
const um = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r)

// Pedido completo: itens, tutor, pet, clínica/vet, fatura (se houver) e lucro.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const pedidoId = Number((await params).id)
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data, error } = await supabase
    .from('pedido_lab')
    .select(`${PEDIDO_COLS}, tutores(nome, telefone), pets(nome, especie), clinicas(nome, telefone), veterinarios(nome, whatsapp), lab_fatura!fatura_id(id, status, vencimento), pedido_lab_item(${ITEM_COLS}, lab_laboratorios(nome))`)
    .eq('id', pedidoId)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const itens = ((data.pedido_lab_item ?? []) as ({ id: number } & Record<string, unknown>)[])
    .map(i => ({
      ...i,
      custo_snapshot: Number(i.custo_snapshot),
      preco_snapshot: Number(i.preco_snapshot),
      lab_laboratorios: um(i.lab_laboratorios as Rel<{ nome: string }>),
      lucro: lucroPedido({ valor_total: Number(i.preco_snapshot), custo_total: Number(i.custo_snapshot) }),
    }))
    .sort((a, b) => Number(a.id) - Number(b.id))

  // Plano de tubos: sugestão do sistema (não trava a tela se falhar).
  let tubos: RecipienteColeta[] = []
  let erroTubos: string | null = null
  try {
    tubos = await planoDeTubos(itens as unknown as ItemDoPedido[])
  } catch (e) {
    erroTubos = e instanceof Error ? e.message : 'Erro ao montar os tubos.'
  }

  // Cobrança pelo WhatsApp: estado do link (colunas da v60; sem elas, null).
  const { data: link, error: errLink } = await supabase
    .from('pedido_lab')
    .select('mp_init_point, mp_payment_id, cobranca_enviada_em, cobranca_telefone')
    .eq('id', pedidoId)
    .maybeSingle()
  const pode = podeCobrar(data)
  const dest = destinatarioCobranca(data, {
    tutor: um(data.tutores), clinica: um(data.clinicas), vet: um(data.veterinarios),
  })
  const cobranca = {
    disponivel:   !errLink,
    pode_cobrar:  pode.ok && dest.ok,
    motivo:       !pode.ok ? pode.motivo : !dest.ok ? dest.motivo : null,
    destinatario: dest.ok ? dest.destinatario : null,
    link:         link?.mp_init_point ?? null,
    pago_pelo_mp: !!link?.mp_payment_id,
    enviada_em:   link?.cobranca_enviada_em ?? null,
  }

  const { pedido_lab_item: _itens, lab_fatura, ...resto } = data
  void _itens
  return NextResponse.json({
    cobranca,
    tubos,
    resumo_tubos: resumoTubos(tubos),
    erro_tubos: erroTubos,
    ...resto,
    valor_total: Number(data.valor_total),
    custo_total: Number(data.custo_total),
    tutores: um(data.tutores),
    pets: um(data.pets),
    clinicas: um(data.clinicas),
    veterinarios: um(data.veterinarios),
    fatura: um(lab_fatura),
    itens,
    lucro: lucroPedido(data),
  })
}

// Avança o status (só pelas transições permitidas) e/ou edita observações.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const pedidoId = Number((await params).id)
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  let body: { status?: unknown; observacoes?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const { data: atual, error: errAtual } = await supabase
    .from('pedido_lab')
    .select('id, status, status_pagamento, fatura_id')
    .eq('id', pedidoId)
    .maybeSingle()
  if (errAtual) return NextResponse.json({ error: errAtual.message }, { status: 500 })
  if (!atual) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  let novoStatus: string | null = null

  if (body.status !== undefined && body.status !== atual.status) {
    const s = String(body.status)
    if (!(STATUS_PEDIDO as readonly string[]).includes(s)) {
      return NextResponse.json({ error: 'Status inválido.' }, { status: 400 })
    }
    if (s === 'cancelado') {
      const pode = podeCancelar(atual)
      if (!pode.ok) return NextResponse.json({ error: pode.motivo }, { status: 409 })
    } else if (!transicaoValida(atual.status, s)) {
      return NextResponse.json({ error: `Não dá para passar de "${atual.status}" para "${s}".` }, { status: 409 })
    }
    novoStatus = s
    patch.status = s
    const agora = new Date().toISOString()
    if (s === 'enviado')   patch.enviado_em   = agora
    if (s === 'concluido') patch.concluido_em = agora
    if (s === 'cancelado') patch.cancelado_em = agora
  }

  if (body.observacoes !== undefined) {
    if (body.observacoes !== null && typeof body.observacoes !== 'string') {
      return NextResponse.json({ error: 'Observações inválidas.' }, { status: 400 })
    }
    patch.observacoes = (body.observacoes as string | null)?.trim() || null
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nada para atualizar.' }, { status: 400 })
  }

  // Trava contra corrida: só grava se o pedido ainda está como foi lido.
  let upd = supabase.from('pedido_lab').update(patch).eq('id', pedidoId)
  if (novoStatus) {
    upd = upd.eq('status', atual.status)
    if (novoStatus === 'cancelado') upd = upd.eq('status_pagamento', 'pendente').is('fatura_id', null)
  }
  const { data: gravado, error } = await upd.select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!gravado || gravado.length === 0) {
    return NextResponse.json({ error: 'O pedido mudou enquanto você editava. Recarregue a página.' }, { status: 409 })
  }

  // Cancelado: o link de pagamento mandado pelo WhatsApp para de valer.
  if (novoStatus === 'cancelado') await expirarLinkDoPedido(pedidoId)

  return NextResponse.json({ ok: true, id: pedidoId, ...patch })
}
