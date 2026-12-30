import { NextRequest, NextResponse } from 'next/server'
import { lerJsonLimitado } from '@/lib/corpo-limitado'
import { supabase } from '@/lib/supabase'
import {
  verifyPassword,
  createClinicaSession,
  CLINICA_COOKIE_NAME,
  CLINICA_COOKIE_OPTIONS,
} from '@/lib/clinica-auth'
import { clearCookieResponse } from '@/lib/session-helpers'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

const CLINICA_LOGIN_WINDOW_MS = 15 * 60_000
const CLINICA_LOGIN_MAX = 10

export async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const rlIp = checkRateLimit(`clinica-auth:ip:${ip}`, CLINICA_LOGIN_MAX, CLINICA_LOGIN_WINDOW_MS)
  if (!rlIp.allowed) {
    return rateLimitResponse('Muitas tentativas de login. Aguarde alguns minutos e tente novamente.', rlIp.retryAfterSeconds)
  }

  let body: { email?: string; password?: string }
  try {
    body = await lerJsonLimitado(request)
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const emailNorm = body?.email?.toLowerCase().trim()
  const password = body?.password

  if (!emailNorm || !password) {
    return NextResponse.json({ error: 'E-mail e senha são obrigatórios.' }, { status: 400 })
  }

  const rlAcct = checkRateLimit(`clinica-auth:account:${ip}:${emailNorm}`, CLINICA_LOGIN_MAX, CLINICA_LOGIN_WINDOW_MS)
  if (!rlAcct.allowed) {
    return rateLimitResponse('Muitas tentativas de login. Aguarde alguns minutos e tente novamente.', rlAcct.retryAfterSeconds)
  }

  const { data: clinica, error } = await supabase
    .from('clinicas')
    .select('id, senha_hash, convite_aceito, ativo')
    .eq('email', emailNorm)
    .single()

  if (error || !clinica || !clinica.senha_hash) {
    return NextResponse.json({ error: 'E-mail ou senha inválidos.' }, { status: 401 })
  }

  if (!clinica.ativo) {
    return NextResponse.json({ error: 'Clínica inativa. Entre em contato com a BioPet.' }, { status: 403 })
  }

  const ok = await verifyPassword(password, clinica.senha_hash)
  if (!ok) {
    return NextResponse.json({ error: 'E-mail ou senha inválidos.' }, { status: 401 })
  }

  // primeira_senha = true quando o convite ainda não foi aceito (senha temporária)
  const primeiraSenha = !clinica.convite_aceito

  const token = await createClinicaSession(clinica.id, primeiraSenha)
  const response = NextResponse.json({ success: true, primeiraSenha })
  response.cookies.set(CLINICA_COOKIE_NAME, token, CLINICA_COOKIE_OPTIONS)
  return response
}

export async function DELETE() {
  return clearCookieResponse(CLINICA_COOKIE_NAME)
}
