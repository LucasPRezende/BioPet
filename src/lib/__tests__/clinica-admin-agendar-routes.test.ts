import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let clinicaCookie: string | undefined = 'clinica-tok'
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'clinica_session' && clinicaCookie ? { value: clinicaCookie } : undefined),
  }),
}))

let sessaoClinica: { clinicaId: number; primeiraSenha: boolean } | null = { clinicaId: 10, primeiraSenha: false }
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async () => sessaoClinica,
}))

let sessaoSys: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessaoSys,
}))

vi.mock('@/lib/evolution', () => ({
  sendWhatsAppText: vi.fn(async () => true),
}))
vi.mock('@/lib/mp-preference', () => ({
  gerarPreferenciaMp: vi.fn(async () => ({ init_point: 'https://mp/pref', preference_id: 'pref-1' })),
  expirarPreferenciaMp: vi.fn(async () => {}),
}))
vi.mock('@/lib/pix-token', () => ({
  gerarPixToken: () => 'pix-tok-123',
}))

import { fake } from './fake-supabase'
import { POST as CLINICA_POST } from '@/app/api/clinica/agendamentos/route'
import { POST as ADMIN_AGENDAR } from '@/app/api/admin/agendar/route'

const SEG = '2026-10-19' // segunda-feira

const postClinica = (body: Record<string, unknown>) =>
  new NextRequest('http://localhost/api/clinica/agendamentos', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      telefone: '24999990000',
      tutor_nome: 'Maria',
      pet_nome: 'Rex',
      pet_especie: 'Canina',
      data_hora: `${SEG}T10:00:00`,
      pagamento_responsavel: 'tutor',
      forma_pagamento: 'pix',
      entrega_pagamento: 'link',
      ...body,
    }),
  })

const postAdmin = (body: Record<string, unknown>) =>
  new NextRequest('http://localhost/api/admin/agendar', {
    method: 'POST',
    headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
    body: JSON.stringify({
      telefone: '24999990000',
      tutor_nome: 'Maria',
      pet_nome: 'Rex',
      pet_especie: 'Canina',
      data_hora: `${SEG}T10:00:00`,
      pagamento_responsavel: 'tutor',
      forma_pagamento: 'pix',
      entrega_pagamento: 'presencial',
      notificar: false,
      ...body,
    }),
  })

beforeEach(() => {
  fake.reset()
  clinicaCookie = 'clinica-tok'
  sessaoClinica = { clinicaId: 10, primeiraSenha: false }
  sessaoSys = { userId: 1, role: 'admin' }

  fake.tabelas.clinicas = [{ id: 10, nome: 'Clínica Parceira A', telefone: '2433334444' }]
  fake.tabelas.clinica_exames_permitidos = [
    { clinica_id: 10, tipo_exame: 'Ultrassom Abdominal' },
    { clinica_id: 10, tipo_exame: 'Bioquímica' },
    { clinica_id: 10, tipo_exame: 'Teste Rápido' },
  ]
  fake.tabelas.comissoes_exame = [
    {
      tipo_exame: 'Ultrassom Abdominal',
      duracao_minutos: 60,
      varia_por_horario: true,
      preco_pix_comercial: 180,
      preco_cartao_comercial: 190,
      preco_pix_fora_horario: 240,
      preco_cartao_fora_horario: 250,
    },
    {
      tipo_exame: 'Bioquímica',
      duracao_minutos: 15,
      varia_por_horario: false,
      preco_pix_comercial: 0,
      preco_cartao_comercial: 0,
      preco_pix_fora_horario: null,
      preco_cartao_fora_horario: null,
    },
    {
      tipo_exame: 'Teste Rápido',
      duracao_minutos: 15,
      varia_por_horario: false,
      preco_pix_comercial: 0,
      preco_cartao_comercial: 0,
      preco_pix_fora_horario: null,
      preco_cartao_fora_horario: null,
    },
  ]
  fake.tabelas.bioquimica_exames = [
    { id: 1, preco_pix: 30, preco_cartao: 35, comissao: 5, ativo: true },
  ]
  fake.tabelas.testes_rapidos = [
    { id: 2, preco_pix: 120, preco_cartao: 135, comissao: 25, ativo: true },
  ]
})

