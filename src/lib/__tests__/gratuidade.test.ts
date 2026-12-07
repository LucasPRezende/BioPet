import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async () => ({ clinicaId: 3 }),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'x' }) }),
}))
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))
vi.mock('@/lib/evolution', () => ({ sendWhatsAppText: async () => {} }))
vi.mock('@/lib/mp-preference', () => ({
  gerarPreferenciaMp: async () => ({ init_point: 'https://mp' }),
  expirarPreferenciaMp: async () => {},
}))

import { fake } from './fake-supabase'
import { ehGratuito, gratuidadeNegada } from '@/lib/gratuidade'
import { POST as ADMIN_AGENDAR } from '@/app/api/admin/agendar/route'
import { POST as CLINICA_AGENDAR } from '@/app/api/clinica/agendamentos/route'
import { POST as REVISAO } from '@/app/api/revisoes/route'
import { POST as AGENTE_AGENDAR } from '@/app/api/agente/agendar/route'
import { POST as AGENTE_REVISAO } from '@/app/api/agente/agendar-revisao/route'

// Regra 4.8 de docs/REGRAS_DE_NEGOCIO.md: gratuidade só admin, no backend.

const req = (body: unknown) =>
  new NextRequest('http://localhost/api/x', {
    method: 'POST',
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const agendamento = {
  telefone: '24999990000', tutor_nome: 'Ana', pet_nome: 'Thor',
  exames: [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 180 }],
  data_hora: '2026-10-19T10:00', forma_pagamento: 'gratuito',
}

beforeEach(() => {
  fake.reset()
  sessao = { userId: 1, role: 'admin' }
})

describe('ehGratuito / gratuidadeNegada', () => {
  it('reconhece gratuito em qualquer caixa', () => {
    expect(ehGratuito('Gratuito ')).toBe(true)
    expect(ehGratuito('pix')).toBe(false)
    expect(ehGratuito(null)).toBe(false)
  })
  it('só nega para quem não é admin', () => {
    expect(gratuidadeNegada('gratuito', 'admin')).toBe(false)
    expect(gratuidadeNegada('gratuito', 'user')).toBe(true)
    expect(gratuidadeNegada('gratuito', undefined)).toBe(true)
    expect(gratuidadeNegada('pix', 'user')).toBe(false)
  })
})

describe('recusa gratuito no backend', () => {
  it('equipe: usuário comum recebe 403 e nada é criado', async () => {
    sessao = { userId: 2, role: 'user' }
    expect((await ADMIN_AGENDAR(req(agendamento))).status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
  })

  it('equipe: admin continua podendo dar gratuito (valor zerado, já pago)', async () => {
    fake.tabelas.comissoes_exame = [{
      tipo_exame: 'Ultrassom Abdominal', varia_por_horario: false,
      preco_pix_comercial: 180, preco_cartao_comercial: 190,
      preco_pix_fora_horario: null, preco_cartao_fora_horario: null,
    }]
    expect((await ADMIN_AGENDAR(req(agendamento))).status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ valor: null, status_pagamento: 'pago' })
    expect(fake.insertsEm('agendamento_exames')[0]).toMatchObject({ valor: 0 })
  })

  it('clínica: 403 e nada é criado', async () => {
    fake.tabelas.clinica_exames_permitidos = [{ id: 1 }]
    expect((await CLINICA_AGENDAR(req(agendamento))).status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
  })

  it('revisão pelo painel: usuário comum não pode pedir gratuito', async () => {
    sessao = { userId: 2, role: 'user' }
    const r = await REVISAO(req({ agendamento_original_id: 1, data_hora: '2026-10-20T10:00', forma_pagamento: 'gratuito' }))
    expect(r.status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
  })

  it('agente: agendamento gratuito vai para atendente', async () => {
    // Pet e exame válidos: sem a trava, este agendamento seria criado com valor 0.
    fake.tabelas.pets = [{ id: 1 }]
    fake.tabelas.comissoes_exame = [{ tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, varia_por_horario: false, preco_pix_comercial: 180 }]
    const r = await AGENTE_AGENDAR(req({
      tutor_id: 1, pet_id: 1, data_hora: '2026-10-19T10:00', forma_pagamento: 'gratuito',
      exames: [{ tipo_exame: 'Ultrassom Abdominal' }],
    }))
    expect(r.status).toBe(422)
    const corpo = await r.json()
    expect(corpo.error).toBe('precisa_atendente')
    expect(corpo.mensagem).toMatch(/gratuito/i)
    expect(fake.inserts).toHaveLength(0)
  })

  it('agente: revisão com forma gratuito vai para atendente', async () => {
    const r = await AGENTE_REVISAO(req({
      agendamento_original_id: 1, data_hora: '2026-10-20T10:00', telefone: '24999990000', forma_pagamento: 'gratuito',
    }))
    expect(r.status).toBe(422)
    expect((await r.json()).mensagem).toMatch(/gratuito/i)
    expect(fake.inserts).toHaveLength(0)
  })
})
