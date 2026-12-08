import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { calcularExpiracaoPix, gerarPixIdempotencyKey } from '@/lib/pix-token'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

const sendWhatsAppMock = vi.fn(async () => true)
vi.mock('@/lib/evolution', () => ({
  sendWhatsAppText: (...args: unknown[]) => sendWhatsAppMock(...(args as [])),
}))

let mockPaymentData: Record<string, unknown> = {
  id: 999888,
  status: 'approved',
  external_reference: 'biopet-agendamento-10',
  transaction_amount: 250,
  payment_method_id: 'pix',
}

vi.mock('mercadopago', () => ({
  MercadoPagoConfig: class {},
  Payment: class {
    async get() {
      return mockPaymentData
    }
  },
}))

import { fake } from './fake-supabase'
import { supabase } from '@/lib/supabase'
import { POST as CRIAR_PIX } from '@/app/api/pagamentos/criar-pix/route'
import { POST as WEBHOOK_MP } from '@/app/api/pagamentos/webhook/route'

async function assinarWebhook(secret: string, dataId: string, requestId = 'req-1', ts = '1700000000') {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest))
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
  return `ts=${ts},v1=${hex}`
}

beforeEach(() => {
  fake.reset()
  sendWhatsAppMock.mockClear()
  process.env.MP_WEBHOOK_SECRET = 'segredo-webhook-teste'
  process.env.MP_ACCESS_TOKEN = 'mp-token-teste'
  mockPaymentData = {
    id: 999888,
    status: 'approved',
    external_reference: 'biopet-agendamento-10',
    transaction_amount: 250,
    payment_method_id: 'pix',
  }
})

describe('PIX helpers — expiração BRT e idempotencyKey', () => {
  it('mantém o fuso -03:00 sem deslocar +3h quando o agendamento é futuro', () => {
    const agora = new Date('2026-12-01T10:00:00-03:00')
    const exp = calcularExpiracaoPix('2026-12-05 14:30:00', agora)
    expect(exp).toBe('2026-12-05T14:30:00.000-03:00')
  })

  it('usa +24h em -03:00 quando o horário do agendamento já passou', () => {
    const agora = new Date('2026-12-05T15:00:00-03:00')
    const exp = calcularExpiracaoPix('2026-12-01 10:00:00', agora)
    expect(exp).toBe('2026-12-06T15:00:00.000-03:00')
  })

  it('gera a mesma idempotencyKey dentro da janela de 2 minutos e muda ao virar o bucket', () => {
    const baseMs = 1_700_000_040_000
    const k1 = gerarPixIdempotencyKey(10, '12345678901', 250, baseMs)
    const k2 = gerarPixIdempotencyKey(10, '12345678901', 250, baseMs + 30_000)
    const k3 = gerarPixIdempotencyKey(10, '12345678901', 250, baseMs + 180_000)
    expect(k1).toBe(k2)
    expect(k3).not.toBe(k1)
  })
})

describe('POST /api/pagamentos/criar-pix — bloqueio de cancelado/faltou', () => {
  it('bloqueia geração de PIX para agendamento cancelado ou faltou', async () => {
    const tokenUuid = '11111111-1111-4111-8111-111111111111'
    for (const status of ['cancelado', 'faltou']) {
      fake.tabelas.agendamentos = [{
        id: 10,
        status,
        tipo_exame: 'Ultrassonografia',
        valor: 250,
        data_hora: '2026-12-10T10:00:00',
        status_pagamento: 'pendente',
        forma_pagamento: 'pix',
        entrega_pagamento: 'link',
        tutores: { nome: 'Maria', cpf: '12345678901' },
        pets: { nome: 'Thor' },
      }]
      const req = new NextRequest('http://localhost/api/pagamentos/criar-pix', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pix_token: tokenUuid }),
      })
      const res = await CRIAR_PIX(req)
      expect(res.status).toBe(400)
    }
  })
})

