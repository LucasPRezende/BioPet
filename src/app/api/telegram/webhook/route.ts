import { NextRequest, NextResponse } from 'next/server'
import { createHash, timingSafeEqual } from 'node:crypto'
import { enviarTelegram, enviarFotoTelegram } from '@/lib/telegram'
import {
  estadoDaInstancia,
  gerarQr,
  gerarCodigoPareamento,
  numeroDaInstancia,
  reiniciarContainerEvolution,
  desconectarInstancia,
} from '@/lib/evolution-admin'
import { lerEstadoVigia, silencioEmMin } from '@/lib/agente/vigia'
import { tratarUpdate, type TelegramUpdate } from '@/lib/agente/telegram-comandos'

/**
 * Webhook do bot de alertas do Telegram (comandos do Lucas: /qr, /codigo,
 * /reiniciar, /status — ver `@/lib/agente/telegram-comandos`).
 *
 * Autenticação em duas camadas:
 *  1. o Telegram manda o segredo registrado no `setWebhook` no header
 *     `X-Telegram-Bot-Api-Secret-Token` (TELEGRAM_WEBHOOK_SECRET); sem ele,
 *     ou se a variável não existir, a rota recusa (falha fechada);
 *  2. só o chat privado do TELEGRAM_CHAT_ID é atendido (checado no tratador).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function segredoConfere(recebido: string | null): boolean {
  const esperado = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!esperado || esperado.length < 16 || !recebido) return false
  const a = createHash('sha256').update(recebido).digest()
  const b = createHash('sha256').update(esperado).digest()
  return timingSafeEqual(a, b)
}

export async function POST(request: NextRequest) {
  if (!segredoConfere(request.headers.get('x-telegram-bot-api-secret-token'))) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  }

  let update: TelegramUpdate
  try {
    update = (await request.json()) as TelegramUpdate
  } catch {
    return NextResponse.json({ ok: true })
  }

  try {
    await tratarUpdate(update, {
      chatIdPermitido: process.env.TELEGRAM_CHAT_ID,
      agora: () => new Date(),
      estadoInstancia: estadoDaInstancia,
      minutosSemWebhook: () => {
        const estado = lerEstadoVigia()
        return silencioEmMin(new Date(), estado)
      },
      gerarQr,
      gerarCodigo: gerarCodigoPareamento,
      numeroDaInstancia,
      reiniciar: reiniciarContainerEvolution,
      desconectar: desconectarInstancia,
      responder: enviarTelegram,
      enviarFoto: enviarFotoTelegram,
    })
  } catch (err) {
    console.error('[telegram-webhook] erro ao tratar comando:', err instanceof Error ? err.message : err)
  }

  // Sempre 200 depois de autenticado: o Telegram reenvia o update se receber erro.
  return NextResponse.json({ ok: true })
}
