import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { enviarFotoTelegram } from '@/lib/telegram'

describe('enviarFotoTelegram', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    process.env.TELEGRAM_BOT_TOKEN = 'TOKEN123'
    process.env.TELEGRAM_CHAT_ID = '999'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.TELEGRAM_BOT_TOKEN
    delete process.env.TELEGRAM_CHAT_ID
  })

  it('sem token ou chat id não chama a rede', async () => {
    delete process.env.TELEGRAM_CHAT_ID
    expect(await enviarFotoTelegram(Buffer.from('x'), 'legenda')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('manda a foto para o chat configurado, com a legenda', async () => {
    fetchMock.mockResolvedValue({ ok: true })
    expect(await enviarFotoTelegram(Buffer.from('png'), 'QR do WhatsApp')).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.telegram.org/botTOKEN123/sendPhoto')
    const form = init.body as FormData
    expect(form.get('chat_id')).toBe('999')
    expect(form.get('caption')).toBe('QR do WhatsApp')
    expect(form.get('photo')).toBeInstanceOf(Blob)
  })

  it('erro do Telegram devolve false e não vaza o token no log', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 })
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await enviarFotoTelegram(Buffer.from('png'), 'x')).toBe(false)
    expect(JSON.stringify(erro.mock.calls)).not.toContain('TOKEN123')
    erro.mockRestore()
  })

  it('falha de rede devolve false', async () => {
    fetchMock.mockRejectedValue(new Error('rede'))
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await enviarFotoTelegram(Buffer.from('png'), 'x')).toBe(false)
    erro.mockRestore()
  })
})
