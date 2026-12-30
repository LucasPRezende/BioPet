import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('../../../__tests__/fake-supabase')).modulo)
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))

import { fake } from '../../../__tests__/fake-supabase'
import { executarTool } from '@/lib/agente/orquestrador'
import { podeCancelar, podeTrocarData } from '@/lib/agente/pode-alterar'
import { POST as CADASTRAR_PET } from '@/app/api/agente/cadastrar-pet/route'
import { POST as AGENDAR } from '@/app/api/agente/agendar/route'
import { PATCH as CANCELAR } from '@/app/api/agente/cancelar/route'
import { PATCH as REMARCAR } from '@/app/api/agente/remarcar/route'

const TEL = '5524999990000'
const req = (body: unknown, metodo = 'POST') =>
  new NextRequest('http://localhost/x?id=5', { method: metodo, body: JSON.stringify(body) })

beforeEach(() => fake.reset())
afterEach(() => vi.unstubAllGlobals())

describe('o dono é o tutor do telefone, não o tutor_id da IA (regra 11.24)', () => {
  it('cadastrar_pet grava no tutor da conversa mesmo com tutor_id de outra pessoa', async () => {
    fake.tabelas.tutores = [{ id: 1 }]
    expect((await CADASTRAR_PET(req({ telefone: TEL, tutor_id: 999, nome: 'Rex' }))).status).toBe(201)
    expect(fake.insertsEm('pets')[0]).toMatchObject({ tutor_id: 1, nome: 'Rex' })
  })

  it('agendar grava no tutor da conversa mesmo com tutor_id de outra pessoa', async () => {
    fake.tabelas.tutores = [{ id: 1 }]
    fake.tabelas.pets = [{ id: 7 }]
    fake.tabelas.comissoes_exame = [{ tipo_exame: 'Ultrassom', duracao_minutos: 30, preco_pix_comercial: 100 }]
    const r = await AGENDAR(req({ telefone: TEL, tutor_id: 999, pet_id: 7, tipo_exame: 'Ultrassom', data_hora: '2026-10-19T10:00' }))
    expect(r.status).toBe(201)
    expect(fake.insertsEm('agendamentos')[0]).toMatchObject({ tutor_id: 1, pet_id: 7 })
  })

  it.each([['cadastrar_pet', CADASTRAR_PET], ['agendar', AGENDAR]])('%s: sem telefone ou sem cadastro não grava nada', async (_n, rota) => {
    const corpo = { tutor_id: 999, pet_id: 7, nome: 'Rex', tipo_exame: 'Ultrassom', data_hora: '2026-10-19T10:00' }
    expect((await rota(req(corpo))).status).toBe(400)
    expect((await rota(req({ ...corpo, telefone: TEL }))).status).toBe(422)
    fake.erros.tutores = 'fora do ar'
    expect((await rota(req({ ...corpo, telefone: TEL }))).status).toBe(500)
    expect(fake.inserts).toHaveLength(0)
  })

  it.each(['cadastrar_pet', 'agendar'])('%s: o telefone enviado é o da conversa, nunca o que a IA escreveu', async tool => {
    const f = vi.fn(async (..._a: [string, RequestInit]) => Response.json({ id: 1 }))
    vi.stubGlobal('fetch', f)
    await executarTool(tool, { tutor_id: 999, pet_id: 1, nome: 'Rex', telefone: '5511000000000' }, TEL)
    expect(JSON.parse(String(f.mock.calls[0][1].body)).telefone).toBe(TEL)
  })
})

describe('até quando a IA pode cancelar ou trocar a data (regras 11.25 e 11.26)', () => {
  const AGORA = '2026-12-30T10:00:00'
  it.each([
    ['agendado',       '2026-12-30T10:30:00', true,  true],
    ['pendente',       '2027-01-05T09:00:00', true,  true],
    ['agendado',       '2026-12-30T10:00:00', false, true],  // começou agora; atrasado ainda remarca
    ['agendado',       '2026-12-29T10:00:00', false, true],
    ['agendado',       '2026-12-30T00:00:00', true,  true],  // encaixe de hoje
    ['agendado',       '2026-12-29T00:00:00', false, true],  // encaixe de ontem
    ['em atendimento', '2026-12-30T10:30:00', false, false],
    ['concluído',      '2026-12-29T10:00:00', false, false],
    ['concluído',      '2027-01-05T09:00:00', false, true],  // pago antes do exame
    ['faltou',         '2026-12-29T10:00:00', false, false],
  ])('%s em %s: cancela=%s, troca data=%s', (status, data, cancela, troca) => {
    expect(podeCancelar(status, data, AGORA)).toBe(cancela)
    expect(podeTrocarData(status, data, AGORA)).toBe(troca)
  })

  const ag = (p: Record<string, unknown>) => {
    fake.tabelas.agendamentos = [{
      id: 5, status: 'agendado', data_hora: '2030-10-21T10:00:00', status_pagamento: 'pago',
      forma_pagamento: 'pix', tutores: { nome: 'Ana', telefone: TEL }, ...p,
    }]
  }

  it.each([
    { status: 'concluído', data_hora: '2026-01-05T10:00:00' },
    { status: 'em atendimento' },
    { status: 'agendado', data_hora: '2026-01-05T10:00:00' },
  ])('exame já feito ou começado (%o) vai para atendente, sem estorno', async extra => {
    ag(extra)
    const r = await CANCELAR(req({ telefone: TEL }, 'PATCH'))
    expect(r.status).toBe(422)
    expect((await r.json()).error).toBe('precisa_atendente')
    expect(fake.updates).toHaveLength(0)
    expect(fake.inserts).toHaveLength(0)
  })

  it('exame futuro pago continua cancelável e vira estorno pendente', async () => {
    ag({})
    expect((await CANCELAR(req({ telefone: TEL }, 'PATCH'))).status).toBe(200)
    expect(fake.updatesDe('agendamentos')[0]).toEqual({ status: 'cancelado', status_pagamento: 'estorno_pendente' })
  })

  it('remarcar exame já realizado vai para atendente', async () => {
    ag({ status: 'concluído', data_hora: '2026-01-05T10:00:00' })
    const r = await REMARCAR(req({ telefone: TEL, nova_data_hora: '2030-10-22T10:00:00' }, 'PATCH'))
    expect(r.status).toBe(422)
    expect(fake.updates).toHaveLength(0)
  })
})