describe('POST /api/pagamentos/webhook — assinatura e idempotência atômica', () => {
  it('rejeita requisição com assinatura HMAC inválida (401)', async () => {
    const req = new NextRequest('http://localhost/api/pagamentos/webhook?data.id=999888', {
      method: 'POST',
      headers: { 'x-signature': 'ts=1700000000,v1=deadbeef', 'x-request-id': 'req-1' },
      body: JSON.stringify({ type: 'payment', data: { id: '999888' } }),
    })
    const res = await WEBHOOK_MP(req)
    expect(res.status).toBe(401)
  })

  it('confirma pagamento aprovado uma única vez e diferencia cartão vs PIX', async () => {
    fake.tabelas.agendamentos = [{
      id: 10,
      mp_payment_id: null,
      tipo_exame: 'Ultrassonografia',
      valor: 250,
      tutores: { nome: 'Maria', telefone: '24999990000' },
      pets: { nome: 'Thor' },
      agendamento_exames: [{ valor: 250 }],
    }]
    mockPaymentData = {
      id: 999888,
      status: 'approved',
      external_reference: 'biopet-agendamento-10',
      transaction_amount: 250,
      payment_method_id: 'credit_card',
    }

    const sig = await assinarWebhook('segredo-webhook-teste', '999888')
    const req = new NextRequest('http://localhost/api/pagamentos/webhook?data.id=999888', {
      method: 'POST',
      headers: { 'x-signature': sig, 'x-request-id': 'req-1' },
      body: JSON.stringify({ type: 'payment', data: { id: '999888' } }),
    })
    const res = await WEBHOOK_MP(req)
    expect(res.status).toBe(200)
    expect(fake.updatesDe('agendamentos')).toHaveLength(1)
    expect(fake.insertsEm('notificacoes')).toHaveLength(1)
    expect(fake.insertsEm('notificacoes')[0].mensagem_cliente).toBe('Pagamento confirmado via Mercado Pago')
    expect(sendWhatsAppMock).toHaveBeenCalledTimes(1)
    expect(String((sendWhatsAppMock.mock.calls[0] as unknown[])[1])).toContain('Pagamento confirmado!')
  })

  it('referência biopet-pedidolab-<id> dá baixa no pedido de lab, não em agendamento', async () => {
    fake.tabelas.agendamentos = [{ id: 7, mp_payment_id: null, valor: 60 }]
    fake.tabelas.pedido_lab = [{
      id: 7, status: 'aberto', status_pagamento: 'pendente', forma_cobranca: 'na_hora',
      mp_payment_id: null, valor_total: 60, cobranca_telefone: '24999990000',
    }]
    mockPaymentData = {
      id: 555, status: 'approved', external_reference: 'biopet-pedidolab-7',
      transaction_amount: 60, payment_method_id: 'pix',
    }

    const sig = await assinarWebhook('segredo-webhook-teste', '555')
    const req = new NextRequest('http://localhost/api/pagamentos/webhook?data.id=555', {
      method: 'POST',
      headers: { 'x-signature': sig, 'x-request-id': 'req-1' },
      body: JSON.stringify({ type: 'payment', data: { id: '555' } }),
    })
    const res = await WEBHOOK_MP(req)
    expect(res.status).toBe(200)
    expect(fake.updatesDe('agendamentos')).toHaveLength(0)
    const baixas = fake.updatesDe('pedido_lab')
    expect(baixas).toHaveLength(1)
    expect(baixas[0]).toMatchObject({ status_pagamento: 'pago', mp_payment_id: '555', forma_pagamento: 'pix' })
    expect(fake.insertsEm('notificacoes')).toHaveLength(1)
    expect(sendWhatsAppMock).toHaveBeenCalledTimes(1)
  })

  it('não duplica notificação nem WhatsApp quando outra execução já reivindicou mp_payment_id concorrentemente', async () => {
    const row = {
      id: 10,
      mp_payment_id: null,
      tipo_exame: 'Ultrassonografia',
      valor: 250,
      tutores: { nome: 'Maria', telefone: '24999990000' },
      pets: { nome: 'Thor' },
      agendamento_exames: [{ valor: 250 }],
    }
    fake.tabelas.agendamentos = [row]

    // Simula que o UPDATE condicional `.is('mp_payment_id', null).select('id')` não casou linha
    // (outra requisição simultânea já gravou o mp_payment_id entre o SELECT e o UPDATE).
    const origFrom = supabase.from.bind(supabase)
    let updateCalled = false
    const spy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      const builder = origFrom(table)
      if (table !== 'agendamentos') return builder
      const origUpdate = builder.update.bind(builder)
      return {
        ...builder,
        update: (vals: Record<string, unknown>) => {
          updateCalled = true
          fake.tabelas.agendamentos = [] // simula 0 linhas retornadas pelo .is('mp_payment_id', null).select('id')
          return origUpdate(vals)
        },
      }
    }) as typeof supabase.from)

    try {
      const sig = await assinarWebhook('segredo-webhook-teste', '999888')
      const req = new NextRequest('http://localhost/api/pagamentos/webhook?data.id=999888', {
        method: 'POST',
        headers: { 'x-signature': sig, 'x-request-id': 'req-1' },
        body: JSON.stringify({ type: 'payment', data: { id: '999888' } }),
      })
      const res = await WEBHOOK_MP(req)
      expect(res.status).toBe(200)
      expect(updateCalled).toBe(true)
      expect(fake.insertsEm('notificacoes')).toHaveLength(0)
      expect(sendWhatsAppMock).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
