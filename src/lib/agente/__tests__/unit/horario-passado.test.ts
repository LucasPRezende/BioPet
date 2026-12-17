import { describe, it, expect } from 'vitest'
import { horarioDeHojeJaPassou, avisoHorarioPassado } from '@/lib/agente/horario-passado'

// 10/11/2026 16:36 em Brasília = 19:36 UTC.
const AGORA = new Date('2026-11-10T19:36:00Z')

describe('horarioDeHojeJaPassou — pedido de hoje com horário que já ficou para trás', () => {
  // Caso Raiane/Chloe (10/11/2026): escalou "hoje às 16h30" às 16h36.
  it('resumo de hoje com horário que já passou é detectado', () => {
    const r = horarioDeHojeJaPassou(
      'Agendamento de horário ESPECIAL para hoje (10/11/2026) às 16h30. Tutora: Raiane, pet Chloe. Cartão R$ 260.',
      AGORA,
    )
    expect(r).toEqual({ horario: '16h30', agora: '16:36' })
  })

  it('aceita 16:30 e hora cheia (9h)', () => {
    expect(horarioDeHojeJaPassou('Cliente quer hoje às 16:30', AGORA)?.horario).toBe('16h30')
    expect(horarioDeHojeJaPassou('Cliente quer hoje às 9h', AGORA)?.horario).toBe('9h')
  })

  it('horário de hoje que ainda NÃO passou não gera aviso', () => {
    expect(horarioDeHojeJaPassou('Pedido para hoje às 17h30', AGORA)).toBeNull()
    expect(horarioDeHojeJaPassou('Pedido para hoje às 16h45', AGORA)).toBeNull()
  })

  it('sem "hoje" nem a data de hoje não gera aviso (outro dia)', () => {
    expect(horarioDeHojeJaPassou('Pedido para amanhã (11/11) às 9h', AGORA)).toBeNull()
    expect(horarioDeHojeJaPassou('Pedido para quinta às 10h30', AGORA)).toBeNull()
  })

  it('a data de hoje conta como "hoje"', () => {
    expect(horarioDeHojeJaPassou('Agendamento 10/11 às 9h30', AGORA)?.horario).toBe('9h30')
  })

  it('valores em reais e datas não são confundidos com horário', () => {
    expect(horarioDeHojeJaPassou('Hoje: ultrassom R$ 180, nascimento 10/11/2020', AGORA)).toBeNull()
  })

  it('texto vazio ou não string não quebra', () => {
    expect(horarioDeHojeJaPassou(undefined, AGORA)).toBeNull()
    expect(horarioDeHojeJaPassou('', AGORA)).toBeNull()
  })

  it('o aviso manda dizer que passou, reconsultar a agenda e esperar a confirmação', () => {
    const a = avisoHorarioPassado({ horario: '16h30', agora: '16:36' })
    expect(a).toMatch(/16h30/)
    expect(a).toMatch(/16:36/)
    expect(a).toMatch(/JÁ PASSOU/)
    expect(a).toMatch(/horarios_livres/)
    expect(a).toMatch(/AGUARDE a confirmação/)
  })
})
