import { randomUUID } from 'crypto'

// Token PIX: UUID aleatório (128-bit) armazenado no banco
// Impossível de adivinhar ou enumerar — não contém o ID do agendamento
export function gerarPixToken(): string {
  return randomUUID()
}

// Valida formato básico de UUID (v4)
export function isPixTokenValido(token: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)
}

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000

/**
 * Calcula a data de expiração do QR Code PIX no formato exigido pelo Mercado Pago
 * (`YYYY-MM-DDTHH:mm:ss.000-03:00`), tratando timestamps sem timezone como Brasília (-03:00).
 */
export function calcularExpiracaoPix(
  dataHoraAgendamento: string,
  now: Date = new Date(),
): string {
  const trimmed = (dataHoraAgendamento ?? '').trim()
  const hasTz = /([Zz]|[+-]\d{2}:\d{2})$/.test(trimmed)
  const parsed = trimmed
    ? new Date(hasTz ? trimmed : `${trimmed.slice(0, 19)}-03:00`)
    : new Date(NaN)

  const expiresAt =
    !Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()
      ? parsed
      : new Date(now.getTime() + 24 * 60 * 60 * 1000)

  const brt = new Date(expiresAt.getTime() - BRT_OFFSET_MS)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${brt.getUTCFullYear()}-${pad(brt.getUTCMonth() + 1)}-${pad(brt.getUTCDate())}` +
    `T${pad(brt.getUTCHours())}:${pad(brt.getUTCMinutes())}:${pad(brt.getUTCSeconds())}.000-03:00`
  )
}

/**
 * Chave de idempotência estável numa janela de 2 minutos para absorver cliques duplos
 * no botão "Gerar PIX" sem criar múltiplas cobranças idênticas no Mercado Pago.
 */
export function gerarPixIdempotencyKey(
  agendamentoId: number,
  cpfClean: string,
  valor: number,
  nowMs: number = Date.now(),
): string {
  const bucket = Math.floor(nowMs / 120_000)
  return `biopet-pix-${agendamentoId}-${cpfClean.slice(-4)}-${valor.toFixed(2)}-${bucket}`
}
