import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'

// Senhas de teste geradas na hora: nenhum valor fixo de senha fica no repositório.
const senhaFake = () => `t-${randomUUID()}`

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

const sendVetInviteMock = vi.fn(async () => true)
vi.mock('@/lib/evolution', () => ({
  sendVetInvite: (...args: unknown[]) => sendVetInviteMock(...(args as [])),
}))

import { fake } from './fake-supabase'
import { checkRateLimit, resetRateLimits } from '@/lib/rate-limit'
import { hashPassword } from '@/lib/vet-auth'
import { POST as LOGIN_UNIFICADO } from '@/app/api/auth/login-unificado/route'
import { POST as VET_AUTH } from '@/app/api/vet/auth/route'
import { POST as RECUP_SOLICITAR } from '@/app/api/vet/recuperar/solicitar/route'
import { POST as RECUP_CONFIRMAR } from '@/app/api/vet/recuperar/confirmar/route'

beforeEach(() => {
  fake.reset()
  resetRateLimits()
  sendVetInviteMock.mockClear()
  process.env.AUTH_SECRET = 'segredo-teste-jwt-hmac'
})

describe('checkRateLimit — janela deslizante em memória', () => {
  it('permite até o limite, bloqueia o excesso e libera após a janela expirar', () => {
    const t0 = 1_000_000
    expect(checkRateLimit('k', 2, 60_000, t0).allowed).toBe(true)
    expect(checkRateLimit('k', 2, 60_000, t0 + 1000).allowed).toBe(true)

    const bloqueado = checkRateLimit('k', 2, 60_000, t0 + 2000)
    expect(bloqueado.allowed).toBe(false)
    expect(bloqueado.retryAfterSeconds).toBeGreaterThan(0)

    expect(checkRateLimit('k', 2, 60_000, t0 + 60_001).allowed).toBe(true)
  })
})

describe('Rate limiting em /api/auth/login-unificado', () => {
  it('retorna 429 com header Retry-After a partir da 11ª tentativa do mesmo IP', async () => {
    for (let i = 0; i < 10; i++) {
      const req = new NextRequest('http://localhost/api/auth/login-unificado', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ email: `teste${i}@biopet.com`, password: senhaFake() }),
      })
      const res = await LOGIN_UNIFICADO(req)
      expect(res.status).toBe(401)
    }

    const req11 = new NextRequest('http://localhost/api/auth/login-unificado', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'teste10@biopet.com', password: senhaFake() }),
    })
    const res11 = await LOGIN_UNIFICADO(req11)
    expect(res11.status).toBe(429)
    expect(Number(res11.headers.get('Retry-After'))).toBeGreaterThan(0)
  })
})

describe('POST /api/vet/auth — prevenção de enumeração de conta', () => {
  it('devolve exatamente a mesma mensagem para telefone inexistente e senha incorreta', async () => {
    fake.tabelas.veterinarios = []
    const resNaoExiste = await VET_AUTH(
      new NextRequest('http://localhost/api/vet/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
        body: JSON.stringify({ whatsapp: '24999990001', password: senhaFake() }),
      }),
    )
    const msg1 = (await resNaoExiste.json()).error

    const hash = await hashPassword(senhaFake())
    fake.tabelas.veterinarios = [{ id: 1, senha_hash: hash, convite_aceito: true }]
    const resSenhaErrada = await VET_AUTH(
      new NextRequest('http://localhost/api/vet/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.21' },
        body: JSON.stringify({ whatsapp: '24999990002', password: senhaFake() }),
      }),
    )
    const msg2 = (await resSenhaErrada.json()).error

    expect(resNaoExiste.status).toBe(401)
    expect(resSenhaErrada.status).toBe(401)
    expect(msg1).toBe('Telefone ou senha inválidos.')
    expect(msg2).toBe(msg1)
  })
})

describe('Recuperação de senha de veterinário — anti-flood e expiração', () => {
  it('bloqueia a 3ª solicitação consecutiva para o mesmo WhatsApp sem enviar mensagem', async () => {
    fake.tabelas.veterinarios = [{ id: 7, nome: 'Dr. Teste', whatsapp: '5524999998888' }]

    for (let i = 0; i < 2; i++) {
      const req = new NextRequest('http://localhost/api/vet/recuperar/solicitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${30 + i}` },
        body: JSON.stringify({ whatsapp: '24999998888' }),
      })
      const res = await RECUP_SOLICITAR(req)
      expect(res.status).toBe(200)
    }

    const res3 = await RECUP_SOLICITAR(
      new NextRequest('http://localhost/api/vet/recuperar/solicitar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.32' },
        body: JSON.stringify({ whatsapp: '24999998888' }),
      }),
    )
    expect(res3.status).toBe(429)
    expect(sendVetInviteMock).toHaveBeenCalledTimes(2)
  })

  it('rejeita token de recuperação emitido há mais de 2 horas (410) e aceita token recente', async () => {
    const tresHorasAtras = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    fake.tabelas.veterinarios = [{
      id: 7,
      convite_aceito: true,
      atualizado_em: tresHorasAtras,
    }]

    const resExpirado = await RECUP_CONFIRMAR(
      new NextRequest('http://localhost/api/vet/recuperar/confirmar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.40' },
        body: JSON.stringify({ token: 'tok-expirado', password: senhaFake() }),
      }),
    )
    expect(resExpirado.status).toBe(410)

    fake.tabelas.veterinarios = [{
      id: 7,
      convite_aceito: true,
      atualizado_em: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    }]
    const resValido = await RECUP_CONFIRMAR(
      new NextRequest('http://localhost/api/vet/recuperar/confirmar', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.41' },
        body: JSON.stringify({ token: 'tok-valido', password: senhaFake() }),
      }),
    )
    expect(resValido.status).toBe(200)
    expect(fake.updatesDe('veterinarios')[0].token_convite).toBeNull()
  })
})
