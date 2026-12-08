import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile }))

import {
  pngDoBase64,
  gerarQr,
  gerarCodigoPareamento,
  numeroDaInstancia,
  estadoDaInstancia,
  nomeDoContainer,
  reiniciarContainerEvolution,
  desconectarInstancia,
} from '@/lib/evolution-admin'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)])
const DATA_URI = `data:image/png;base64,${PNG.toString('base64')}`

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  execFile.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  process.env.EVOLUTION_API_URL = 'http://evo'
  process.env.EVOLUTION_API_KEY = 'chave'
  process.env.EVOLUTION_INSTANCE = 'Biopet'
  delete process.env.EVOLUTION_CONTAINER
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pngDoBase64', () => {
  it('aceita data URI e base64 puro de um PNG', () => {
    expect(pngDoBase64(DATA_URI)?.equals(PNG)).toBe(true)
    expect(pngDoBase64(PNG.toString('base64'))?.equals(PNG)).toBe(true)
  })
  it('recusa o que não é PNG', () => {
    expect(pngDoBase64(`data:image/png;base64,${Buffer.alloc(300, 7).toString('base64')}`)).toBeNull()
    expect(pngDoBase64(null)).toBeNull()
    expect(pngDoBase64('curto')).toBeNull()
  })
})

describe('gerarQr', () => {
  it('devolve o PNG que a Evolution mandou', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ base64: DATA_URI, count: 1 }) })
    const r = await gerarQr()
    expect(r.ok).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toBe('http://evo/instance/connect/Biopet')
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ apikey: 'chave' })
  })
  it('sem QR na resposta, falha com motivo', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ count: 0 }) })
    const r = await gerarQr()
    expect(r.ok).toBe(false)
  })
  it('Evolution fora do ar: falha com motivo, sem estourar', async () => {
    fetchMock.mockRejectedValue(new Error('rede'))
    expect((await gerarQr()).ok).toBe(false)
  })
  it('sem variáveis de ambiente não chama a rede', async () => {
    delete process.env.EVOLUTION_API_KEY
    expect((await gerarQr()).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('gerarCodigoPareamento', () => {
  it('pede o código com o número e devolve o pairingCode', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ pairingCode: 'WXYZ1234' }) })
    const r = await gerarCodigoPareamento('5524999999999')
    expect(r).toEqual({ ok: true, codigo: 'WXYZ1234' })
    expect(fetchMock.mock.calls[0][0]).toBe('http://evo/instance/connect/Biopet?number=5524999999999')
  })
  it('sem pairingCode na resposta, falha', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ pairingCode: null }) })
    expect((await gerarCodigoPareamento('5524999999999')).ok).toBe(false)
  })
})

describe('numeroDaInstancia', () => {
  it('tira os dígitos do ownerJid', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => [{ ownerJid: '5524999999999@s.whatsapp.net' }] })
    expect(await numeroDaInstancia()).toBe('5524999999999')
  })
  it('sem número conhecido devolve null', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => [{ ownerJid: null, number: null }] })
    expect(await numeroDaInstancia()).toBeNull()
  })
})

describe('estadoDaInstancia', () => {
  it('lê o state da Evolution', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ instance: { state: 'close' } }) })
    expect(await estadoDaInstancia()).toBe('close')
  })
  it('falha de rede devolve null', async () => {
    fetchMock.mockRejectedValue(new Error('rede'))
    expect(await estadoDaInstancia()).toBeNull()
  })
})

describe('reiniciar o container', () => {
  it('roda "docker restart <container>" sem shell', async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(null, '', ''))
    expect(await reiniciarContainerEvolution()).toEqual({ ok: true })
    expect(execFile.mock.calls[0][0]).toBe('docker')
    expect(execFile.mock.calls[0][1]).toEqual(['restart', 'evolution_api'])
  })

  it('usa o container configurado', async () => {
    process.env.EVOLUTION_CONTAINER = 'evolution-prod'
    execFile.mockImplementation((_c, _a, _o, cb) => cb(null, '', ''))
    await reiniciarContainerEvolution()
    expect(execFile.mock.calls[0][1]).toEqual(['restart', 'evolution-prod'])
  })

  it('nome do container com cara de comando é recusado e nada é executado', async () => {
    process.env.EVOLUTION_CONTAINER = 'evolution_api; rm -rf /'
    expect(() => nomeDoContainer()).toThrow()
    const r = await reiniciarContainerEvolution()
    expect(r.ok).toBe(false)
    expect(execFile).not.toHaveBeenCalled()
  })

  it('erro do docker volta como motivo', async () => {
    execFile.mockImplementation((_c, _a, _o, cb) => cb(new Error('falhou'), '', 'permission denied'))
    expect(await reiniciarContainerEvolution()).toEqual({ ok: false, motivo: 'permission denied' })
  })
})

describe('desconectarInstancia', () => {
  it('faz DELETE no logout da instância', async () => {
    fetchMock.mockResolvedValue({ ok: true })
    expect(await desconectarInstancia()).toEqual({ ok: true })
    expect(fetchMock.mock.calls[0][0]).toBe('http://evo/instance/logout/Biopet')
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
  })
  it('recusa da Evolution e falha de rede viram motivo', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 })
    expect((await desconectarInstancia()).ok).toBe(false)
    fetchMock.mockRejectedValue(new Error('rede'))
    expect((await desconectarInstancia()).ok).toBe(false)
  })
})
