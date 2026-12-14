import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Caso real 09/12 (Guilherme/Balu) e 17/11 (Danielle): o agendamento estava
// "agendado" (confirmado pela clínica) e a IA disse que ainda não estava.

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))

import { fake } from './fake-supabase'
import { GET } from '@/app/api/agente/meus-agendamentos/route'

const amanha = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T10:00:00`
const listar = async () => {
  const res = await GET(new NextRequest('http://localhost/api/agente/meus-agendamentos?telefone=5524999990000'))
  return (await res.json()).agendamentos
}

describe('meus_agendamentos diz se está confirmado e se está pago', () => {
  beforeEach(() => {
    fake.reset()
    fake.tabelas.tutores = [{ id: 1, nome: 'Guilherme' }]
  })

  it('"agendado" = confirmado, mesmo sem ter pago', async () => {
    fake.tabelas.agendamentos = [{ id: 9, tipo_exame: 'Ultrassom', data_hora: amanha, status: 'agendado', status_pagamento: 'a_receber', pets: { nome: 'Balu' } }]
    const [a] = await listar()
    expect(a.confirmado).toBe(true)
    expect(a.pago).toBe(false)
  })

  it('"pendente" não é confirmado; pagamento feito aparece como pago', async () => {
    fake.tabelas.agendamentos = [{ id: 9, tipo_exame: 'Ultrassom', data_hora: amanha, status: 'pendente', status_pagamento: 'pago', pets: { nome: 'Balu' } }]
    const [a] = await listar()
    expect(a.confirmado).toBe(false)
    expect(a.pago).toBe(true)
  })
})
