import { describe, it, expect } from 'vitest'
import { getClientIp } from '@/lib/rate-limit'

function req(headers: Record<string, string>) {
  return { headers: new Headers(headers) }
}

describe('getClientIp — IP confiável atrás do nginx', () => {
  it('prefere o X-Real-IP, que o nginx sobrescreve', () => {
    expect(getClientIp(req({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }))).toBe('198.51.100.7')
  })

  it('sem X-Real-IP, usa o último item do X-Forwarded-For (o que o proxy acrescentou)', () => {
    expect(getClientIp(req({ 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }))).toBe('198.51.100.7')
  })

  it('primeiro item forjado pelo cliente não muda a chave do rate limit', () => {
    const a = getClientIp(req({ 'x-forwarded-for': '10.0.0.1, 198.51.100.7' }))
    const b = getClientIp(req({ 'x-forwarded-for': '10.0.0.2, 198.51.100.7' }))
    expect(a).toBe(b)
  })

  it('sem headers, devolve "unknown"', () => {
    expect(getClientIp(req({}))).toBe('unknown')
  })
})
