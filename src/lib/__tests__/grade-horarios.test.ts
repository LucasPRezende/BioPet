import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * `?intervalo=0` numa das rotas de horários livres prendia o Node num laço
 * infinito: uma clínica logada derrubava o sistema para todo mundo.
 */
vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'token' }) }) }))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async () => ({ clinicaId: 1 }),
}))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => ({ userId: 1, role: 'admin' }),
}))
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))

import { fake } from './fake-supabase'
import { lerGradeHorarios } from '@/lib/grade-horarios'
import { GET as clinica } from '@/app/api/clinica/horarios-livres/route'
import { GET as painel }  from '@/app/api/agendamentos/horarios-livres/route'
import { GET as agente }  from '@/app/api/agente/horarios-livres/route'

const ler = (q: string) => lerGradeHorarios(new URLSearchParams(q), '20:00')
const req = (q: string) =>
  new NextRequest(`http://localhost/api/x?${q}`, { headers: { cookie: 'sys_session=token' } })

beforeEach(() => fake.reset())

describe('lerGradeHorarios', () => {
  it('usa os padrões quando só vem a data', () => {
    expect(ler('data=2030-01-07')).toEqual({
      ok: true,
      grade: { data: '2030-01-07', inicio: '08:00', fim: '20:00', duracao: 30, intervalo: 30 },
    })
  })

  it.each(['0', '-30', '4', '241', '', 'abc', '30x', '1e1', '0.5'])('recusa intervalo "%s"', v => {
    expect(ler(`data=2030-01-07&intervalo=${v}`).ok).toBe(false)
  })

  it.each(['5', '240'])('aceita o limite de intervalo %s', v => {
    expect(ler(`data=2030-01-07&intervalo=${v}`).ok).toBe(true)
  })

  it.each([
    'data=2030-02-30', 'data=07/01/2030', 'data=',
    'data=2030-01-07&fim=99999999:00', 'data=2030-01-07&fim=24:00', 'data=2030-01-07&inicio=-9:00',
    'data=2030-01-07&duracao=-30', 'data=2030-01-07&duracao=1441', 'data=2030-01-07&duracao=undefined',
  ])('recusa %s', q => {
    expect(ler(q).ok).toBe(false)
  })
})

describe.each([['clínica', clinica], ['painel', painel], ['agente', agente]])('rota de horários: %s', (_nome, GET) => {
  it.each(['intervalo=0', 'intervalo=-30', 'fim=99999999:00'])('responde 400 para %s, sem travar', async q => {
    const res = await GET(req(`data=2030-01-07&${q}`))
    expect(res.status).toBe(400)
  })

  it('continua devolvendo os horários e pulando os ocupados', async () => {
    fake.tabelas.agendamentos = [{ data_hora: '2030-01-07T09:00:00', duracao_minutos: 30 }]
    const res = await GET(req('data=2030-01-07&duracao=30'))
    expect(res.status).toBe(200)
    const corpo = await res.json() as { horarios_livres: (string | { hora: string })[] }
    const horas = corpo.horarios_livres.map(h => (typeof h === 'string' ? h : h.hora))
    expect(horas).toContain('08:30')
    expect(horas).not.toContain('09:00')
    expect(horas).toContain('09:30')
  })
})
