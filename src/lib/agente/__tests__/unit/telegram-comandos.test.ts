import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  interpretarComando,
  atualizacaoAutorizada,
  tratarUpdate,
  zerarEstadoComandos,
  IDADE_MAXIMA_S,
  JANELA_CONFIRMACAO_S,
  type DepsComandos,
  type TelegramUpdate,
} from '@/lib/agente/telegram-comandos'

/**
 * Comandos do bot de alertas: o Lucas reconecta o WhatsApp (QR / código) e
 * reinicia a Evolution pelo Telegram. Quem controla este chat liga um aparelho
 * ao WhatsApp da clínica — por isso só o chat privado dele é atendido.
 */

const DONO = 111222333
const AGORA = new Date('2026-11-18T13:00:00Z')
const seg = (d: Date) => Math.floor(d.getTime() / 1000)
let proximoId = 1

function update(texto: string, parcial: Partial<NonNullable<TelegramUpdate['message']>> = {}): TelegramUpdate {
  return {
    update_id: proximoId++,
    message: {
      date: seg(AGORA),
      text: texto,
      from: { id: DONO, is_bot: false },
      chat: { id: DONO, type: 'private' },
      ...parcial,
    },
  }
}

function deps(parcial: Partial<DepsComandos> = {}) {
  const d = {
    chatIdPermitido: String(DONO),
    agora: () => AGORA,
    estadoInstancia: vi.fn(async () => 'close' as string | null),
    minutosSemWebhook: () => 42,
    gerarQr: vi.fn(async () => ({ ok: true as const, png: Buffer.from('png') })),
    gerarCodigo: vi.fn(async (_n: string) => ({ ok: true as const, codigo: 'ABCD-1234' })),
    numeroDaInstancia: vi.fn(async () => '5524999999999' as string | null),
    reiniciar: vi.fn(async () => ({ ok: true as const })),
    desconectar: vi.fn(async () => ({ ok: true as const })),
    responder: vi.fn(async (_t: string) => true),
    enviarFoto: vi.fn(async (_p: Buffer, _l: string) => true),
    ...parcial,
  }
  return d as typeof d & DepsComandos
}

beforeEach(() => {
  zerarEstadoComandos()
})

describe('interpretarComando', () => {
  it('reconhece comandos, ignorando caixa e o @nome do bot', () => {
    expect(interpretarComando('/qr')).toEqual({ nome: 'qr' })
    expect(interpretarComando('/QR@BiopetAlertaBot')).toEqual({ nome: 'qr' })
    expect(interpretarComando('  /status ')).toEqual({ nome: 'status' })
    expect(interpretarComando('/start')).toEqual({ nome: 'ajuda' })
  })
  it('leva o argumento do /codigo', () => {
    expect(interpretarComando('/codigo 55 24 99999-9999')).toEqual({ nome: 'codigo', arg: '55 24 99999-9999' })
  })
  it('texto comum, comando desconhecido e lixo viram null', () => {
    expect(interpretarComando('oi')).toBeNull()
    expect(interpretarComando('/apagartudo')).toBeNull()
    expect(interpretarComando(undefined)).toBeNull()
    expect(interpretarComando(42)).toBeNull()
  })
})

describe('atualizacaoAutorizada — só o chat privado do dono', () => {
  it('o dono, no privado, passa', () => {
    expect(atualizacaoAutorizada(update('/qr'), String(DONO))).toBe(true)
  })
  it('outra pessoa não passa', () => {
    const u = update('/qr', { from: { id: 999 }, chat: { id: 999, type: 'private' } })
    expect(atualizacaoAutorizada(u, String(DONO))).toBe(false)
  })
  it('o dono escrevendo num grupo não passa (o grupo tem outros membros)', () => {
    const u = update('/qr', { chat: { id: -100123, type: 'group' } })
    expect(atualizacaoAutorizada(u, String(DONO))).toBe(false)
  })
  it('chat do dono com remetente diferente (bot/forward) não passa', () => {
    const u = update('/qr', { from: { id: 999 } })
    expect(atualizacaoAutorizada(u, String(DONO))).toBe(false)
  })
  it('bot não passa, mesmo com o id certo', () => {
    const u = update('/qr', { from: { id: DONO, is_bot: true } })
    expect(atualizacaoAutorizada(u, String(DONO))).toBe(false)
  })
  it('sem TELEGRAM_CHAT_ID configurado ninguém passa', () => {
    expect(atualizacaoAutorizada(update('/qr'), undefined)).toBe(false)
    expect(atualizacaoAutorizada(update('/qr'), '')).toBe(false)
    expect(atualizacaoAutorizada(update('/qr'), 'abc')).toBe(false)
  })
  it('update sem mensagem não passa', () => {
    expect(atualizacaoAutorizada({ update_id: 1 }, String(DONO))).toBe(false)
  })
})

