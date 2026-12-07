import { describe, it, expect } from 'vitest'
import { dataHoraDoEncaixe } from '../agendamento-helpers'

/**
 * Regra 5.4 — encaixe é "só o dia, sem horário fixo". O formulário do admin e a
 * remarcação na agenda já mandavam T00:00:00, mas a rota gravava a hora que
 * viesse: um cliente qualquer podia gravar encaixe "às 20h", que aparecia como
 * horário falso na agenda e nas mensagens.
 */
describe('dataHoraDoEncaixe', () => {
  it('descarta a hora e grava a meia-noite do dia', () => {
    expect(dataHoraDoEncaixe('2026-12-07T20:00:00')).toBe('2026-12-07T00:00:00')
    expect(dataHoraDoEncaixe('2026-12-07T08:30')).toBe('2026-12-07T00:00:00')
    expect(dataHoraDoEncaixe('2026-12-07 14:15:00')).toBe('2026-12-07T00:00:00')
  })

  it('mantém o que já vem certo e aceita só a data', () => {
    expect(dataHoraDoEncaixe('2026-12-07T00:00:00')).toBe('2026-12-07T00:00:00')
    expect(dataHoraDoEncaixe('2026-12-07')).toBe('2026-12-07T00:00:00')
  })

  it('não inventa data a partir de lixo', () => {
    expect(dataHoraDoEncaixe('amanhã')).toBe('amanhã')
  })
})
