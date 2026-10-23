import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

import { fake } from './fake-supabase'
import { jaTemLaudo } from '@/lib/laudo-duplicado'

// Regra 8.1 de docs/REGRAS_DE_NEGOCIO.md

beforeEach(() => fake.reset())

describe('jaTemLaudo', () => {
  it('sem tipo informado: qualquer laudo já bloqueia', async () => {
    fake.tabelas.laudos = [{ id: 1 }]
    expect(await jaTemLaudo(10)).toBe(true)
    fake.tabelas.laudos = []
    expect(await jaTemLaudo(10)).toBe(false)
  })

  it('libera o laudo do exame que ainda falta', async () => {
    fake.tabelas.laudos = []
    fake.tabelas.agendamento_exames = [{ id: 1 }]
    expect(await jaTemLaudo(10, 'Teste Rápido')).toBe(false)
  })

  it('bloqueia quando os laudos do tipo alcançam os exames do tipo', async () => {
    fake.tabelas.laudos = [{ id: 1 }]
    fake.tabelas.agendamento_exames = [{ id: 1 }]
    expect(await jaTemLaudo(10, 'Hemogasometria')).toBe(true)
  })

  it('dois exames do mesmo tipo aceitam dois laudos', async () => {
    fake.tabelas.laudos = [{ id: 1 }]
    fake.tabelas.agendamento_exames = [{ id: 1 }, { id: 2 }]
    expect(await jaTemLaudo(10, 'Raio-X')).toBe(false)
  })

  it('agendamento antigo sem linhas de exame conta como 1 exame', async () => {
    fake.tabelas.laudos = [{ id: 1 }]
    fake.tabelas.agendamento_exames = []
    expect(await jaTemLaudo(10, 'Ultrassom')).toBe(true)
  })
})
