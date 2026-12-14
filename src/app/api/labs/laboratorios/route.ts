// Laboratórios dos Labs Parceiros sem frete (Labocani, Hormonalle) com a
// configuração financeira: margens de venda e regra de pagamento ao lab. Só admin.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const { data, error } = await supabase
    .from('lab_laboratorios')
    .select('id, nome, ativo, pagamento_modo, pagamento_dia_vencimento, pagamento_prazo_dias, margem_cliente_pct, margem_parceiro_pct, contato, observacoes')
    .order('nome')
  if (error) {
    console.error('[labs/laboratorios GET]', error)
    return NextResponse.json({ error: 'Erro ao carregar laboratórios.' }, { status: 500 })
  }

  const laboratorios = (data ?? []).map(l => ({
    ...l,
    margem_cliente_pct:  Number(l.margem_cliente_pct),
    margem_parceiro_pct: Number(l.margem_parceiro_pct),
  }))
  return NextResponse.json({ laboratorios })
}
