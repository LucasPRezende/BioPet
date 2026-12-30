import { NextRequest, NextResponse } from 'next/server'
import { lerJsonLimitado } from '@/lib/corpo-limitado'
import { supabase } from '@/lib/supabase'
import { verifyPassword, createVetSession } from '@/lib/vet-auth'
import { clearCookieResponse } from '@/lib/session-helpers'
import { normalizeTelefone } from '@/lib/telefone'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

const VET_LOGIN_WINDOW_MS = 15 * 60_000
const VET_LOGIN_MAX = 10

export async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const rlIp = checkRateLimit(`vet-auth:ip:${ip}`, VET_LOGIN_MAX, VET_LOGIN_WINDOW_MS)
  if (!rlIp.allowed) {
    return rateLimitResponse('Muitas tentativas de login. Aguarde alguns minutos e tente novamente.', rlIp.retryAfterSeconds)
  }

  let body: { whatsapp?: string; password?: string }
  try {
    body = await lerJsonLimitado(request)
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const { whatsapp, password } = body ?? {}

  if (!whatsapp || !password) {
    return NextResponse.json({ error: 'Telefone e senha são obrigatórios.' }, { status: 400 })
  }

  const digits  = String(whatsapp).replace(/\D/g, '')
  const telNorm = normalizeTelefone(digits)

  const rlAcct = checkRateLimit(`vet-auth:account:${ip}:${telNorm || digits}`, VET_LOGIN_MAX, VET_LOGIN_WINDOW_MS)
  if (!rlAcct.allowed) {
    return rateLimitResponse('Muitas tentativas de login. Aguarde alguns minutos e tente novamente.', rlAcct.retryAfterSeconds)
  }

  const { data: vet, error } = await supabase
    .from('veterinarios')
    .select('id, senha_hash, convite_aceito')
    .or(`whatsapp.eq.${telNorm},whatsapp.eq.${digits}`)
    .maybeSingle()

  if (error || !vet || !vet.senha_hash) {
    return NextResponse.json({ error: 'Telefone ou senha inválidos.' }, { status: 401 })
  }

  const ok = await verifyPassword(password, vet.senha_hash)
  if (!ok) {
    return NextResponse.json({ error: 'Telefone ou senha inválidos.' }, { status: 401 })
  }

  const token = await createVetSession(vet.id)
  const response = NextResponse.json({ success: true })
  response.cookies.set('vet_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7,
    path: '/',
  })
  return response
}

export async function DELETE() {
  return clearCookieResponse('vet_session')
}
