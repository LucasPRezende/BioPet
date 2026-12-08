import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

// DELETE — desfaz um pagamento ao lab registrado por engano: os exames voltam
// para o "a pagar" (pagamento_lab_id = null) e o registro é apagado. Só admin.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Pagamento inválido.' }, { status: 400 })

  const { data: pag, error } = await supabase.from('lab_pagamento').select('id').eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!pag) return NextResponse.json({ error: 'Pagamento não encontrado.' }, { status: 404 })

  const { data: liberados, error: errUpd } = await supabase
    .from('pedido_lab_item')
    .update({ pagamento_lab_id: null })
    .eq('pagamento_lab_id', id)
    .select('id')
  if (errUpd) return NextResponse.json({ error: errUpd.message }, { status: 500 })

  const { error: errDel } = await supabase.from('lab_pagamento').delete().eq('id', id)
  if (errDel) return NextResponse.json({ error: errDel.message }, { status: 500 })

  return NextResponse.json({ ok: true, itens_liberados: (liberados ?? []).length })
}
