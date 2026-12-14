// Autenticação das rotas do financeiro das clínicas: só admin.
// O perfil é lido do banco a cada requisição (parseSystemSession).
import { NextRequest, NextResponse } from 'next/server'
import { parseSystemSession, SESSION_COOKIE_NAME, type SystemSessionData } from '@/lib/system-auth'

export type ResultadoAuth =
  | { ok: true; session: SystemSessionData }
  | { ok: false; resposta: NextResponse }

/** 401 sem cookie/sessão inválida, 403 para quem não é admin. */
export async function exigirAdmin(request: NextRequest): Promise<ResultadoAuth> {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { ok: false, resposta: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session) return { ok: false, resposta: NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 }) }
  if (session.role !== 'admin') return { ok: false, resposta: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  return { ok: true, session }
}

/** Id inteiro positivo de um parâmetro de rota (ou null). */
export function idDoParametro(v: string | undefined | null): number | null {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Texto de um campo de formulário (FormData ou JSON), aparado e limitado. */
export function texto(v: unknown, max = 500): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim().slice(0, max)
  return t || null
}

/** Erro de índice único do Postgres (duplicidade). */
export function ehDuplicidade(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === '23505' || /duplicate key|unique constraint/i.test(error.message ?? ''))
}

/** Arquivo de um campo multipart (null se vazio ou se não é arquivo). */
export function arquivoDo(form: FormData, campo: string): File | null {
  const v = form.get(campo)
  return v && typeof v === 'object' && typeof (v as File).arrayBuffer === 'function' && (v as File).size > 0
    ? v as File
    : null
}