describe('POST /api/clinica/agendamentos — blindagem contra manipulação pelo cliente', () => {
  it('recusa sem sessão de clínica (401) e recusa gratuidade (403)', async () => {
    sessaoClinica = null
    expect((await CLINICA_POST(postClinica({ exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 180 }] }))).status).toBe(401)

    sessaoClinica = { clinicaId: 10, primeiraSenha: false }
    const resGrat = await CLINICA_POST(postClinica({
      forma_pagamento: 'gratuito',
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 0 }],
    }))
    expect(resGrat.status).toBe(403)
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)
  })

  it('bloqueia desconto positivo ou negativo enviado pela clínica (403)', async () => {
    for (const desconto of [180, -50]) {
      const res = await CLINICA_POST(postClinica({
        exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 0, desconto }],
      }))
      expect(res.status).toBe(403)
    }
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)
  })

  it('bloqueia exame não permitido para a clínica (403)', async () => {
    const res = await CLINICA_POST(postClinica({
      exames: [{ tipo_exame: 'Raio-X', duracao_minutos: 30, valor: 150 }],
    }))
    expect(res.status).toBe(403)
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)
  })

  it('bloqueia veterinario_id pertencente a outra clínica (IDOR 403)', async () => {
    fake.tabelas.veterinarios = [{ id: 99, nome: 'Dr. Concorrente', clinica_id: 999 }]
    const res = await CLINICA_POST(postClinica({
      veterinario_id: 99,
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 180 }],
    }))
    expect(res.status).toBe(403)
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)
    expect(fake.insertsEm('tutores')).toHaveLength(0)
  })

  it('ignora duracao_minutos=1 do cliente: aplica 60 min da tabela, barra conflito e cobra especial às 16:30', async () => {
    // Existe agendamento às 10:30: com 1 min passaria, mas com os 60 min reais dá conflito (409)
    fake.tabelas.agendamentos = [{ id: 77, data_hora: `${SEG}T10:30:00`, duracao_minutos: 30, encaixe: false }]
    const rConflito = await CLINICA_POST(postClinica({
      data_hora: `${SEG}T10:00:00`,
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 1, valor: 1 }],
    }))
    expect(rConflito.status).toBe(409)

    // Sem conflito às 16:30: 16:30 + 60 min passa das 17:00 → vira horário especial (R$ 240, não R$ 180)
    fake.tabelas.agendamentos = []
    const rOk = await CLINICA_POST(postClinica({
      data_hora: `${SEG}T16:30:00`,
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 1, valor: 1 }],
    }))
    expect(rOk.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({
      duracao_minutos: 60,
      valor: 240,
    })
    expect(fake.insertsEm('agendamento_exames')[0]).toMatchObject({
      duracao_minutos: 60,
      valor: 240,
      horario_especial: true,
    })
  })

  it('ignora valor_pix adulterado (0.01) em Bioquímica/Teste Rápido e exige itens quando agrupador é escolhido', async () => {
    // Sem sub-itens → 400
    const rVazio = await CLINICA_POST(postClinica({
      exames: [{ tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 0 }],
      testes_rapidos_selecionados: [],
    }))
    expect(rVazio.status).toBe(400)

    // Sub-item inativo → 400
    fake.tabelas.testes_rapidos = [{ id: 2, preco_pix: 120, preco_cartao: 135, comissao: 25, ativo: false }]
    const rInativo = await CLINICA_POST(postClinica({
      exames: [{ tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 0 }],
      testes_rapidos_selecionados: [{ teste_rapido_id: 2, valor_pix: 0.01, valor_cartao: 0.01 }],
    }))
    expect(rInativo.status).toBe(400)

    // Ativo + pagamento pela clínica: usa R$ 120 − R$ 25 = R$ 95 do banco (ignora 0.01)
    fake.tabelas.testes_rapidos = [{ id: 2, preco_pix: 120, preco_cartao: 135, comissao: 25, ativo: true }]
    const rClinicaPaga = await CLINICA_POST(postClinica({
      pagamento_responsavel: 'clinica',
      exames: [{ tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 0.01 }],
      testes_rapidos_selecionados: [{ teste_rapido_id: 2, valor_pix: 0.01, valor_cartao: 0.01, comissao: 999 }],
    }))
    expect(rClinicaPaga.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ valor: 95, comissao_clinica_id: null })
    expect(fake.insertsEm('agendamento_testes_rapidos')[0]).toMatchObject({
      teste_rapido_id: 2,
      valor_pix: 120,
      valor_cartao: 135,
      comissao: 25,
    })
  })
})

