import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', async () => (await import('../../../__tests__/fake-supabase')).modulo)

import { fake } from '../../../__tests__/fake-supabase'
import { buscarRevisoesDisponiveis } from '@/lib/agente/revisoes-disponiveis'

// data_hora naive (sem fuso), N dias atrás/à frente de hoje, às 10h.
function diasAtras(n: number): string {
  const d = new Date(Date.now() - n * 86_400_000)
  return `${d.toISOString().slice(0, 10)}T10:00:00`
}

// O fake ignora filtros: a tabela agendamentos responde às duas consultas
// (originais e revisões ativas). A revisão fica no futuro para não virar
// "original elegível" no teste.
describe('buscarRevisoesDisponiveis — uma revisão por exame revisável', () => {
  beforeEach(() => {
    fake.reset()
    fake.tabelas.revisao_config = [
      { tipo_exame: 'Ultrassom Abdominal Total', prazo_dias: 30, max_revisoes: 1 },
      { tipo_exame: 'Ecocardiograma', prazo_dias: 30, max_revisoes: 1 },
    ]
    fake.tabelas.feriados = []
    fake.tabelas.system_config = []
  })

  it('agendamento combinado: só os exames revisáveis viram itens (Raio-X nunca)', async () => {
    fake.tabelas.agendamentos = [
      { id: 10, tipo_exame: 'Raio-X, Ultrassom Abdominal Total, Ecocardiograma', data_hora: diasAtras(5), status: 'concluído', pets: { nome: 'Rex' } },
    ]
    const r = await buscarRevisoesDisponiveis([1])
    expect(r.map(x => x.tipo_exame)).toEqual(['Ultrassom Abdominal Total', 'Ecocardiograma'])
    expect(r.every(x => x.agendamento_original_id === 10)).toBe(true)
  })

  it('limite de revisões é contado por tipo: Eco já revisado não bloqueia o Ultrassom', async () => {
    fake.tabelas.agendamentos = [
      { id: 10, tipo_exame: 'Ultrassom Abdominal Total, Ecocardiograma', data_hora: diasAtras(5), status: 'concluído', pets: { nome: 'Rex' } },
      { id: 11, agendamento_original_id: 10, tipo_exame: 'Ecocardiograma', data_hora: diasAtras(-3), status: 'agendado', pets: { nome: 'Rex' } },
    ]
    const r = await buscarRevisoesDisponiveis([1])
    expect(r.map(x => x.tipo_exame)).toEqual(['Ultrassom Abdominal Total'])
  })

  it('faltou no original: nenhuma revisão', async () => {
    fake.tabelas.agendamentos = [
      { id: 10, tipo_exame: 'Ultrassom Abdominal Total', data_hora: diasAtras(5), status: 'faltou', pets: { nome: 'Rex' } },
    ]
    expect(await buscarRevisoesDisponiveis([1])).toEqual([])
  })
})
