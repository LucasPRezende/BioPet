import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Labs Parceiros (regra 15 — só admin): usuário comum nem abre as telas /admin/labs.
let sessao: { userId: number; role: string; primeiraSSenha?: boolean } | null = null

vi.mock('@/lib/system-auth', () => ({ parseSystemSession: async () => sessao }))
vi.mock('@/lib/vet-auth', () => ({ parseVetSession: async () => null }))
vi.mock('@/lib/clinica-auth', () => ({ parseClinicaSession: async () => null }))

import { middleware } from '@/middleware'

const req = (path: string) =>
  new NextRequest(`https://biopetvet.com${path}`, { headers: { cookie: 'sys_session=x', host: 'biopetvet.com' } })

beforeEach(() => { sessao = null })

describe('middleware — /admin/labs só para admin', () => {
  it('usuário comum é mandado para os laudos', async () => {
    sessao = { userId: 2, role: 'user' }
    for (const p of ['/admin/labs', '/admin/labs/pedidos/3', '/admin/labs/faturas', '/admin/labs/financeiro']) {
      const res = await middleware(req(p))
      expect(res.headers.get('location')).toBe('https://biopetvet.com/admin/laudos')
    }
  })

  it('admin passa', async () => {
    sessao = { userId: 1, role: 'admin' }
    const res = await middleware(req('/admin/labs/pagar'))
    expect(res.headers.get('location')).toBeNull()
  })
})
