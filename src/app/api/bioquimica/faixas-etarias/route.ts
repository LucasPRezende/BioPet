import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })

  const { data, error } = await supabase
    .from('faixas_etarias')
    .select('especie, filhote_ate_meses, adulto_ate_meses')
    .order('especie')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data ?? [])
}

export async function PUT(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })
  if (session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const rows = await request.json().catch(() => null)
  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: 'Lista de faixas etárias inválida.' }, { status: 400 })
  }

  const { error } = await supabase
    .from('faixas_etarias')
    .upsert(rows, { onConflict: 'especie' })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
