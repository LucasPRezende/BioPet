// Cobrança do Mercado Pago depois que o agendamento foi cancelado (regra 6.11).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createHmac } from 'node:crypto'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'tok' }) }) }))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session', parseClinicaSession: async () => ({ clinicaId: 10, primeiraSenha: false }),
}))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys', parseSystemSession: async () => ({ userId: 1, role: 'admin' }),
}))
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))
vi.mock('@/lib/evolution', () => ({ sendWhatsAppText: vi.fn(async () => true) }))
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: class {}, Preference: class {},
  Payment: class {
    async get() {
      return { id: 777, status: 'approved', external_reference: 'biopet-agendamento-5', transaction_amount: 180, payment_method_id: 'master' }
    }
  },
}))

import { fake } from './fake-supabase'
import { sendWhatsAppText } from '@/lib/evolution'
import { expirarPreferenciaMp, gerarPreferenciaMp } from '@/lib/mp-preference'
import { PATCH as CLINICA } from '@/app/api/clinica/agendamentos/[id]/route'
import { PATCH as AGENTE } from '@/app/api/agente/cancelar/route'
import { PATCH as AGENDA } from '@/app/api/agendamentos/[id]/route'
import { POST as FALTOU } from '@/app/api/admin/agendamentos/[id]/faltou/route'
import { POST as RECUSAR } from '@/app/api/admin/agendamentos/[id]/recusar/route'
import { POST as REENVIAR } from '@/app/api/pagamentos/reenviar-link/route'
import { POST as WEBHOOK } from '@/app/api/pagamentos/webhook/route'

const TUTOR = '5524900000002', EQUIPE = '5524900000001'
const enviar = vi.mocked(sendWhatsAppText)
const mp = vi.fn(async (..._a: [string, RequestInit]) => new Response('{}', { status: 200 }))

const ag = (p: Record<string, unknown> = {}) => {
  fake.tabelas.agendamentos = [{
    id: 5, clinica_id: 10, status: 'agendado', tipo_exame: 'Hemograma', data_hora: '2030-10-19T10:00:00', valor: 180,
    status_pagamento: 'a_receber', forma_pagamento: 'cartao', entrega_pagamento: 'link', pagamento_responsavel: 'tutor',
    mp_preference_id: '111-pref', mp_init_point: 'https://mp/x', mp_payment_id: null,
    tutores: { nome: 'Tutor Teste', telefone: TUTOR }, pets: { nome: 'Pipoca' }, clinicas: { nome: 'Clínica Exemplo', telefone: null }, ...p,
  }]
}
const req = (metodo: string, body?: unknown, url = 'http://localhost/x?id=5') =>
  new NextRequest(url, { method: metodo, headers: { cookie: 'sys=tok' }, body: body ? JSON.stringify(body) : undefined })
const ctx = { params: Promise.resolve({ id: '5' }) }
const limpou = () => fake.updatesDe('agendamentos').some(u => u.mp_preference_id === null && u.mp_init_point === null)

