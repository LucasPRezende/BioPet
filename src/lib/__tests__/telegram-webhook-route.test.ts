import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// Rota que recebe os comandos do Telegram (/qr, /codigo, /reiniciar, /status).
// Duas travas: segredo do webhook no header e só o chat do dono.

const { tratarUpdate } = vi.hoisted(() => ({ tratarUpdate: vi.fn(async (_u: unknown, _d: unknown) => 'qr') }))

vi.mock('@/lib/agente/telegram-comandos', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/agente/telegram-comandos')>()),
  tratarUpdate,
}))
vi.mock('@/lib/telegram', () => ({ enviarTelegram: vi.fn(), enviarFotoTelegram: vi.fn() }))
vi.mock('@/lib/evolution-admin', () => ({
  estadoDaInstancia: vi.fn(),
  gerarQr: vi.fn(),
  gerarCodigoPareamento: vi.fn(),
  numeroDaInstancia: vi.fn(),
  reiniciarContainerEvolution: vi.fn(),
  desconectarInstancia: vi.fn(),
}))

import { POST } from '@/app/api/telegram/webhook/route'

const SEGREDO = 'segredo-de-teste-com-mais-de-16-chars'

function chamar(corpo: unknown, segredo: string | null = SEGREDO) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (segredo !== null) headers['x-telegram-bot-api-secret-token'] = segredo
  return POST(
    new NextRequest('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers,
      body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
    }),
  )
}

beforeEach(() => {
  tratarUpdate.mockClear()
  process.env.TELEGRAM_WEBHOOK_SECRET = SEGREDO
  process.env.TELEGRAM_CHAT_ID = '111'
})
afterEach(() => {
  delete process.env.TELEGRAM_WEBHOOK_SECRET
  delete process.env.TELEGRAM_CHAT_ID
})

describe('POST /api/telegram/webhook', () => {
  it('sem o header do segredo: 401 e nada é tratado', async () => {
    const res = await chamar({ update_id: 1 }, null)
    expect(res.status).toBe(401)
    expect(tratarUpdate).not.toHaveBeenCalled()
  })

  it('segredo errado: 401', async () => {
    const res = await chamar({ update_id: 1 }, 'outro-segredo-qualquer-123456')
    expect(res.status).toBe(401)
    expect(tratarUpdate).not.toHaveBeenCalled()
  })

  it('segredo não configurado no servidor: recusa tudo (falha fechada)', async () => {
    delete process.env.TELEGRAM_WEBHOOK_SECRET
    const res = await chamar({ update_id: 1 }, '')
    expect(res.status).toBe(401)
    const res2 = await chamar({ update_id: 1 }, 'qualquer-coisa-com-mais-de-16-chars')
    expect(res2.status).toBe(401)
    expect(tratarUpdate).not.toHaveBeenCalled()
  })

  it('segredo curto demais (variável fraca) também recusa', async () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'curto'
    const res = await chamar({ update_id: 1 }, 'curto')
    expect(res.status).toBe(401)
  })

  it('segredo certo: trata o update, com o chat do dono configurado, e responde 200', async () => {
    const res = await chamar({ update_id: 7, message: { text: '/qr' } })
    expect(res.status).toBe(200)
    expect(tratarUpdate).toHaveBeenCalledTimes(1)
    const [update, deps] = tratarUpdate.mock.calls[0] as [{ update_id: number }, { chatIdPermitido: string }]
    expect(update.update_id).toBe(7)
    expect(deps.chatIdPermitido).toBe('111')
  })

  it('erro dentro do tratador não vira 500 (o Telegram reenviaria o comando)', async () => {
    tratarUpdate.mockRejectedValueOnce(new Error('boom'))
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await chamar({ update_id: 8, message: { text: '/reiniciar_confirmar' } })
    expect(res.status).toBe(200)
    erro.mockRestore()
  })

  it('corpo que não é JSON: 200 sem tratar', async () => {
    const res = await chamar('isto não é json')
    expect(res.status).toBe(200)
    expect(tratarUpdate).not.toHaveBeenCalled()
  })
})
