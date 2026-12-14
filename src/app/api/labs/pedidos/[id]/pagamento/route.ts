import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { FORMAS_PAGAMENTO, podeMarcarPago } from '@/lib/lab-financeiro'
import { podeDesfazerPagamento } from '@/lib/lab-pedidos-db'
import { expirarLinkDoPedido, linkMpDoPedido } from '@/lib/lab-mp'

export const dynamic = 'force-dynamic'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  return { session }
}

async function idDoPedido(params: Promise<{ id: string }>): Promise<number | null> {
  const id = Number((await params).id)
  return Number.isInteger(id) && id > 0 ? id : null
}

// Marca pago na hora (tutor, ou clínica/vet que paga cada pedido).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro
  const { session } = auth

  const pedidoId = await idDoPedido(params)
  if (!pedidoId) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const body = await request.json().catch(() => null) as { forma_pagamento?: unknown } | null
  const forma = String(body?.forma_pagamento ?? '')
  if (!(FORMAS_PAGAMENTO as readonly string[]).includes(forma)) {
    return NextResponse.json({ error: 'Forma de pagamento inválida.' }, { status: 400 })
  }

  const { data: pedido, error: errLer } = await supabase
    .from('pedido_lab')
    .select('id, status, forma_cobranca, status_pagamento')
    .eq('id', pedidoId)
    .maybeSingle()
  if (errLer) return NextResponse.json({ error: errLer.message }, { status: 500 })
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const pode = podeMarcarPago(pedido)
  if (!pode.ok) return NextResponse.json({ error: pode.motivo }, { status: 409 })
  if (pedido.status_pagamento !== 'pendente') {
    return NextResponse.json({ error: 'Pedido não está pendente de pagamento.' }, { status: 409 })
  }

  // Condicionado a 'pendente' + na hora + não cancelado: dois cliques não pagam duas vezes.
  const { data: gravado, error } = await supabase
    .from('pedido_lab')
    .update({
      status_pagamento: 'pago',
      forma_pagamento:  forma,
      pago_em:          new Date().toISOString(),
      recebido_por:     session.userId,
    })
    .eq('id', pedidoId)
    .eq('status_pagamento', 'pendente')
    .eq('forma_cobranca', 'na_hora')
    .neq('status', 'cancelado')
    .select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!gravado || gravado.length === 0) {
    return NextResponse.json({ error: 'O pagamento deste pedido já foi alterado. Recarregue a página.' }, { status: 409 })
  }

  // Pagou na mão: o link do Mercado Pago (se foi mandado) para de valer.
  await expirarLinkDoPedido(pedidoId)

  return NextResponse.json({ ok: true })
}

// Desfaz o pagamento na hora (erro de lançamento, estorno ao cliente).
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const pedidoId = await idDoPedido(params)
  if (!pedidoId) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data: pedido, error: errLer } = await supabase
    .from('pedido_lab')
    .select('id, forma_cobranca, status_pagamento, fatura_id')
    .eq('id', pedidoId)
    .maybeSingle()
  if (errLer) return NextResponse.json({ error: errLer.message }, { status: 500 })
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const link = await linkMpDoPedido(pedidoId)
  const pode = podeDesfazerPagamento({ ...pedido, mp_payment_id: link?.mp_payment_id ?? null })
  if (!pode.ok) return NextResponse.json({ error: pode.motivo }, { status: 409 })

  const { data: gravado, error } = await supabase
    .from('pedido_lab')
    .update({ status_pagamento: 'pendente', forma_pagamento: null, pago_em: null, recebido_por: null })
    .eq('id', pedidoId)
    .eq('status_pagamento', 'pago')
    .eq('forma_cobranca', 'na_hora')
    .is('fatura_id', null)
    .select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!gravado || gravado.length === 0) {
    return NextResponse.json({ error: 'O pagamento deste pedido já foi alterado. Recarregue a página.' }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}
