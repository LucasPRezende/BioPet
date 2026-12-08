/**
 * Aviso por Telegram para o Lucas (usado pelo vigia do agente).
 *
 * Canal independente do WhatsApp de propósito: o vigia existe para avisar
 * quando o WhatsApp para de funcionar. Configuração (na VPS, .env.local):
 *   TELEGRAM_BOT_TOKEN  — token do bot criado no @BotFather
 *   TELEGRAM_CHAT_ID    — id do chat do Lucas com o bot
 * Sem as duas variáveis, não envia nada (e avisa no log).
 */
export async function enviarTelegram(texto: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID não configurados — aviso não enviado.')
    return false
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: texto }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      // Não loga a URL (contém o token).
      console.error(`[telegram] sendMessage erro ${res.status}`)
      return false
    }
    return true
  } catch (err) {
    console.error('[telegram] falha ao enviar:', err instanceof Error ? err.message : err)
    return false
  }
}

/**
 * Manda uma imagem (PNG) para o chat do Lucas — usado para o QR de reconexão do
 * WhatsApp. Sempre para o TELEGRAM_CHAT_ID configurado, nunca para outro chat.
 */
export async function enviarFotoTelegram(png: Buffer, legenda: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID não configurados — foto não enviada.')
    return false
  }
  try {
    const form = new FormData()
    form.append('chat_id', chatId)
    form.append('caption', legenda)
    form.append('photo', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'qr.png')
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      console.error(`[telegram] sendPhoto erro ${res.status}`)
      return false
    }
    return true
  } catch (err) {
    console.error('[telegram] falha ao enviar foto:', err instanceof Error ? err.message : err)
    return false
  }
}
