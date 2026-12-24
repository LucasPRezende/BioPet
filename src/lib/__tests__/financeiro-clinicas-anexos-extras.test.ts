import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

const gerados: (ComprovanteAnexo[] | undefined)[] = []
vi.mock('@/lib/generate-fechamento-clinica-pdf', async (original) => ({
  ...(await original<typeof import('@/lib/generate-fechamento-clinica-pdf')>()),
  gerarFechamentoClinicaPDF: async (_d: unknown, c?: ComprovanteAnexo[]) => { gerados.push(c); return Buffer.from('%PDF') },
}))

import { fake } from './fake-supabase'
import { argsDe, consultasCom, limparConsultas } from './financeiro-clinicas-espiao'
import { MAX_ANEXOS_EXTRAS, anexosAtivos, validarNovoAnexo, type AnexoExtra } from '@/lib/financeiro-clinicas/anexos'
import { lancamentoView, type LancamentoRow } from '@/lib/financeiro-clinicas/dados'
import { lancamentoParaPortal } from '@/lib/financeiro-clinicas/portal'
import { prepararFolhas, type ComprovanteAnexo } from '@/lib/fechamento-comprovantes'
import { montarHtmlFechamentoClinica } from '@/lib/generate-fechamento-clinica-pdf'
import { DELETE, GET, POST } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/anexos/route'
import { GET as FECHAMENTO } from '@/app/api/admin/financeiro-clinicas/clinica/[id]/fechamento/route'

// Anexos extras de um pagamento (16.18).

const anexo = (p: Partial<AnexoExtra> = {}): AnexoExtra => ({
  arquivo: 'conversa.jpg', mime: 'image/jpeg', descricao: 'Conta combinada', para_clinica: false,
  criado_em: '2026-12-24T14:00:00Z', criado_por: 1, ...p,
})
const linha = (p: Record<string, unknown> = {}) => ({
  id: 5, clinica_id: 7, conta: 'aluguel', tipo: 'pagamento', valor: 500, data: '2026-12-24', forma: 'pix',
  status: 'confirmado', comprovante_arquivo: 'pix.jpg', observacao: null, cancelado_em: null, grupo_id: null, anexos: [], ...p,
})

const URL_ANEXOS = 'http://localhost/api/admin/financeiro-clinicas/lancamentos/5/anexos'
const props = { params: Promise.resolve({ id: '5' }) }
const headers = { cookie: 'sys_session=x' }
function enviar(campos: Record<string, string> = {}, arquivo: File | null = new File(['foto'], 'c.jpg', { type: 'image/jpeg' })) {
  const fd = new FormData()
  for (const [k, v] of Object.entries({ descricao: 'Conta combinada', ...campos })) fd.append(k, v)
  if (arquivo) fd.append('arquivo', arquivo)
  return POST(new NextRequest(URL_ANEXOS, { method: 'POST', body: fd, headers }), props)
}
const abrir = (arquivo: string) => GET(new NextRequest(`${URL_ANEXOS}?arquivo=${encodeURIComponent(arquivo)}`, { headers }), props)
const gravado = () => {
  const c = consultasCom('clinica_lancamentos', 'update')[0]
  return { anexos: (argsDe(c, 'update')![0] as { anexos: AnexoExtra[] }).anexos, filtro: argsDe(c, 'eq') }
}

let dir = ''
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] })
  fake.reset(); limparConsultas(); gerados.length = 0
  sessao = { userId: 1, role: 'admin' }
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'anexos-'))
  vi.stubEnv('COMPROVANTES_STORAGE_DIR', dir)
  await fs.writeFile(path.join(dir, 'conversa.jpg'), 'conversa')
  await fs.writeFile(path.join(dir, 'pix.jpg'), 'pix')
  fake.tabelas.clinicas = [{ id: 7, nome: 'Clínica Exemplo' }]
  fake.tabelas.clinica_lancamentos = [linha()]
})
afterEach(async () => {
  vi.useRealTimers(); vi.unstubAllEnvs()
  await fs.rm(dir, { recursive: true, force: true })
})

describe('regras', () => {
  it('exige descrição, pagamento não cancelado e respeita o limite (removido não conta)', () => {
    const cheio = Array.from({ length: MAX_ANEXOS_EXTRAS }, () => anexo())
    expect(validarNovoAnexo({ cancelado_em: null, anexos: null }, 'x')).toBeNull()
    expect(validarNovoAnexo({ cancelado_em: null }, null)).toMatch(/o que é/)
    expect(validarNovoAnexo({ cancelado_em: 'x' }, 'x')).toMatch(/cancelado/)
    expect(validarNovoAnexo({ cancelado_em: null, anexos: cheio }, 'x')).toMatch(/Limite/)
    expect(validarNovoAnexo({ cancelado_em: null, anexos: [...cheio.slice(1), anexo({ removido_em: 'x' })] }, 'x')).toBeNull()
  })

  it('a tela da equipe vê os ativos; o portal da clínica não recebe nenhum', () => {
    const v = lancamentoView(linha({ anexos: [anexo(), anexo({ arquivo: 'b.jpg', removido_em: 'x' })] }) as unknown as LancamentoRow, new Map())
    expect(v.anexos.map(a => a.arquivo)).toEqual(['conversa.jpg'])
    expect(JSON.stringify(lancamentoParaPortal(v))).not.toContain('conversa')
    expect(anexosAtivos(undefined)).toEqual([])
  })
})

