import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', async () => (await import('../../../__tests__/fake-supabase')).modulo)

import { fake } from '../../../__tests__/fake-supabase'
import { montarInfoClienteNovo } from '@/lib/agente/revisoes-disponiveis'

const diasAtras = (n: number) => `${new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)}T10:00:00`

describe('montarInfoClienteNovo — primeira mensagem x seguintes', () => {
  beforeEach(() => {
    fake.reset()
    fake.tabelas.tutores = [{ id: 1, nome: 'Viviane Veloso' }]
    fake.tabelas.pets = [{ id: 7, nome: 'Eskimó', falecido: false }]
    fake.tabelas.revisao_config = [{ tipo_exame: 'Ultrassom Abdominal Total', prazo_dias: 30, max_revisoes: 1 }]
    fake.tabelas.feriados = []
    fake.tabelas.system_config = []
    fake.tabelas.agendamentos = [
      { id: 10, tipo_exame: 'Ultrassom Abdominal Total', data_hora: diasAtras(3), status: 'concluído', pets: { nome: 'Eskimó' } },
    ]
  })

  it('primeira: nome, pet, manda cumprimentar e oferecer a revisão', async () => {
    const t = (await montarInfoClienteNovo('5524981037383', { primeira: true }))!
    expect(t).toContain('Viviane Veloso')
    expect(t).toContain('Eskimó')
    expect(t).toContain('Cumprimente pelo nome')
    expect(t).toMatch(/mencione na sua primeira resposta/)
  })

  it('seguintes: mantém a identificação, proíbe se desculpar e NÃO manda reoferecer a revisão', async () => {
    const t = (await montarInfoClienteNovo('5524981037383', { primeira: false }))!
    expect(t).toContain('Viviane Veloso')
    expect(t).toContain('nunca peça desculpa')
    expect(t).not.toContain('Cumprimente pelo nome')
    expect(t).toContain('NÃO ofereça de novo')
    expect(t).not.toMatch(/mencione na sua primeira resposta/)
    expect(t).toContain('agendamento_original_id=10') // os dados seguem disponíveis se o cliente pedir
  })
})
