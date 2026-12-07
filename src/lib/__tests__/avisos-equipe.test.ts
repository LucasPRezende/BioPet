import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 3, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

// "Hoje" fixo para as regras de data não dependerem do relógio
vi.mock('@/lib/orcamento', () => ({ hojeBrasilia: () => '2026-12-07' }))

import { fake } from './fake-supabase'
import { validarNovoAviso, avisoAtivo, avisosParaMostrar, AVISO_MAX_CHARS, type AvisoEquipe } from '@/lib/avisos-equipe'
import { GET, POST } from '@/app/api/admin/avisos/route'
import { DELETE } from '@/app/api/admin/avisos/[id]/route'

const HOJE = '2026-12-07'

const aviso = (p: Partial<AvisoEquipe>): AvisoEquipe => ({
  id: 1, texto: 'x', data_aviso: null, criado_por: 3, criado_em: '2026-12-01T10:00:00Z', removido_em: null, ...p,
})

describe('validarNovoAviso', () => {
  it('exige texto e tira espaços das pontas', () => {
    expect(validarNovoAviso({ texto: '   ' }, HOJE)).toEqual({ ok: false, erro: 'Escreva o aviso.' })
    expect(validarNovoAviso({}, HOJE).ok).toBe(false)
    expect(validarNovoAviso(null, HOJE).ok).toBe(false)
    expect(validarNovoAviso({ texto: '  Chego às 10h  ' }, HOJE)).toEqual({ ok: true, texto: 'Chego às 10h', data_aviso: null })
  })

  it('limita o tamanho do texto', () => {
    expect(validarNovoAviso({ texto: 'a'.repeat(AVISO_MAX_CHARS) }, HOJE).ok).toBe(true)
    expect(validarNovoAviso({ texto: 'a'.repeat(AVISO_MAX_CHARS + 1) }, HOJE).ok).toBe(false)
  })

  it('data é opcional; aceita hoje e futuro, recusa passado e data inválida', () => {
    expect(validarNovoAviso({ texto: 'a', data_aviso: '' }, HOJE)).toMatchObject({ ok: true, data_aviso: null })
    expect(validarNovoAviso({ texto: 'a', data_aviso: HOJE }, HOJE)).toMatchObject({ ok: true, data_aviso: HOJE })
    expect(validarNovoAviso({ texto: 'a', data_aviso: '2026-12-10' }, HOJE)).toMatchObject({ ok: true, data_aviso: '2026-12-10' })
    expect(validarNovoAviso({ texto: 'a', data_aviso: '2026-12-06' }, HOJE)).toEqual({ ok: false, erro: 'Essa data já passou.' })
    expect(validarNovoAviso({ texto: 'a', data_aviso: '2026-02-30' }, HOJE)).toEqual({ ok: false, erro: 'Data inválida.' })
    expect(validarNovoAviso({ texto: 'a', data_aviso: '10/12/2026' }, HOJE)).toEqual({ ok: false, erro: 'Data inválida.' })
  })
})

describe('avisoAtivo / avisosParaMostrar', () => {
  it('sem data fica até tirar; com data some depois do dia; tirado some', () => {
    expect(avisoAtivo(aviso({}), HOJE)).toBe(true)
    expect(avisoAtivo(aviso({ data_aviso: HOJE }), HOJE)).toBe(true)
    expect(avisoAtivo(aviso({ data_aviso: '2026-12-06' }), HOJE)).toBe(false)
    expect(avisoAtivo(aviso({ removido_em: '2026-12-07T09:00:00Z' }), HOJE)).toBe(false)
  })

  it('ordena: hoje → datados pela data mais próxima → sem data mais novo antes', () => {
    const lista = [
      aviso({ id: 1, criado_em: '2026-12-01T10:00:00Z' }),
      aviso({ id: 2, data_aviso: '2026-12-15' }),
      aviso({ id: 3, data_aviso: HOJE }),
      aviso({ id: 4, criado_em: '2026-12-05T10:00:00Z' }),
      aviso({ id: 5, data_aviso: '2026-12-09' }),
      aviso({ id: 6, data_aviso: '2026-12-01' }), // passou
    ]
    expect(avisosParaMostrar(lista, HOJE).map(a => a.id)).toEqual([3, 5, 2, 4, 1])
  })
})

const req = (method: string, body?: unknown) =>
  new NextRequest('http://localhost/api/admin/avisos', {
    method,
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(() => {
  fake.reset()
  sessao = { userId: 3, role: 'admin' }
})

describe('rotas /api/admin/avisos — só admin', () => {
  it('usuário comum não vê, não cria e não tira aviso', async () => {
    sessao = { userId: 9, role: 'user' }
    fake.tabelas.avisos_equipe = [aviso({ id: 1 })]
    expect((await GET(req('GET'))).status).toBe(403)
    expect((await POST(req('POST', { texto: 'oi' }))).status).toBe(403)
    expect((await DELETE(req('DELETE'), { params: { id: '1' } })).status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
    expect(fake.updates).toHaveLength(0)
  })

  it('sem sessão: 403 e nada gravado', async () => {
    sessao = null
    expect((await POST(req('POST', { texto: 'oi' }))).status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
  })

  it('POST grava o aviso com o autor da sessão', async () => {
    const r = await POST(req('POST', { texto: ' Andreza chega 10h ', data_aviso: '2026-12-10' }))
    expect(r.status).toBe(201)
    expect(fake.insertsEm('avisos_equipe')).toEqual([{ texto: 'Andreza chega 10h', data_aviso: '2026-12-10', criado_por: 3 }])
  })

  it('POST com data passada não grava', async () => {
    const r = await POST(req('POST', { texto: 'oi', data_aviso: '2026-12-01' }))
    expect(r.status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
  })

  it('GET devolve só os ativos, em ordem e com o nome de quem escreveu', async () => {
    fake.tabelas.avisos_equipe = [
      aviso({ id: 1, criado_por: 3 }),
      aviso({ id: 2, data_aviso: HOJE, criado_por: 4 }),
      aviso({ id: 3, data_aviso: '2026-12-01' }),
    ]
    fake.tabelas.system_users = [{ id: 3, nome: 'Andreza' }, { id: 4, nome: 'Luciana' }]
    const r = await GET(req('GET'))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.map((a: AvisoEquipe) => [a.id, a.autor_nome])).toEqual([[2, 'Luciana'], [1, 'Andreza']])
  })

  it('DELETE não apaga: marca quem tirou e quando', async () => {
    fake.tabelas.avisos_equipe = [{ id: 7 }]
    const r = await DELETE(req('DELETE'), { params: { id: '7' } })
    expect(r.status).toBe(200)
    const [u] = fake.updatesDe('avisos_equipe')
    expect(u.removido_por).toBe(3)
    expect(typeof u.removido_em).toBe('string')
  })

  it('DELETE de aviso inexistente ou já tirado → 404; id inválido → 400', async () => {
    fake.tabelas.avisos_equipe = []
    expect((await DELETE(req('DELETE'), { params: { id: '7' } })).status).toBe(404)
    expect((await DELETE(req('DELETE'), { params: { id: 'abc' } })).status).toBe(400)
  })
})
