import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

vi.mock('@/lib/evolution', () => ({
  sendWhatsAppText: vi.fn(async () => true),
}))
vi.mock('@/lib/mp-preference', () => ({
  gerarPreferenciaMp: vi.fn(async () => ({ init_point: 'https://mp/novo' })),
  expirarPreferenciaMp: vi.fn(async () => {}),
}))
vi.mock('@/lib/pix-token', () => ({ gerarPixToken: () => 'tok-pix' }))

import { fake } from './fake-supabase'
import { sendWhatsAppText } from '@/lib/evolution'
import { mesmaDataHoraAgendamento } from '@/lib/agendamento-helpers'
import { PATCH as AG_PATCH } from '@/app/api/agendamentos/[id]/route'

const mkPatch = (body: Record<string, unknown>) =>
  new NextRequest('http://localhost/api/agendamentos/10', {
    method: 'PATCH',
    headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const agBase = (dataHora: string) => ({
  id: 10,
  data_hora: dataHora,
  tipo_exame: 'Ultrassom Abdominal',
  forma_pagamento: 'pix',
  entrega_pagamento: 'presencial',
  pagamento_responsavel: 'tutor',
  valor: 180,
  status_pagamento: 'pago',
  is_revisao: true,
  mp_preference_id: null,
  mp_init_point: null,
  pix_token: null,
  tutores: { nome: 'Ana', telefone: '24999990000' },
  pets: { nome: 'Thor' },
})

beforeEach(() => {
  fake.reset()
  sessao = { userId: 1, role: 'admin' }
  vi.mocked(sendWhatsAppText).mockClear()
})

describe('PATCH /api/agendamentos/[id] — anti-spam de WhatsApp na edição', () => {
  it('mesmaDataHoraAgendamento ignora segundos ao comparar timestamps', () => {
    expect(mesmaDataHoraAgendamento('2026-10-19T14:00:00', '2026-10-19T14:00')).toBe(true)
    expect(mesmaDataHoraAgendamento('2026-10-19T14:00:00', '2026-10-19T15:30:00')).toBe(false)
  })

  it('editar apenas observação (reenviando a mesma data_hora com notificar=true) NÃO dispara WhatsApp', async () => {
    fake.tabelas.agendamentos = [agBase('2026-10-19T14:00:00')]
    fake.tabelas.agendamento_exames = []

    const res = await AG_PATCH(
      mkPatch({
        data_hora: '2026-10-19T14:00:00',
        observacoes: 'Trazer exames anteriores',
        notificar: true,
      }),
      { params: { id: '10' } },
    )
    expect(res.status).toBe(200)
    expect(sendWhatsAppText).not.toHaveBeenCalled()
  })

  it('mudar data_hora com notificar=true dispara WhatsApp; com notificar=false salva em silêncio', async () => {
    fake.tabelas.agendamentos = [agBase('2026-10-19T14:00:00')]
    fake.tabelas.agendamento_exames = []

    const rComAviso = await AG_PATCH(
      mkPatch({ data_hora: '2026-10-20T16:00:00', notificar: true }),
      { params: { id: '10' } },
    )
    expect(rComAviso.status).toBe(200)
    expect(sendWhatsAppText).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendWhatsAppText).mock.calls[0][1]).toMatch(/remarcado/)

    vi.mocked(sendWhatsAppText).mockClear()
    fake.tabelas.agendamentos = [agBase('2026-10-20T16:00:00')]
    const rSilencio = await AG_PATCH(
      mkPatch({ data_hora: '2026-10-21T09:00:00', notificar: false }),
      { params: { id: '10' } },
    )
    expect(rSilencio.status).toBe(200)
    expect(sendWhatsAppText).not.toHaveBeenCalled()
  })
})
