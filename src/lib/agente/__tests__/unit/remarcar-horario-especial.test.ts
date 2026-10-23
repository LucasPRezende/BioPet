import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('../../../__tests__/fake-supabase')).modulo)
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))
vi.mock('@/lib/mp-preference', () => ({
  gerarPreferenciaMp: async () => ({ init_point: 'https://mp' }),
  expirarPreferenciaMp: async () => {},
}))

import { fake } from '../../../__tests__/fake-supabase'
import { PATCH as REMARCAR } from '@/app/api/agente/remarcar/route'

// Regra 11.6 de docs/REGRAS_DE_NEGOCIO.md: a IA não remarca para horário
// especial (fim de semana, feriado, antes da abertura ou terminando depois do
// fechamento) — vai para atendente, igual ao agendar.

const TEL = '24999990000'

const remarcar = (body: Record<string, unknown>) =>
  REMARCAR(new NextRequest('http://localhost/api/agente/remarcar?id=5', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ telefone: TEL, ...body }),
  }))

const agendamentoAtual = (extra: Record<string, unknown> = {}) => ({
  id: 5, data_hora: '2026-10-20T10:00:00', duracao_minutos: 30, status: 'agendado',
  forma_pagamento: 'pix', encaixe: false, valor: 180, entrega_pagamento: 'link',
  pagamento_responsavel: 'tutor', status_pagamento: 'pendente',
  mp_preference_id: null, mp_init_point: null, pix_token: null, observacoes: null,
  tutores: { telefone: TEL, nome: 'Ana' },
  ...extra,
})

beforeEach(() => {
  fake.reset()
  fake.tabelas.agendamentos = [agendamentoAtual()]
})

async function esperaAtendente(r: Response) {
  expect(r.status).toBe(422)
  const corpo = await r.json()
  expect(corpo.error).toBe('precisa_atendente')
  expect(corpo.mensagem).toMatch(/Horário especial/)
  expect(fake.updatesDe('agendamentos')).toHaveLength(0)
}

describe('agente/remarcar — horário especial vai para atendente', () => {
  it('sábado', async () => {
    await esperaAtendente(await remarcar({ nova_data_hora: '2026-10-17T10:00' }))
  })

  it('feriado em dia de semana', async () => {
    fake.tabelas.feriados = [{ data: '2026-10-19' }]
    await esperaAtendente(await remarcar({ nova_data_hora: '2026-10-19T10:00' }))
  })

  it('antes da abertura', async () => {
    await esperaAtendente(await remarcar({ nova_data_hora: '2026-10-19T07:30' }))
  })

  it('terminando depois do fechamento, pela duração gravada do agendamento', async () => {
    fake.tabelas.agendamentos = [agendamentoAtual({ duracao_minutos: 60 })]
    await esperaAtendente(await remarcar({ nova_data_hora: '2026-10-19T16:30' }))
  })

  it('respeita o horário comercial configurado', async () => {
    fake.tabelas.system_config = [
      { key: 'horario_especial_inicio', value: '07:00' },
      { key: 'horario_especial_fim', value: '18:00' },
    ]
    const r = await remarcar({ nova_data_hora: '2026-10-19T07:30' })
    expect(r.status).toBe(200)
  })
})

describe('agente/remarcar — horário comercial segue normal', () => {
  it('dia útil dentro do comercial remarca', async () => {
    const r = await remarcar({ nova_data_hora: '2026-10-19T10:00' })
    expect(r.status).toBe(200)
    expect(fake.updatesDe('agendamentos')[0]).toMatchObject({ data_hora: '2026-10-19T10:00' })
  })

  it('termina exatamente no fechamento: ainda é comercial', async () => {
    const r = await remarcar({ nova_data_hora: '2026-10-19T16:30' })
    expect(r.status).toBe(200)
  })

  it('sem trocar a data, não bloqueia (ex.: só mudar a forma de pagamento de um sábado já marcado pela equipe)', async () => {
    fake.tabelas.agendamentos = [agendamentoAtual({ data_hora: '2026-10-17T10:00:00' })]
    const r = await remarcar({ nova_forma_pagamento: 'cartao' })
    expect(r.status).toBe(200)
  })
})

// Preço ao remarcar (regra 11.6): mesma função da edição pela equipe.
describe('agente/remarcar — preço depois de remarcar', () => {
  const remarcarParaSegunda = () => remarcar({ nova_data_hora: '2026-10-19T10:00' })

  it('bioquímica mantém a soma dos itens escolhidos (antes zerava)', async () => {
    fake.tabelas.agendamento_exames = [{ id: 1, tipo_exame: 'Bioquímica', duracao_minutos: 10, valor: 55, desconto: 0, descricao: null }]
    fake.tabelas.agendamento_bioquimica = [
      { bioquimica_exame_id: 1, valor_pix: 30, valor_cartao: 35, comissao: 5 },
      { bioquimica_exame_id: 2, valor_pix: 25, valor_cartao: 28, comissao: 5 },
    ]
    expect((await remarcarParaSegunda()).status).toBe(200)
    expect(fake.updatesDe('agendamento_exames')).toEqual([{ valor: 55, desconto: 0, horario_especial: false }])
  })

  it('teste rápido mantém a soma dos testes escolhidos (antes zerava)', async () => {
    fake.tabelas.agendamento_exames = [{ id: 1, tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 100, desconto: 0, descricao: null }]
    fake.tabelas.agendamento_testes_rapidos = [{ teste_rapido_id: 1, valor_pix: 100, valor_cartao: 110, comissao: 20 }]
    expect((await remarcarParaSegunda()).status).toBe(200)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 100 })
  })

  it('revisão mantém o preço gravado (antes virava o preço cheio do exame)', async () => {
    fake.tabelas.agendamentos = [agendamentoAtual({ is_revisao: true, forma_pagamento: 'gratuito', valor: null })]
    fake.tabelas.agendamento_exames = [{ id: 1, tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 0, desconto: 0, descricao: null }]
    fake.tabelas.comissoes_exame = [{
      tipo_exame: 'Ultrassom Abdominal', varia_por_horario: false,
      preco_pix_comercial: 180, preco_cartao_comercial: 190,
      preco_pix_fora_horario: null, preco_cartao_fora_horario: null,
    }]
    const r = await remarcarParaSegunda()
    expect(r.status).toBe(200)
    expect(fake.updatesDe('agendamento_exames')).toHaveLength(0)
    expect(await r.json()).not.toHaveProperty('valor_total')
  })

  it('exame comum continua sendo recalculado pela tabela', async () => {
    fake.tabelas.agendamento_exames = [{ id: 1, tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 1, desconto: 0, descricao: null }]
    fake.tabelas.comissoes_exame = [{
      tipo_exame: 'Ultrassom Abdominal', varia_por_horario: false,
      preco_pix_comercial: 180, preco_cartao_comercial: 190,
      preco_pix_fora_horario: null, preco_cartao_fora_horario: null,
    }]
    expect((await remarcarParaSegunda()).status).toBe(200)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 180 })
  })
})