describe('tratarUpdate', () => {
  it('estranho: não responde, não gera QR, não reinicia nada', async () => {
    const d = deps()
    const u = update('/reiniciar_confirmar', { from: { id: 999 }, chat: { id: 999, type: 'private' } })
    expect(await tratarUpdate(u, d)).toBe('ignorado')
    expect(d.responder).not.toHaveBeenCalled()
    expect(d.gerarQr).not.toHaveBeenCalled()
    expect(d.reiniciar).not.toHaveBeenCalled()
  })

  it('/qr com a instância caída: manda a foto do QR', async () => {
    const d = deps()
    expect(await tratarUpdate(update('/qr'), d)).toBe('qr')
    expect(d.enviarFoto).toHaveBeenCalledTimes(1)
    expect(d.enviarFoto.mock.calls[0][0]).toEqual(Buffer.from('png'))
    expect(d.enviarFoto.mock.calls[0][1]).toContain('Aparelhos conectados')
  })

  it('/qr com a instância já open: não gera QR (não derruba a sessão boa)', async () => {
    const d = deps({ estadoInstancia: vi.fn(async () => 'open') })
    await tratarUpdate(update('/qr'), d)
    expect(d.gerarQr).not.toHaveBeenCalled()
    expect(d.enviarFoto).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('já está conectado')
  })

  it('/qr: falha da Evolution vira mensagem, sem estourar', async () => {
    const d = deps({ gerarQr: vi.fn(async () => ({ ok: false as const, motivo: 'A Evolution não respondeu' })) })
    await tratarUpdate(update('/qr'), d)
    expect(d.enviarFoto).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('A Evolution não respondeu')
  })

  it('/qr: se a foto não chegar, avisa para tentar de novo', async () => {
    const d = deps({ enviarFoto: vi.fn(async () => false) })
    await tratarUpdate(update('/qr'), d)
    expect(d.responder.mock.calls[0][0]).toContain('/qr de novo')
  })

  it('/codigo usa o número da instância e responde o código', async () => {
    const d = deps()
    await tratarUpdate(update('/codigo'), d)
    expect(d.gerarCodigo).toHaveBeenCalledWith('5524999999999')
    expect(d.responder.mock.calls[0][0]).toContain('ABCD-1234')
  })

  it('/codigo com número no argumento: só dígitos, ignora o da instância', async () => {
    const d = deps()
    await tratarUpdate(update('/codigo +55 (24) 98888-7777'), d)
    expect(d.gerarCodigo).toHaveBeenCalledWith('5524988887777')
    expect(d.numeroDaInstancia).not.toHaveBeenCalled()
  })

  it('/codigo sem saber o número: pede o número', async () => {
    const d = deps({ numeroDaInstancia: vi.fn(async () => null) })
    await tratarUpdate(update('/codigo'), d)
    expect(d.gerarCodigo).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('/codigo 55')
  })

  it('/status mostra o estado e o silêncio', async () => {
    const d = deps()
    await tratarUpdate(update('/status'), d)
    const texto = d.responder.mock.calls[0][0]
    expect(texto).toContain('close')
    expect(texto).toContain('42 min')
  })

  it('texto que não é comando devolve a ajuda', async () => {
    const d = deps()
    expect(await tratarUpdate(update('oi tudo bem'), d)).toBe('nao_e_comando')
    expect(d.responder.mock.calls[0][0]).toContain('/qr')
  })

  it('mensagem antiga (fila reentregue pelo Telegram) é ignorada', async () => {
    const d = deps()
    const velha = update('/qr', { date: seg(AGORA) - IDADE_MAXIMA_S - 5 })
    expect(await tratarUpdate(velha, d)).toBe('antigo')
    expect(d.gerarQr).not.toHaveBeenCalled()
  })

  it('o mesmo update reentregue não executa duas vezes', async () => {
    const d = deps()
    const u = update('/qr')
    await tratarUpdate(u, d)
    expect(await tratarUpdate(u, d)).toBe('duplicado')
    expect(d.enviarFoto).toHaveBeenCalledTimes(1)
  })
})

