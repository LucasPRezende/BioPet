// Remover um fechamento assinado anexado errado (soft remove, só admin, motivo
// obrigatório guardado na observação). Banco falso, sem dados reais.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

import { fake } from './fake-supabase'
import { argsDe, consultasCom, limparConsultas } from './financeiro-clinicas-espiao'
import { POST as REMOVER } from '@/app/api/admin/financeiro-clinicas/fechamentos/[id]/remover/route'

const URL = 'http://localhost/api/admin/financeiro-clinicas/fechamentos/9/remover'
const req = (body: unknown, cookie = true) => new NextRequest(URL, {
  method: 'POST',
  headers: { ...(cookie ? { cookie: 'sys_session=x' } : {}), 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const remover = (body: unknown, cookie = true, id = '9') => REMOVER(req(body, cookie), { params: { id } })

beforeEach(() => {
  fake.reset()
  limparConsultas()
  sessao = { userId: 1, role: 'admin' }
})

describe('POST /fechamentos/[id]/remover', () => {
  it('sem cookie → 401; não-admin → 403; nada é alterado', async () => {
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: null, removido_em: null }]
    expect((await remover({ motivo: 'x' }, false)).status).toBe(401)
    sessao = { userId: 3, role: 'user' }
    expect((await remover({ motivo: 'x' })).status).toBe(403)
    expect(fake.updatesDe('clinica_fechamentos')).toEqual([])
  })

  it('motivo obrigatório (vazio ou só espaços → 400)', async () => {
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: null, removido_em: null }]
    for (const body of [{}, { motivo: '' }, { motivo: '   ' }, { motivo: 12 }]) {
      const r = await remover(body)
      expect(r.status).toBe(400)
      expect((await r.json()).error).toBe('Informe o motivo da remoção.')
    }
    expect(fake.updatesDe('clinica_fechamentos')).toEqual([])
  })

  it('id inválido → 400', async () => {
    expect((await remover({ motivo: 'x' }, true, 'abc')).status).toBe(400)
  })

  it('não encontrado ou já removido → 404, sem update', async () => {
    expect((await remover({ motivo: 'arquivo errado' })).status).toBe(404)
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: null, removido_em: '2026-12-10T00:00:00Z' }]
    expect((await remover({ motivo: 'arquivo errado' })).status).toBe(404)
    expect(fake.updatesDe('clinica_fechamentos')).toEqual([])
  })

  it('remove com update condicional (removido_em IS NULL) e guarda o motivo na observação', async () => {
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: 'Conferido pela clínica', removido_em: null }]
    const r = await remover({ motivo: ' anexei o mês errado ' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true })

    const [upd] = consultasCom('clinica_fechamentos', 'update')
    const valores = argsDe(upd, 'update')![0] as Record<string, unknown>
    expect(valores).toMatchObject({ removido_por: 1, observacao: 'Conferido pela clínica — Removido: anexei o mês errado' })
    expect(typeof valores.removido_em).toBe('string')
    expect(upd.chamadas).toContainEqual(['eq', 'id', 9])
    expect(upd.chamadas).toContainEqual(['is', 'removido_em', null])
    // Soft remove: nada de delete (o arquivo fica no disco)
    expect(consultasCom('clinica_fechamentos', 'delete')).toEqual([])
  })

  it('sem observação anterior, a observação vira só o motivo', async () => {
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: null, removido_em: null }]
    expect((await remover({ motivo: 'arquivo de outra clínica' })).status).toBe(200)
    expect(fake.updatesDe('clinica_fechamentos')[0]).toMatchObject({ observacao: 'Removido: arquivo de outra clínica' })
  })

  it('se o update não atinge nada (removido por outra pessoa no meio) → 404', async () => {
    fake.tabelas.clinica_fechamentos = [{ id: 9, observacao: null, removido_em: null }]
    // A leitura acha a linha; quando o UPDATE roda, a tabela já está vazia
    const original = fake.updates.push.bind(fake.updates)
    fake.updates.push = (...itens) => { fake.tabelas.clinica_fechamentos = []; return original(...itens) }
    const r = await remover({ motivo: 'duplicado' })
    expect(r.status).toBe(404)
  })
})

describe('fechamento removido não aparece mais', () => {
  it('carregarFinanceiroClinica ignora fechamentos com removido_em (vale para admin e portal)', async () => {
    const { carregarFinanceiroClinica } = await import('@/lib/financeiro-clinicas/dados')
    fake.tabelas.clinicas = [{ id: 7, nome: 'Clínica Exemplo' }]
    fake.tabelas.clinica_fechamentos = [
      { id: 1, clinica_id: 7, competencia: '2026-11-01', assinado_por: 'A', observacao: null, criado_por: null, criado_em: '2026-12-01T00:00:00Z', removido_em: '2026-12-02T00:00:00Z' },
      { id: 2, clinica_id: 7, competencia: '2026-11-01', assinado_por: 'B', observacao: null, criado_por: null, criado_em: '2026-12-03T00:00:00Z', removido_em: null },
    ]
    const d = await carregarFinanceiroClinica(7, '2026-12-14')
    expect(d!.fechamentos.map(f => f.id)).toEqual([2])
    const sel = consultasCom('clinica_fechamentos', 'select')[0]
    expect(sel.chamadas).toContainEqual(['is', 'removido_em', null])
  })
})
