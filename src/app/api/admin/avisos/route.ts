import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { hojeBrasilia } from '@/lib/orcamento'
import { avisosParaMostrar, validarNovoAviso, type AvisoEquipe } from '@/lib/avisos-equipe'

// Avisos da equipe (post-its da Agenda). Só admin vê e cria.

async function sessaoAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') {
    return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  }
  return { session }
}

export async function GET(request: NextRequest) {
  const { erro } = await sessaoAdmin(request)
  if (erro) return erro

  const hoje = hojeBrasilia()
  const { data, error } = await supabase
    .from('avisos_equipe')
    .select('id, texto, data_aviso, criado_por, criado_em, removido_em')
    .is('removido_em', null)
    .or(`data_aviso.is.null,data_aviso.gte.${hoje}`)
    .order('criado_em', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const avisos = avisosParaMostrar((data ?? []) as AvisoEquipe[], hoje)

  // Nome de quem escreveu
  const ids = Array.from(new Set(avisos.map(a => a.criado_por)))
  const nomes = new Map<number, string>()
  if (ids.length > 0) {
    const { data: users } = await supabase.from('system_users').select('id, nome').in('id', ids)
    for (const u of (users ?? []) as { id: number; nome: string }[]) nomes.set(u.id, u.nome)
  }

  return NextResponse.json(avisos.map(a => ({ ...a, autor_nome: nomes.get(a.criado_por) ?? null })))
}

export async function POST(request: NextRequest) {
  const { session, erro } = await sessaoAdmin(request)
  if (erro) return erro

  const body = await request.json().catch(() => null)
  const v = validarNovoAviso(body, hojeBrasilia())
  if (!v.ok) return NextResponse.json({ error: v.erro }, { status: 400 })

  const { data, error } = await supabase
    .from('avisos_equipe')
    .insert({ texto: v.texto, data_aviso: v.data_aviso, criado_por: session.userId })
    .select('id, texto, data_aviso, criado_por, criado_em')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}
