import { NextRequest, NextResponse } from 'next/server'

interface RateLimitEntry {
  count: number
  resetAt: number
}

const store = new Map<string, RateLimitEntry>()

function pruneExpired(now: number) {
  if (store.size <= 2000) return
  for (const [k, entry] of Array.from(store.entries())) {
    if (entry.resetAt <= now) store.delete(k)
  }
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  pruneExpired(now)

  const current = store.get(key)
  if (!current || current.resetAt <= now) {
    const resetAt = now + windowMs
    store.set(key, { count: 1, resetAt })
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
    }
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    }
  }

  current.count += 1
  return {
    allowed: true,
    remaining: Math.max(0, limit - current.count),
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
  }
}

/**
 * IP do cliente atrás do nginx da VPS.
 *
 * O primeiro item do `X-Forwarded-For` é escrito pelo próprio cliente (basta mandar o
 * header), então usá-lo deixava trocar de "IP" a cada tentativa e furar o rate limit.
 * Ordem confiável: `X-Real-IP` (o nginx sobrescreve com o endereço da conexão) e, sem ele,
 * o ÚLTIMO item do `X-Forwarded-For` (o que o nginx acrescentou).
 */
export function getClientIp(request: Pick<NextRequest, 'headers'>): string {
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const xff = request.headers.get('x-forwarded-for')
  if (xff) {
    const partes = xff.split(',').map(p => p.trim()).filter(Boolean)
    const ultimo = partes[partes.length - 1]
    if (ultimo) return ultimo
  }
  return 'unknown'
}

export function rateLimitResponse(message: string, retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: { 'Retry-After': String(Math.max(1, retryAfterSeconds)) },
    },
  )
}

export function resetRateLimits(): void {
  store.clear()
}
