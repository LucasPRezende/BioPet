import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { configsElegiveis, escolherConfigRevisao, contarRevisoesDoTipo } from '@/lib/revisao-tipos'

const CONFIGS = [
  { tipo_exame: 'Ultrassom Abdominal Total', permite_revisao: true },
  { tipo_exame: 'Ultrassom Gestacional', permite_revisao: true },
  { tipo_exame: 'Raio-X', permite_revisao: false },
]

describe('escolherConfigRevisao', () => {
  it('original "Raio-X + Ultra" revisa só a ultra', () => {
    const r = escolherConfigRevisao('Raio-X, Ultrassom Abdominal Total', CONFIGS)
    expect(r).toEqual({ ok: true, config: CONFIGS[0] })
  })

  it('dois tipos elegíveis: sem escolha usa o primeiro, com escolha usa o pedido', () => {
    const tipo = 'Ultrassom Abdominal Total, Ultrassom Gestacional'
    expect(escolherConfigRevisao(tipo, CONFIGS)).toMatchObject({ ok: true, config: { tipo_exame: 'Ultrassom Abdominal Total' } })
    expect(escolherConfigRevisao(tipo, CONFIGS, 'Ultrassom Gestacional')).toMatchObject({ ok: true, config: { tipo_exame: 'Ultrassom Gestacional' } })
  })

  it('tipo pedido que não está no original → erro', () => {
    const r = escolherConfigRevisao('Raio-X, Ultrassom Abdominal Total', CONFIGS, 'Ultrassom Gestacional')
    expect(r.ok).toBe(false)
  })

  it('tipo pedido que não permite revisão → erro', () => {
    const r = escolherConfigRevisao('Raio-X, Ultrassom Abdominal Total', CONFIGS, 'Raio-X')
    expect(r.ok).toBe(false)
  })

  it('nenhum tipo permite revisão → erro', () => {
    expect(escolherConfigRevisao('Raio-X', CONFIGS).ok).toBe(false)
  })
})

describe('configsElegiveis', () => {
  it('mantém a ordem do agendamento', () => {
    const r = configsElegiveis('Ultrassom Gestacional, Ultrassom Abdominal Total', CONFIGS)
    expect(r.map(c => c.tipo_exame)).toEqual(['Ultrassom Gestacional', 'Ultrassom Abdominal Total'])
  })
})

describe('contarRevisoesDoTipo', () => {
  it('conta por tipo, incluindo linhas antigas combinadas', () => {
    const revs = [
      { tipo_exame: 'Ultrassom Abdominal Total' },
      { tipo_exame: 'Raio-X, Ultrassom Gestacional' },
    ]
    expect(contarRevisoesDoTipo(revs, 'Ultrassom Abdominal Total')).toBe(1)
    expect(contarRevisoesDoTipo(revs, 'Ultrassom Gestacional')).toBe(1)
    expect(contarRevisoesDoTipo(revs, 'Raio-X')).toBe(1)
  })
})