describe('POST /lancamentos/[id]/anexos', () => {
  it('guarda o arquivo e nasce interno', async () => {
    const r = await enviar()
    expect(r.status).toBe(201)
    const { arquivo } = await r.json()
    expect(await fs.readFile(path.join(dir, arquivo), 'utf8')).toBe('foto')
    expect(gravado().anexos).toEqual([expect.objectContaining({ arquivo, descricao: 'Conta combinada', para_clinica: false, criado_por: 1 })])
    expect(gravado().filtro).toEqual(['id', 5])
  })

  it('num PIX dividido grava em todas as partes do grupo, sem perder os anexos que já havia', async () => {
    fake.tabelas.clinica_lancamentos = [linha({ grupo_id: 'g1', anexos: [anexo()] })]
    expect((await enviar({ para_clinica: '1' })).status).toBe(201)
    expect(gravado().filtro).toEqual(['grupo_id', 'g1'])
    expect(gravado().anexos.map(a => a.para_clinica)).toEqual([false, true])
  })

  it('recusa sem descrição, sem arquivo, formato errado e pagamento cancelado, sem gravar nada', async () => {
    expect((await enviar({ descricao: ' ' })).status).toBe(400)
    expect((await enviar({}, null)).status).toBe(400)
    expect((await enviar({}, new File(['x'], 'a.exe', { type: 'application/x-msdownload' }))).status).toBe(400)
    fake.tabelas.clinica_lancamentos = [linha({ cancelado_em: '2026-12-24T14:00:00Z' })]
    expect((await enviar()).status).toBe(409)
    expect(consultasCom('clinica_lancamentos', 'update')).toHaveLength(0)
    expect((await fs.readdir(dir)).sort()).toEqual(['conversa.jpg', 'pix.jpg'])
  })

  it('só admin', async () => {
    sessao = { userId: 2, role: 'user' }
    expect((await enviar()).status).toBe(403)
    expect((await abrir('conversa.jpg')).status).toBe(403)
  })
})

describe('abrir e remover', () => {
  beforeEach(() => { fake.tabelas.clinica_lancamentos = [linha({ anexos: [anexo()] })] })

  it('abre só o que está na lista do lançamento', async () => {
    const r = await abrir('conversa.jpg')
    expect([r.status, r.headers.get('content-type'), await r.text()]).toEqual([200, 'image/jpeg', 'conversa'])
    expect((await abrir('pix.jpg')).status).toBe(404) // existe no disco, mas não é anexo deste
    expect((await abrir('../conversa.jpg')).status).toBe(404)
  })

  it('remover só marca: o arquivo e o registro ficam', async () => {
    const r = await DELETE(new NextRequest(`${URL_ANEXOS}?arquivo=conversa.jpg`, { method: 'DELETE', headers }), props)
    expect(r.status).toBe(200)
    expect(gravado().anexos[0]).toMatchObject({ arquivo: 'conversa.jpg', removido_por: 1, removido_em: expect.any(String) })
    expect(await fs.readdir(dir)).toContain('conversa.jpg')
  })
})

describe('fechamento com comprovantes', () => {
  it('só leva o anexo marcado para a clínica, depois do comprovante, sem repetir o pagamento no quadro', async () => {
    fake.tabelas.clinica_lancamentos = [linha({ anexos: [
      anexo({ descricao: 'Conversa interna' }), anexo({ descricao: 'Conta combinada', para_clinica: true }),
    ] })]
    const r = await FECHAMENTO(new NextRequest('http://localhost/f?mes=2026-12&comprovantes=1', { headers }), { params: Promise.resolve({ id: '7' }) })
    expect(r.status).toBe(200)
    const comp = gerados[0]!
    expect(comp.map(c => [c.extra, c.conteudo?.toString()])).toEqual([[undefined, 'pix'], ['Conta combinada', 'conversa']])

    const folhas = await prepararFolhas(comp)
    const html = montarHtmlFechamentoClinica(
      { clinica_nome: 'X', competencia: '2026-12', contas: [], emitido_em: '2026-12-24T15:00:00Z' },
      { pagamentos: [comp[0].pagamento], folhas })
    expect(html.match(/ id="comp-pix-1"/g)).toHaveLength(1)
    expect(html).toContain('Anexo: Conta combinada')
    expect(html).not.toContain('Conversa interna')
  })
})
