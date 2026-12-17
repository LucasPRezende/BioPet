import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

// Tirar um aviso da agenda. Qualquer admin pode tirar (inclusive o de outra).
// Não apaga: grava quem tirou e quando.
export async function DELETE(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })
  }

  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data, error } = await supabase
    .from('avisos_equipe')
    .update({ removido_em: new Date().toISOString(), removido_por: session.userId })
    .eq('id', id)
    .is('removido_em', null)
    .select('id')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data || data.length === 0) return NextResponse.json({ error: 'Aviso não encontrado.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
