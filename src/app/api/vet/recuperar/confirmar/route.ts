import { NextRequest, NextResponse } from 'next/server'
import { lerJsonLimitado } from '@/lib/corpo-limitado'
import { supabase } from '@/lib/supabase'
import { hashPassword, createVetSession } from '@/lib/vet-auth'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

const RECUP_TTL_MS = 2 * 60 * 60 * 1000         // 2 horas para recuperação de senha
const CONVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000  // 7 dias para convite inicial / reset admin

export async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const rl = checkRateLimit(`vet-recup-confirm:ip:${ip}`, 10, 15 * 60_000)
  if (!rl.allowed) {
    return rateLimitResponse('Muitas tentativas. Aguarde alguns minutos.', rl.retryAfterSeconds)
  }

  let body: { token?: string; password?: string }
  try {
    body = await lerJsonLimitado(request)
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const { token, password } = body ?? {}

  if (!token || !password || password.length < 6) {
    return NextResponse.json(
      { error: 'Token inválido ou senha muito curta (mínimo 6 caracteres).' },
      { status: 400 },
    )
  }

  const { data: vet } = await supabase
    .from('veterinarios')
    .select('id, convite_aceito, atualizado_em')
    .eq('token_convite', token)
    .maybeSingle()

  if (!vet) {
    return NextResponse.json({ error: 'Link inválido ou expirado.' }, { status: 404 })
  }

  const agoraMs = Date.now()
  const emitidoEmMs = vet.atualizado_em ? new Date(String(vet.atualizado_em)).getTime() : NaN

  if (vet.convite_aceito) {
    if (Number.isNaN(emitidoEmMs) || agoraMs - emitidoEmMs > RECUP_TTL_MS) {
      return NextResponse.json(
        { error: 'Link inválido ou expirado. Solicite uma nova recuperação.' },
        { status: 410 },
      )
    }
  } else if (vet.atualizado_em && (Number.isNaN(emitidoEmMs) || agoraMs - emitidoEmMs > CONVITE_TTL_MS)) {
    return NextResponse.json(
      { error: 'Link inválido ou expirado. Solicite um novo link.' },
      { status: 410 },
    )
  }

  const senha_hash = await hashPassword(password)

  const { error: updateErr } = await supabase
    .from('veterinarios')
    .update({
      senha_hash,
      convite_aceito: true,
      token_convite:  null,           // invalida o link após uso
      atualizado_em:  new Date().toISOString(),
    })
    .eq('id', vet.id)

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 })
  }

  const sessionToken = await createVetSession(vet.id)
  const response = NextResponse.json({ success: true })
  response.cookies.set('vet_session', sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7,
    path: '/',
  })
  return response
}