describe('reiniciar o container: dois passos', () => {
  it('/reiniciar só pede confirmação, não reinicia', async () => {
    const d = deps()
    await tratarUpdate(update('/reiniciar'), d)
    expect(d.reiniciar).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('/reiniciar_confirmar')
  })

  it('/reiniciar_confirmar sem pedido antes: não reinicia', async () => {
    const d = deps()
    await tratarUpdate(update('/reiniciar_confirmar'), d)
    expect(d.reiniciar).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('Nada para confirmar')
  })

  it('pedido + confirmação dentro do prazo: reinicia uma vez e avisa', async () => {
    const d = deps()
    await tratarUpdate(update('/reiniciar'), d)
    await tratarUpdate(update('/reiniciar_confirmar'), d)
    expect(d.reiniciar).toHaveBeenCalledTimes(1)
    expect(d.responder.mock.calls.map(c => c[0]).join('\n')).toContain('Container reiniciado')

    // a confirmação é de uso único
    await tratarUpdate(update('/reiniciar_confirmar'), d)
    expect(d.reiniciar).toHaveBeenCalledTimes(1)
  })

  it('confirmação depois do prazo não reinicia', async () => {
    const d = deps()
    await tratarUpdate(update('/reiniciar'), d)
    const tarde = new Date(AGORA.getTime() + (JANELA_CONFIRMACAO_S + 1) * 1000)
    const d2 = deps({ agora: () => tarde })
    await tratarUpdate(update('/reiniciar_confirmar', { date: seg(tarde) }), d2)
    expect(d2.reiniciar).not.toHaveBeenCalled()
  })

  it('falha no docker vira mensagem com o motivo', async () => {
    const d = deps({ reiniciar: vi.fn(async () => ({ ok: false as const, motivo: 'permission denied' })) })
    await tratarUpdate(update('/reiniciar'), d)
    await tratarUpdate(update('/reiniciar_confirmar'), d)
    expect(d.responder.mock.calls.map(c => c[0]).join('\n')).toContain('permission denied')
  })
})

describe('desconectar a sessão (caso "surda": open mas sem receber)', () => {
  it('/desconectar só pede confirmação e avisa que derruba o WhatsApp', async () => {
    const d = deps({ estadoInstancia: vi.fn(async () => 'open') })
    await tratarUpdate(update('/desconectar'), d)
    expect(d.desconectar).not.toHaveBeenCalled()
    expect(d.responder.mock.calls[0][0]).toContain('/desconectar_confirmar')
    expect(d.responder.mock.calls[0][0]).toContain('DESLIGA')
  })

  it('pedido + confirmação: desconecta uma vez e manda usar /qr', async () => {
    const d = deps()
    await tratarUpdate(update('/desconectar'), d)
    await tratarUpdate(update('/desconectar_confirmar'), d)
    await tratarUpdate(update('/desconectar_confirmar'), d)
    expect(d.desconectar).toHaveBeenCalledTimes(1)
    expect(d.responder.mock.calls[1][0]).toContain('/qr')
  })

  it('a confirmação do /reiniciar não autoriza desconectar, e vice-versa', async () => {
    const d = deps()
    await tratarUpdate(update('/reiniciar'), d)
    await tratarUpdate(update('/desconectar_confirmar'), d)
    expect(d.desconectar).not.toHaveBeenCalled()

    zerarEstadoComandos()
    await tratarUpdate(update('/desconectar'), d)
    await tratarUpdate(update('/reiniciar_confirmar'), d)
    expect(d.reiniciar).not.toHaveBeenCalled()
  })

  it('falha na Evolution volta como motivo', async () => {
    const d = deps({ desconectar: vi.fn(async () => ({ ok: false as const, motivo: 'HTTP 500' })) })
    await tratarUpdate(update('/desconectar'), d)
    await tratarUpdate(update('/desconectar_confirmar'), d)
    expect(d.responder.mock.calls[1][0]).toContain('HTTP 500')
  })

  it('estranho não consegue desconectar', async () => {
    const d = deps()
    const estranho = { from: { id: 999 }, chat: { id: 999, type: 'private' } }
    await tratarUpdate(update('/desconectar', estranho), d)
    await tratarUpdate(update('/desconectar_confirmar', estranho), d)
    expect(d.desconectar).not.toHaveBeenCalled()
  })
})