describe('POST /api/admin/agendar — validações de desconto, encaixe e catálogo', () => {
  it('bloqueia desconto negativo (400) mesmo para admin e bloqueia desconto positivo para user (403)', async () => {
    const rNeg = await ADMIN_AGENDAR(postAdmin({
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 180, desconto: -20 }],
    }))
    expect(rNeg.status).toBe(400)

    sessaoSys = { userId: 2, role: 'user' }
    const rUser = await ADMIN_AGENDAR(postAdmin({
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 150, desconto: 30 }],
    }))
    expect(rUser.status).toBe(403)
  })

  it('encaixe grava só o dia (meia-noite), ignora a hora enviada e usa a duração da tabela', async () => {
    // 20h seria horário especial: encaixe não tem horário, então nem a hora
    // nem o preço especial valem — vai o preço comercial da tabela.
    const res = await ADMIN_AGENDAR(postAdmin({
      data_hora: `${SEG}T20:00:00`,
      encaixe: true,
      exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 1, valor: 1 }],
    }))
    expect(res.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({
      data_hora: `${SEG}T00:00:00`,
      encaixe: true,
      duracao_minutos: 60,
      valor: 180,
    })
  })

  it('PCR: preço e comissão vêm de exames_pcr (ignora valor adulterado), ID inexistente → 400, sem item → 400', async () => {
    fake.tabelas.comissoes_exame.push({
      tipo_exame: 'PCR', duracao_minutos: 15, varia_por_horario: false,
      preco_pix_comercial: 0, preco_cartao_comercial: 0, preco_pix_fora_horario: null, preco_cartao_fora_horario: null,
    })
    fake.tabelas.exames_pcr = [{ id: 7, preco_pix: 200, preco_cartao: 220, comissao: 30, ativo: true }]

    const rVazio = await ADMIN_AGENDAR(postAdmin({
      exames: [{ tipo_exame: 'PCR', duracao_minutos: 15, valor: 0 }],
      pcr_selecionados: [],
    }))
    expect(rVazio.status).toBe(400)

    const rInexistente = await ADMIN_AGENDAR(postAdmin({
      exames: [{ tipo_exame: 'PCR', duracao_minutos: 15, valor: 0 }],
      pcr_selecionados: [{ pcr_id: 999, valor_pix: 1, valor_cartao: 1 }],
    }))
    expect(rInexistente.status).toBe(400)
    expect(fake.insertsEm('agendamentos')).toHaveLength(0)

    const rOk = await ADMIN_AGENDAR(postAdmin({
      exames: [{ tipo_exame: 'PCR', duracao_minutos: 15, valor: 0.01 }],
      pcr_selecionados: [{ pcr_id: 7, valor_pix: 0.01, valor_cartao: 0.01, comissao: 999 }],
    }))
    expect(rOk.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ valor: 200 })
    expect(fake.insertsEm('agendamento_pcr')[0]).toMatchObject({
      pcr_id: 7, valor_pix: 200, valor_cartao: 220, comissao: 30,
    })
  })

  it('gratuito (admin): comissão dos sub-exames zerada, preço de catálogo gravado', async () => {
    const res = await ADMIN_AGENDAR(postAdmin({
      forma_pagamento: 'gratuito',
      exames: [{ tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 0 }],
      testes_rapidos_selecionados: [{ teste_rapido_id: 2, valor_pix: 1, valor_cartao: 1 }],
    }))
    expect(res.status).toBe(201)
    expect(fake.insertsEm('agendamento_testes_rapidos')[0]).toMatchObject({
      teste_rapido_id: 2, valor_pix: 120, valor_cartao: 135, comissao: 0,
    })
  })
})
