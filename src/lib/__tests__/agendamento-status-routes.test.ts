import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))
const enviados: { tel: string; texto: string }[] = []
vi.mock('@/lib/evolution', () => ({
  sendWhatsAppText: async (tel: string, texto: string) => { enviados.push({ tel, texto }) },
}))

import { fake } from './fake-supabase'
import { POST as FALTOU } from '@/app/api/admin/agendamentos/[id]/faltou/route'
import { POST as CONFIRMAR_PAGAMENTO } from '@/app/api/admin/agendamentos/[id]/confirmar-pagamento/route'

// Regras 6.8, 6.9, 7.1 e 7.2 de docs/REGRAS_DE_NEGOCIO.md

const req = () =>
  new NextRequest('http://localhost/api/x', {
    method: 'POST',
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: '{}',
  })

const agendamento = (extra: Record<string, unknown> = {}) => ({
  id: 5, status: 'agendado', status_pagamento: 'pendente', forma_pagamento: 'pix',
  tipo_exame: 'Ultrassom Abdominal', data_hora: '2026-10-19T10:00:00', is_revisao: false,
  tutores: { nome: 'Ana', telefone: '24999990000' }, pets: { nome: 'Thor' },
  ...extra,
})

beforeEach(() => {
  fake.reset()
  enviados.length = 0
  sessao = { userId: 1, role: 'admin' }
})

describe('marcar falta', () => {
  const faltou = () => FALTOU(req(), { params: { id: '5' } })

  it('só admin', async () => {
    sessao = { userId: 2, role: 'user' }
    expect((await faltou()).status).toBe(403)
  })

  it.each(['pendente', 'cancelado', 'concluído', 'faltou'])('não marca falta em "%s"', async status => {
    fake.tabelas.agendamentos = [agendamento({ status })]
    expect((await faltou()).status).toBe(400)
    expect(fake.updates).toHaveLength(0)
  })

  it('não pago: pagamento vira cancelado', async () => {
    fake.tabelas.agendamentos = [agendamento()]
    const r = await (await faltou()).json()
    expect(r.status_pagamento).toBe('cancelado')
    expect(fake.updatesDe('agendamentos')[0]).toEqual({ status: 'faltou', status_pagamento: 'cancelado' })
  })

  it('já pago: vira estorno pendente', async () => {
    fake.tabelas.agendamentos = [agendamento({ status_pagamento: 'pago' })]
    expect((await (await faltou()).json()).status_pagamento).toBe('estorno_pendente')
  })

  it('gratuito "pago" não gera estorno', async () => {
    fake.tabelas.agendamentos = [agendamento({ status_pagamento: 'pago', forma_pagamento: 'gratuito' })]
    expect((await (await faltou()).json()).status_pagamento).toBe('cancelado')
  })

  it('faltar na revisão consome o direito e avisa o tutor', async () => {
    fake.tabelas.agendamentos = [agendamento({ is_revisao: true })]
    const r = await (await faltou()).json()
    expect(r.perdeu_revisao).toBe(true)
    expect(enviados[0].texto).toMatch(/direito já foi utilizado/)
  })

  it('faltar no original perde a revisão só se o exame permite revisão, sem falar disso ao tutor', async () => {
    fake.tabelas.agendamentos = [agendamento()]
    fake.tabelas.revisao_config = [{ tipo_exame: 'Ultrassom Abdominal' }]
    let r = await (await faltou()).json()
    expect(r.perdeu_revisao).toBe(true)
    expect(enviados[0].texto).not.toMatch(/direito/)

    fake.tabelas.revisao_config = []
    r = await (await faltou()).json()
    expect(r.perdeu_revisao).toBe(false)
  })
})

describe('confirmar pagamento manual', () => {
  const confirmar = () => CONFIRMAR_PAGAMENTO(req(), { params: Promise.resolve({ id: '5' }) })

  it('só admin', async () => {
    sessao = null
    expect((await confirmar()).status).toBe(403)
  })

  it('só confirma o que está a receber', async () => {
    fake.tabelas.agendamentos = [{ id: 5, status_pagamento: 'pago' }]
    expect((await confirmar()).status).toBe(400)
    fake.tabelas.agendamentos = [{ id: 5, status_pagamento: 'pendente' }]
    expect((await confirmar()).status).toBe(400)
  })

  it('tutor: vira pago e entrega presencial', async () => {
    fake.tabelas.agendamentos = [{ id: 5, status_pagamento: 'a_receber', pagamento_responsavel: 'tutor', mp_preference_id: null }]
    const r = await (await confirmar()).json()
    expect(r.status_pagamento).toBe('pago')
    const upd = fake.updatesDe('agendamentos')[0]
    expect(upd).toMatchObject({ status_pagamento: 'pago', entrega_pagamento: 'presencial', pagamento_confirmado_por: 1 })
    expect(upd).not.toHaveProperty('repasse_confirmado')
  })

  it('clínica: 409, o repasse agora é registrado no Financeiro da clínica (com comprovante)', async () => {
    fake.tabelas.agendamentos = [{ id: 5, status_pagamento: 'a_receber', pagamento_responsavel: 'clinica', mp_preference_id: null }]
    const r = await confirmar()
    expect(r.status).toBe(409)
    expect((await r.json()).error).toMatch(/Financeiro da clínica/)
    expect(fake.updatesDe('agendamentos')).toHaveLength(0)
  })

  it('tinha link de cartão: o link é apagado', async () => {
    const fetchOriginal = globalThis.fetch
    globalThis.fetch = vi.fn(async () => new Response('{}')) as typeof fetch
    try {
      fake.tabelas.agendamentos = [{ id: 5, status_pagamento: 'a_receber', pagamento_responsavel: 'tutor', mp_preference_id: 'pref-1' }]
      await confirmar()
      expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('pref-1'), expect.objectContaining({ method: 'PUT' }))
      expect(fake.updatesDe('agendamentos')[0]).toMatchObject({ mp_preference_id: null, mp_init_point: null })
    } finally {
      globalThis.fetch = fetchOriginal
    }
  })
})
