import { NextRequest, NextResponse } from 'next/server'
import { lerJsonLimitado } from '@/lib/corpo-limitado'
import { v4 as uuidv4 } from 'uuid'
import { supabase } from '@/lib/supabase'
import { sendVetInvite } from '@/lib/evolution'
import { normalizeTelefone } from '@/lib/telefone'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

const RECUP_WINDOW_MS = 15 * 60_000

export async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const rlIp = checkRateLimit(`vet-recup:ip:${ip}`, 5, RECUP_WINDOW_MS)
  if (!rlIp.allowed) {
    return rateLimitResponse('Muitas solicitações de recuperação. Aguarde alguns minutos.', rlIp.retryAfterSeconds)
  }

  let body: { whatsapp?: string }
  try {
    body = await lerJsonLimitado(request)
  } catch {
    return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  }

  const { whatsapp } = body ?? {}

  if (!whatsapp) {
    return NextResponse.json({ error: 'WhatsApp é obrigatório.' }, { status: 400 })
  }

  const digits = String(whatsapp).replace(/\D/g, '')
  const number = normalizeTelefone(digits)

  const rlTel = checkRateLimit(`vet-recup:tel:${number || digits}`, 2, RECUP_WINDOW_MS)
  if (!rlTel.allowed) {
    return rateLimitResponse('Muitas solicitações para este número. Aguarde alguns minutos.', rlTel.retryAfterSeconds)
  }

  const { data: vet } = await supabase
    .from('veterinarios')
    .select('id, nome, whatsapp')
    .or(`whatsapp.eq.${digits},whatsapp.eq.${number}`)
    .single()

  // Resposta genérica mesmo se não encontrar (segurança)
  if (!vet) {
    return NextResponse.json({ success: true })
  }

  if (!vet.whatsapp) {
    return NextResponse.json(
      { error: 'Este veterinário não possui WhatsApp cadastrado. Entre em contato com a clínica.' },
      { status: 400 },
    )
  }

  const novoToken = uuidv4()

  await supabase
    .from('veterinarios')
    .update({ token_convite: novoToken, atualizado_em: new Date().toISOString() })
    .eq('id', vet.id)

  await sendVetInvite(vet.whatsapp, vet.nome, novoToken, 'recuperacao')

  return NextResponse.json({ success: true })
}