beforeEach(() => {
  fake.reset(); enviar.mockClear(); mp.mockClear()
  mp.mockImplementation(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', mp)
  vi.stubEnv('ADMIN_WHATSAPP_1', EQUIPE); vi.stubEnv('ADMIN_WHATSAPP_2', ''); vi.stubEnv('MP_WEBHOOK_SECRET', 'segredo')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('cancelar encerra a cobrança em aberto', () => {
  it.each([
    ['clínica',        {},                     () => CLINICA(req('PATCH'), ctx)],
    ['agente',         {},                     () => AGENTE(req('PATCH', { telefone: TUTOR }))],
    ['agenda',         {},                     () => AGENDA(req('PATCH', { status: 'cancelado', status_pagamento: 'cancelado' }), ctx)],
    ['falta',          {},                     () => FALTOU(req('POST'), ctx)],
    ['recusa',         { status: 'pendente' }, () => RECUSAR(req('POST', {}), ctx)],
  ])('%s: expira o link de cartão e limpa o que estava gravado', async (_n, extra, chamar) => {
    ag(extra)
    expect((await chamar()).status).toBe(200)
    expect(mp).toHaveBeenCalledTimes(1)
    expect(mp.mock.calls[0][0]).toBe('https://api.mercadopago.com/checkout/preferences/111-pref')
    expect(limpou()).toBe(true)
  })

  it('edição que não cancela não mexe no link', async () => {
    ag()
    await AGENDA(req('PATCH', { observacoes: 'x' }), ctx)
    expect(mp).not.toHaveBeenCalled()
  })

  it('PIX já gerado é cancelado como pagamento, não como preferência', async () => {
    ag({ forma_pagamento: 'pix', mp_preference_id: '123456' })
    await CLINICA(req('PATCH'), ctx)
    expect(mp.mock.calls[0][0]).toBe('https://api.mercadopago.com/v1/payments/123456')
    expect(JSON.parse(String(mp.mock.calls[0][1].body))).toEqual({ status: 'cancelled' })
  })

  it('PIX já pago: não tenta encerrar o pagamento', async () => {
    ag({ forma_pagamento: 'pix', status_pagamento: 'pago', mp_preference_id: '123456', mp_payment_id: '123456' })
    await CLINICA(req('PATCH'), ctx)
    expect(mp).not.toHaveBeenCalled()
  })

  it('Mercado Pago fora do ar ou recusando: cancela mesmo assim e guarda o id do link', async () => {
    for (const falha of [async () => { throw new Error('rede') }, async () => new Response('{}', { status: 500 })]) {
      fake.reset(); ag(); mp.mockImplementation(falha as never)
      expect((await CLINICA(req('PATCH'), ctx)).status).toBe(200)
      expect(limpou()).toBe(false)
    }
    expect(await expirarPreferenciaMp('111-pref')).toBe(false)
  })
})

describe('agendamento encerrado não cobra mais', () => {
  it('não gera nem reenvia link', async () => {
    for (const status of ['cancelado', 'faltou']) {
      ag({ status })
      await expect(gerarPreferenciaMp(5)).rejects.toThrow('cancelado')
      expect((await REENVIAR(req('POST', { agendamento_id: 5 }))).status).toBe(400)
    }
    expect(enviar).not.toHaveBeenCalled()
  })

  const pagar = () => {
    const v1 = createHmac('sha256', 'segredo').update('id:777;request-id:r;ts:1;').digest('hex')
    return WEBHOOK(new NextRequest('http://localhost/api/pagamentos/webhook?data.id=777', {
      method: 'POST', headers: { 'x-signature': `ts=1,v1=${v1}`, 'x-request-id': 'r' },
      body: JSON.stringify({ type: 'payment', data: { id: '777' } }),
    }))
  }
  const para = (n: string) => enviar.mock.calls.filter(c => c[0] === n).map(c => c[1]).join('\n')

  it('pagamento que entra depois do cancelamento vira estorno pendente e avisa a equipe', async () => {
    ag({ status: 'cancelado', status_pagamento: 'cancelado' })
    await pagar()
    expect(fake.updatesDe('agendamentos')[0]).toMatchObject({ status_pagamento: 'estorno_pendente', mp_payment_id: '777' })
    expect(para(EQUIPE)).toContain('R$180.00')
    expect(para(TUTOR)).toContain('devolução')
    expect(para(TUTOR)).not.toContain('garantido')
  })

  it('agendamento ativo segue como antes: pago, tutor avisado, equipe não', async () => {
    ag()
    await pagar()
    expect(fake.updatesDe('agendamentos')[0]).toMatchObject({ status_pagamento: 'pago' })
    expect(para(TUTOR)).toContain('garantido')
    expect(para(EQUIPE)).toBe('')
  })
})
