import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'fs'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('server-only', () => ({}))

import { fake } from './fake-supabase'
import { lerJsonLimitado, lerTextoLimitado, CorpoGrandeDemaisError, LIMITE_CORPO_PUBLICO } from '@/lib/corpo-limitado'
import { getBase64FromMedia } from '@/lib/evolution'
import { POST as WEBHOOK } from '@/app/api/pagamentos/webhook/route'
import { POST as LOGIN } from '@/app/api/auth/login/route'

/** Corpo sem content-length que conta quantos pedaços de 16 KB foram lidos. */
function corpoGigante(pedacos = 1000) {
  const lidos = { n: 0, cancelado: false }
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (lidos.n >= pedacos) return c.close()
      lidos.n++
      c.enqueue(new Uint8Array(16 * 1024).fill(97))
    },
    cancel() { lidos.cancelado = true },
  })
  return { body, lidos }
}
const requisicao = (body: ReadableStream | string, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/x?data.id=1', { method: 'POST', body, headers, duplex: 'half' } as never)

beforeEach(() => fake.reset())
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('leitura com teto (regra 13.9)', () => {
  it('lê JSON normal, com acento partido entre pedaços', async () => {
    const bytes = new TextEncoder().encode('{"nome":"João"}')
    const body = new ReadableStream<Uint8Array>({
      start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close() },
    })
    expect(await lerJsonLimitado({ headers: new Headers(), body })).toEqual({ nome: 'João' })
  })

  it('para de ler logo depois do teto, sem content-length', async () => {
    const { body, lidos } = corpoGigante()
    await expect(lerTextoLimitado({ headers: new Headers(), body })).rejects.toThrow(CorpoGrandeDemaisError)
    expect(lidos.cancelado).toBe(true)
    expect(lidos.n).toBeLessThan(6)
  })

  it('content-length acima do teto é recusado; exatamente no teto passa', async () => {
    const h = new Headers({ 'content-length': String(LIMITE_CORPO_PUBLICO + 1) })
    await expect(lerTextoLimitado({ headers: h, body: new Response('x').body })).rejects.toThrow(CorpoGrandeDemaisError)
    const cheio = 'a'.repeat(LIMITE_CORPO_PUBLICO)
    expect(await lerTextoLimitado(new Response(cheio))).toHaveLength(LIMITE_CORPO_PUBLICO)
  })
})

describe('rotas públicas', () => {
  it('webhook do Mercado Pago recusa assinatura inválida sem ler o corpo', async () => {
    vi.stubEnv('MP_WEBHOOK_SECRET', 'segredo')
    const req = requisicao('{}', { 'x-signature': 'ts=1,v1=errado' })
    expect((await WEBHOOK(req)).status).toBe(401)
    expect(req.bodyUsed).toBe(false)
  })

  it('login com corpo gigante responde 400 sem consumir tudo', async () => {
    const { body, lidos } = corpoGigante()
    expect((await LOGIN(requisicao(body))).status).toBe(400)
    expect(lidos.n).toBeLessThan(10)
  })

  it.each([
    'auth/login', 'auth/login-unificado', 'clinica/auth', 'clinica/cadastro', 'vet/auth', 'vet/cadastro',
    'vet/recuperar/confirmar', 'vet/recuperar/solicitar', 'pagamentos/criar-pix', 'pagamentos/webhook',
  ])('%s não lê o corpo sem teto', rota => {
    const fonte = readFileSync(`src/app/api/${rota}/route.ts`, 'utf8')
    expect(fonte).toContain('lerJsonLimitado(request)')
    expect(fonte).not.toMatch(/request\.(json|text|formData|arrayBuffer|blob)\(/)
  })
})

describe('mídia do WhatsApp (regra 11.28)', () => {
  beforeEach(() => {
    vi.stubEnv('EVOLUTION_API_URL', 'http://evo'); vi.stubEnv('EVOLUTION_API_KEY', 'k'); vi.stubEnv('EVOLUTION_INSTANCE', 'i')
  })

  it('arquivo normal continua sendo lido', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ base64: 'QUJD', mimetype: 'image/png' })))
    expect(await getBase64FromMedia({ id: '1' })).toEqual({ base64: 'QUJD', mimetype: 'image/png' })
  })

  it('arquivo enorme é abandonado e devolve null', async () => {
    const { body, lidos } = corpoGigante(5000) // ~80 MB
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await getBase64FromMedia({ id: '1' })).toBeNull()
    expect(lidos.n).toBeLessThan(1600) // parou por volta de 24 MB
  })
})
