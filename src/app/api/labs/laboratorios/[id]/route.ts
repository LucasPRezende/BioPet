// Configuração de um laboratório parceiro: margens de venda (cliente/parceiro),
// regra de pagamento ao lab (mensal com dia de vencimento OU por pedido com prazo),
// contato, observações e ativo. Só admin.
//
// Mudar a margem muda o preço dos PRÓXIMOS pedidos (o pedido grava snapshot do
// preço e do custo quando nasce). Mudar a regra de pagamento vale para o que
// ainda não foi pago ao lab.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { validarPatchLaboratorio } from '@/lib/labs-catalogo'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  const v = validarPatchLaboratorio(body)
  if ('erro' in v) return NextResponse.json({ error: v.erro }, { status: 400 })

  const { data, error } = await supabase
    .from('lab_laboratorios')
    .update(v.valores)
    .eq('id', id)
    .select('id, nome, ativo, pagamento_modo, pagamento_dia_vencimento, pagamento_prazo_dias, margem_cliente_pct, margem_parceiro_pct, contato, observacoes')

  if (error) {
    console.error('[labs/laboratorios PATCH]', error)
    return NextResponse.json({ error: 'Erro ao salvar o laboratório.' }, { status: 500 })
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: 'Laboratório não encontrado.' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, laboratorio: data[0] })
}
