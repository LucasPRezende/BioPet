import { describe, it, expect, beforeEach } from 'vitest'
import {
  decidirVigia,
  aplicarDecisao,
  lerEstadoVigia,
  type EstadoVigia,
} from '@/lib/agente/vigia'

/**
 * Queda da instância (`close`) avisa a QUALQUER hora — madrugada e domingo
 * incluídos. Caso real de 18/11/2026: a instância caiu às 04h59 e o aviso só
 * saiu às 08h, quando o expediente começou.
 */

const MADRUGADA = new Date('2026-11-18T08:00:00Z') // 05:00 BRT, quarta
const DOMINGO = new Date('2026-11-08T15:00:00Z') // 12:00 BRT, domingo
const QUARTA_12H = new Date('2026-11-04T15:00:00Z')
const depois = (d: Date, m: number) => new Date(d.getTime() + m * 60_000)

function estado(parcial: Partial<EstadoVigia> = {}): EstadoVigia {
  return {
    ultimoWebhookEm: null,
    iniciouEm: new Date('2026-11-01T00:00:00Z'),
    alertaAbertoEm: null,
    ultimoAvisoEm: null,
    ...parcial,
  }
}

describe('queda da instância fora do expediente', () => {
  it('madrugada: instância close avisa na hora', () => {
    const d = decidirVigia({ agora: MADRUGADA, estado: estado(), estadoInstancia: 'close' })
    expect(d.acao).toBe('alertar')
    if (d.acao === 'alertar') {
      expect(d.queda).toBe(true)
      expect(d.mensagem).toContain('close')
    }
  })

  it('domingo: instância close também avisa', () => {
    expect(decidirVigia({ agora: DOMINGO, estado: estado(), estadoInstancia: 'close' }).acao).toBe('alertar')
  })

  it('a mensagem de queda ensina os comandos do Telegram', () => {
    const d = decidirVigia({ agora: MADRUGADA, estado: estado(), estadoInstancia: 'close' })
    if (d.acao !== 'alertar') throw new Error('deveria alertar')
    expect(d.mensagem).toContain('/qr')
    expect(d.mensagem).toContain('/codigo')
    expect(d.mensagem).toContain('/reiniciar')
  })

  it('madrugada com instância open e silêncio: continua sem acordar ninguém', () => {
    const e = estado({ ultimoWebhookEm: depois(MADRUGADA, -600) })
    expect(decidirVigia({ agora: MADRUGADA, estado: e, estadoInstancia: 'open' }).acao).toBe('nada')
  })

  it('"connecting" e "não consegui consultar" de madrugada não acordam (podem ser passageiros)', () => {
    expect(decidirVigia({ agora: MADRUGADA, estado: estado(), estadoInstancia: 'connecting' }).acao).toBe('nada')
    expect(decidirVigia({ agora: MADRUGADA, estado: estado(), estadoInstancia: null }).acao).toBe('nada')
  })

  it('queda persistente de madrugada reavisa a cada hora, não a cada 5 min', () => {
    const aberto = estado({
      alertaAbertoEm: depois(MADRUGADA, -20),
      ultimoAvisoEm: depois(MADRUGADA, -20),
      alertaPorQueda: true,
    })
    expect(decidirVigia({ agora: MADRUGADA, estado: aberto, estadoInstancia: 'close' }).acao).toBe('nada')
    const antigo = estado({
      alertaAbertoEm: depois(MADRUGADA, -90),
      ultimoAvisoEm: depois(MADRUGADA, -61),
      alertaPorQueda: true,
    })
    expect(decidirVigia({ agora: MADRUGADA, estado: antigo, estadoInstancia: 'close' }).acao).toBe('reavisar')
  })
})

describe('recuperação de uma queda', () => {
  it('instância voltou a open: avisa que reconectou, mesmo sem webhook e fora do horário', () => {
    const e = estado({
      alertaAbertoEm: depois(MADRUGADA, -30),
      ultimoAvisoEm: depois(MADRUGADA, -30),
      alertaPorQueda: true,
    })
    const d = decidirVigia({ agora: MADRUGADA, estado: e, estadoInstancia: 'open' })
    expect(d.acao).toBe('recuperou')
    if (d.acao === 'recuperou') expect(d.mensagem).toContain('reconectou')
  })

  it('ainda em "connecting" depois de um QR: não dá por recuperado', () => {
    const e = estado({
      alertaAbertoEm: depois(MADRUGADA, -30),
      ultimoAvisoEm: depois(MADRUGADA, -30),
      alertaPorQueda: true,
    })
    expect(decidirVigia({ agora: MADRUGADA, estado: e, estadoInstancia: 'connecting' }).acao).not.toBe('recuperou')
  })

  it('alerta aberto por SILÊNCIO (não por queda) continua exigindo webhook para recuperar', () => {
    const e = estado({
      alertaAbertoEm: depois(QUARTA_12H, -40),
      ultimoAvisoEm: depois(QUARTA_12H, -40),
      alertaPorQueda: false,
      ultimoWebhookEm: depois(QUARTA_12H, -90),
    })
    // instância open, mas nenhum webhook depois do alerta: a IA ainda pode estar surda
    expect(decidirVigia({ agora: QUARTA_12H, estado: e, estadoInstancia: 'open' }).acao).not.toBe('recuperou')
  })
})

describe('estado do alerta de queda', () => {
  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).__biopetVigia
  })

  it('aplicarDecisao guarda que o alerta é de queda e limpa ao recuperar', () => {
    aplicarDecisao({ acao: 'alertar', silencioMin: 1, motivos: [], mensagem: 'x', queda: true }, MADRUGADA)
    expect(lerEstadoVigia().alertaPorQueda).toBe(true)
    aplicarDecisao({ acao: 'recuperou', silencioMin: 0, mensagem: 'ok' }, depois(MADRUGADA, 10))
    expect(lerEstadoVigia().alertaPorQueda).toBe(false)
    expect(lerEstadoVigia().alertaAbertoEm).toBeNull()
  })

  it('alerta aberto por silêncio não vira "de queda"', () => {
    aplicarDecisao({ acao: 'alertar', silencioMin: 40, motivos: [], mensagem: 'x' }, QUARTA_12H)
    expect(lerEstadoVigia().alertaPorQueda).toBe(false)
  })
})
