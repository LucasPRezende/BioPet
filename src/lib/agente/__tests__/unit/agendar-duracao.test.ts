import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('../../../__tests__/fake-supabase')).modulo)
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))

import { fake } from '../../../__tests__/fake-supabase'
import { POST as AGENDAR } from '@/app/api/agente/agendar/route'

// Regra 4.C de docs/REGRAS_DE_NEGOCIO.md: a duração do exame vem da tabela,
// nunca da IA. Se a IA errar o tempo, o horário especial e o conflito continuam
// sendo calculados com a duração real.

const SEG = '2026-10-19' // segunda-feira

const agendar = (hora: string, duracaoDaIA: number) =>
  AGENDAR(new NextRequest('http://localhost/api/agente/agendar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      telefone: '5524999990000', pet_id: 1, data_hora: `${SEG}T${hora}`, forma_pagamento: 'pix',
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: duracaoDaIA }],
    }),
  }))

beforeEach(() => {
  fake.reset()
  fake.tabelas.tutores = [{ id: 1 }]
  fake.tabelas.pets = [{ id: 1 }]
  fake.tabelas.comissoes_exame = [{
    tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 60, varia_por_horario: true,
    preco_pix_comercial: 180, preco_cartao_comercial: 190,
    preco_pix_fora_horario: 240, preco_cartao_fora_horario: 250,
  }]
})

describe('agente/agendar — duração pela tabela', () => {
  it('IA diz 15 min às 16:30, mas o exame dura 60 e passa das 17h → atendente', async () => {
    const r = await agendar('16:30', 15)
    expect(r.status).toBe(422)
    expect((await r.json()).mensagem).toMatch(/Horário especial/)
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)
  })

  it('IA exagera a duração (180 min) às 15:00: vale a tabela, termina 16:00 e agenda', async () => {
    const r = await agendar('15:00', 180)
    expect(r.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ duracao_minutos: 60 })
    expect(fake.insertsEm('agendamento_exames')[0]).toMatchObject({ duracao_minutos: 60, valor: 180, horario_especial: false })
  })

  it('conflito também usa a duração da tabela', async () => {
    // Já existe exame às 10:45. Com os 30 min da IA terminaria 10:30 (livre);
    // com os 60 min reais termina 11:00 e bate.
    fake.tabelas.agendamentos = [{ id: 7, data_hora: `${SEG}T10:45:00`, duracao_minutos: 30, encaixe: false }]
    const r = await agendar('10:00', 30)
    expect(r.status).toBe(409)
  })

  it('exame sem duração cadastrada usa 30 min', async () => {
    fake.tabelas.comissoes_exame = [{ ...fake.tabelas.comissoes_exame[0], duracao_minutos: null }]
    const r = await agendar('16:30', 90)
    expect(r.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ duracao_minutos: 30 })
  })
})
