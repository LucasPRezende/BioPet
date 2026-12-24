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

const sincronizar = vi.fn(async (_c: number, _conta: string) => ({ marcados: [] as number[], desmarcados: [] as number[] }))
vi.mock('@/lib/financeiro-clinicas/dados', async (original) => ({
  ...(await original<typeof import('@/lib/financeiro-clinicas/dados')>()),
  sincronizarBaixas: (c: number, conta: string) => sincronizar(c, conta),
}))

const recibos: unknown[] = []
vi.mock('@/lib/generate-recibo-dinheiro-pdf', () => ({
  gerarReciboDinheiroPDF: async (d: unknown) => { recibos.push(d); return Buffer.from('%PDF-recibo') },
}))
const fechamentos: unknown[] = []
vi.mock('@/lib/generate-fechamento-clinica-pdf', () => ({
  gerarFechamentoClinicaPDF: async (d: unknown) => { fechamentos.push(d); return Buffer.from('%PDF-fechamento') },
}))

import { fake } from './fake-supabase'
import { argsDe, consultasCom, errosInsert, limparConsultas } from './financeiro-clinicas-espiao'
import { salvarComprovante, sha256 } from '@/lib/financeiro-clinicas/arquivos'
import { POST as LANCAR } from '@/app/api/admin/financeiro-clinicas/lancamentos/route'
import { POST as CANCELAR } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/cancelar/route'
import { POST as RECIBO_ASSINADO } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/recibo-assinado/route'
import { GET as RECIBO } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/recibo/route'
import { GET as COMPROVANTE } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/comprovante/route'
import { GET as COMPROVANTES } from '@/app/api/admin/financeiro-clinicas/comprovantes/route'
import { GET as RESUMO } from '@/app/api/admin/financeiro-clinicas/resumo/route'
import { GET as CLINICA } from '@/app/api/admin/financeiro-clinicas/clinica/[id]/route'
import { POST as CONTRATO } from '@/app/api/admin/financeiro-clinicas/clinica/[id]/aluguel/route'
import { POST as REMOVER_CONTRATO } from '@/app/api/admin/financeiro-clinicas/aluguel/[contratoId]/remover/route'
import { GET as FECHAMENTO_PDF, POST as FECHAMENTO_SALVAR } from '@/app/api/admin/financeiro-clinicas/clinica/[id]/fechamento/route'
import { GET as FECHAMENTO_ARQUIVO } from '@/app/api/admin/financeiro-clinicas/fechamentos/[id]/arquivo/route'
import { POST as REPASSE_ANTIGO } from '@/app/api/admin/clinicas/[id]/repasse/route'
import { POST as COMISSAO_ANTIGA } from '@/app/api/admin/clinicas/[id]/comissao/route'

// Rotas do Financeiro das clínicas (admin): lançamentos com comprovante,
// dinheiro com recibo assinado, cancelamento, aluguel e fechamento.

const CLINICA_ID = 7
const URL_BASE = 'http://localhost/api/admin/financeiro-clinicas'
let dir = ''
const dirAnterior = process.env.COMPROVANTES_STORAGE_DIR

const headers = () => ({ cookie: 'sys_session=x' })
const jsonReq = (url: string, body: unknown, metodo = 'POST') =>
  new NextRequest(url, { method: metodo, headers: { ...headers(), 'content-type': 'application/json' }, body: JSON.stringify(body) })
const getReq = (url: string) => new NextRequest(url, { headers: headers() })
const semCookie = (url: string) => new NextRequest(url, { method: 'POST', body: '{}' })

const pdf = (conteudo = '%PDF-1.4 comprovante') => new File([conteudo], 'comprovante.pdf', { type: 'application/pdf' })

function formReq(url: string, campos: Record<string, string | File | undefined>) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) if (v !== undefined) fd.append(k, v)
  return new NextRequest(url, { method: 'POST', headers: headers(), body: fd })
}

const lancar = (campos: Record<string, string | File | undefined>) => LANCAR(formReq(`${URL_BASE}/lancamentos`, {
  clinica_id: String(CLINICA_ID), conta: 'repasse', tipo: 'pagamento', forma: 'pix',
  valor: '150,00', data: '2026-12-10', ...campos,
}))

const lancRow = (extra: Record<string, unknown> = {}) => ({
  id: 5, clinica_id: CLINICA_ID, conta: 'repasse', tipo: 'pagamento', valor: 80, data: '2026-12-01',
  forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null, comprovante_mime: null,
  observacao: null, cancelado_em: null, ...extra,
})

beforeEach(async () => {
  fake.reset()
  limparConsultas()
  sincronizar.mockClear()
  recibos.length = 0
  fechamentos.length = 0
  sessao = { userId: 1, role: 'admin' }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T15:00:00Z'))
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'biopet-fin-rotas-'))
  process.env.COMPROVANTES_STORAGE_DIR = dir
  fake.tabelas.clinicas = [{ id: CLINICA_ID, nome: 'Clínica Exemplo' }]
})

afterEach(async () => {
  vi.useRealTimers()
  if (dirAnterior !== undefined) process.env.COMPROVANTES_STORAGE_DIR = dirAnterior
  else delete process.env.COMPROVANTES_STORAGE_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

describe('autenticação: só admin', () => {
  it('sem cookie → 401; não-admin → 403', async () => {
    expect((await LANCAR(semCookie(`${URL_BASE}/lancamentos`))).status).toBe(401)
    expect((await RESUMO(new NextRequest(`${URL_BASE}/resumo`))).status).toBe(401)
    sessao = { userId: 3, role: 'user' }
    expect((await lancar({ arquivo: pdf() })).status).toBe(403)
    expect((await RESUMO(getReq(`${URL_BASE}/resumo`))).status).toBe(403)
    expect((await CLINICA(getReq(`${URL_BASE}/clinica/7`), { params: { id: '7' } })).status).toBe(403)
    expect((await CANCELAR(jsonReq(`${URL_BASE}/lancamentos/5/cancelar`, { motivo: 'x' }), { params: { id: '5' } })).status).toBe(403)
    expect((await COMPROVANTE(getReq(`${URL_BASE}/lancamentos/5/comprovante`), { params: { id: '5' } })).status).toBe(403)
    expect((await COMPROVANTES(getReq(`${URL_BASE}/comprovantes`))).status).toBe(403)
    expect((await CONTRATO(jsonReq(`${URL_BASE}/clinica/7/aluguel`, {}), { params: { id: '7' } })).status).toBe(403)
    expect((await FECHAMENTO_PDF(getReq(`${URL_BASE}/clinica/7/fechamento`), { params: { id: '7' } })).status).toBe(403)
    sessao = null
    expect((await RESUMO(getReq(`${URL_BASE}/resumo`))).status).toBe(401)
    expect(fake.inserts).toHaveLength(0)
  })
})

describe('POST /lancamentos — validações', () => {
  it('PIX sem comprovante → 400', async () => {
    const r = await lancar({})
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/comprovante/)
  })

  it('valor inválido, zero ou acima do limite → 400', async () => {
    for (const valor of ['abc', '0', '-10', '100.000,01', '']) {
      expect((await lancar({ valor, arquivo: pdf() })).status).toBe(400)
    }
  })

  it('data inválida ou futura → 400', async () => {
    expect((await lancar({ data: '2026-02-30', arquivo: pdf() })).status).toBe(400)
    expect((await lancar({ data: '2026-12-15', arquivo: pdf() })).status).toBe(400)
  })

  it('pagamento anterior e saldo inicial exigem observação', async () => {
    expect((await lancar({ tipo: 'pagamento_anterior', forma: '' })).status).toBe(400)
    expect((await lancar({ tipo: 'saldo_inicial', forma: '' })).status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
  })

  it('arquivo de formato não aceito → 400', async () => {
    const html = new File(['<html>'], 'x.html', { type: 'text/html' })
    expect((await lancar({ arquivo: html })).status).toBe(400)
  })

  it('aluguel sem contrato → 400', async () => {
    const r = await lancar({ conta: 'aluguel', arquivo: pdf() })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/contrato/)
    expect(fake.inserts).toHaveLength(0)
  })

  it('dinheiro com recibo assinado já anexado exige quem assinou', async () => {
    expect((await lancar({ forma: 'dinheiro', arquivo: pdf() })).status).toBe(400)
  })
})

describe('POST /lancamentos — gravação', () => {
  it('PIX com comprovante: confirmado, arquivo salvo, valor convertido e baixa dos exames', async () => {
    const r = await lancar({ valor: '1.234,56', pix_id_transacao: 'E2E-TESTE-1', arquivo: pdf(), leitura_ia: '{"valor":1234.56}' })
    expect(r.status).toBe(201)
    expect(await r.json()).toEqual({ ok: true, id: 100, status: 'confirmado' })
    const [row] = fake.insertsEm('clinica_lancamentos')
    expect(row).toMatchObject({
      clinica_id: CLINICA_ID, conta: 'repasse', tipo: 'pagamento', forma: 'pix', valor: 1234.56,
      data: '2026-12-10', status: 'confirmado', comprovante_mime: 'application/pdf',
      comprovante_sha256: sha256(Buffer.from('%PDF-1.4 comprovante')), pix_id_transacao: 'E2E-TESTE-1',
      leitura_ia: { valor: 1234.56 }, criado_por: 1, confirmado_por: 1, assinado_por: null,
    })
    expect(await fs.readdir(dir)).toEqual([row.comprovante_arquivo])
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'repasse')
  })

  it('dinheiro sem recibo nasce aguardando assinatura, fora do saldo, sem baixa', async () => {
    const r = await lancar({ forma: 'dinheiro', conta: 'comissao' })
    expect(r.status).toBe(201)
    expect((await r.json()).status).toBe('aguardando_assinatura')
    expect(fake.insertsEm('clinica_lancamentos')[0]).toMatchObject({
      status: 'aguardando_assinatura', comprovante_arquivo: null, confirmado_em: null, confirmado_por: null,
    })
    expect(sincronizar).not.toHaveBeenCalled()
  })

  it('dinheiro com recibo assinado anexado já nasce confirmado, com quem assinou', async () => {
    const r = await lancar({ forma: 'dinheiro', arquivo: pdf(), assinado_por: 'Recepção Teste' })
    expect((await r.json()).status).toBe('confirmado')
    expect(fake.insertsEm('clinica_lancamentos')[0]).toMatchObject({ assinado_por: 'Recepção Teste', status: 'confirmado' })
  })

  it('saldo inicial com observação: confirmado, sem forma, e refaz a baixa (entra na fila)', async () => {
    const r = await lancar({ tipo: 'saldo_inicial', forma: 'pix', observacao: 'Planilha de novembro' })
    expect(r.status).toBe(201)
    expect(fake.insertsEm('clinica_lancamentos')[0]).toMatchObject({ forma: null, status: 'confirmado', observacao: 'Planilha de novembro' })
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'repasse')
  })

  it('aluguel com contrato: grava e não mexe em exames', async () => {
    fake.tabelas.clinica_aluguel = [{ id: 3 }]
    expect((await lancar({ conta: 'aluguel', arquivo: pdf() })).status).toBe(201)
    expect(sincronizar).not.toHaveBeenCalled()
  })

  it('mesmo comprovante (sha256) ou mesmo ID do PIX já lançado → 409 com o id', async () => {
    fake.tabelas.clinica_lancamentos = [{ id: 55 }]
    const r = await lancar({ arquivo: pdf(), pix_id_transacao: 'E2E-TESTE-1' })
    expect(r.status).toBe(409)
    expect(await r.json()).toMatchObject({ duplicado_id: 55 })
    expect(fake.inserts).toHaveLength(0)
    expect(await fs.readdir(dir)).toEqual([])
    // A busca de duplicidade ignora lançamentos cancelados
    const busca = consultasCom('clinica_lancamentos', 'maybeSingle')[0]
    expect(busca.chamadas).toContainEqual(['is', 'cancelado_em', null])
  })

  it('índice único do banco (corrida) → 409 e o arquivo salvo é apagado', async () => {
    errosInsert.clinica_lancamentos = { code: '23505', message: 'duplicate key value violates unique constraint' }
    const r = await lancar({ arquivo: pdf() })
    expect(r.status).toBe(409)
    expect(await fs.readdir(dir)).toEqual([])
    expect(sincronizar).not.toHaveBeenCalled()
  })

  it('falha na baixa não perde o lançamento: 201 com aviso', async () => {
    sincronizar.mockRejectedValueOnce(new Error('banco fora'))
    const r = await lancar({ arquivo: pdf() })
    expect(r.status).toBe(201)
    expect((await r.json()).aviso).toMatch(/baixa/)
  })
})

describe('POST /lancamentos/[id]/cancelar', () => {
  const cancelar = (body: unknown) => CANCELAR(jsonReq(`${URL_BASE}/lancamentos/5/cancelar`, body), { params: { id: '5' } })

  it('exige motivo', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ status: 'confirmado' })]
    expect((await cancelar({})).status).toBe(400)
    expect((await cancelar({ motivo: '   ' })).status).toBe(400)
    expect(fake.updates).toHaveLength(0)
  })

  it('já cancelado → 409', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ cancelado_em: '2026-12-01T10:00:00Z' })]
    expect((await cancelar({ motivo: 'duplicado' })).status).toBe(409)
  })

  it('não existe → 404', async () => {
    expect((await cancelar({ motivo: 'x' })).status).toBe(404)
  })

  it('cancela só se ainda não cancelado (update condicional) e refaz a baixa', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ status: 'confirmado', forma: 'pix' })]
    const r = await cancelar({ motivo: 'Lançado em dobro' })
    expect(r.status).toBe(200)
    const [upd] = consultasCom('clinica_lancamentos', 'update')
    expect(argsDe(upd, 'update')![0]).toMatchObject({ cancelado_por: 1, cancelado_motivo: 'Lançado em dobro' })
    expect(upd.chamadas).toContainEqual(['is', 'cancelado_em', null])
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'repasse')
  })

  it('sempre refaz a baixa de repasse e comissão, sem depender do status lido antes', async () => {
    // O status lido pode estar velho (recibo assinado anexado no meio): a
    // ressincronização é barata e só mexe no que mudou.
    fake.tabelas.clinica_lancamentos = [lancRow()] // dinheiro "aguardando" na leitura
    expect((await cancelar({ motivo: 'Desistiu' })).status).toBe(200)
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'repasse')

    sincronizar.mockClear()
    fake.tabelas.clinica_lancamentos = [lancRow({ conta: 'comissao', tipo: 'saldo_inicial', forma: null, status: 'confirmado' })]
    expect((await cancelar({ motivo: 'Saldo errado' })).status).toBe(200)
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'comissao')
  })

  it('aluguel não tem baixa de exames', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ conta: 'aluguel', status: 'confirmado', forma: 'pix' })]
    expect((await cancelar({ motivo: 'Errado' })).status).toBe(200)
    expect(sincronizar).not.toHaveBeenCalled()
  })
})

describe('POST /lancamentos/[id]/recibo-assinado', () => {
  const anexar = (campos: Record<string, string | File | undefined>) =>
    RECIBO_ASSINADO(formReq(`${URL_BASE}/lancamentos/5/recibo-assinado`, campos), { params: { id: '5' } })

  it('confirma o dinheiro com o recibo assinado e quem assinou', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow()]
    const r = await anexar({ arquivo: pdf('%PDF recibo assinado'), assinado_por: 'Gerente Teste' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, id: 5, status: 'confirmado' })
    const [upd] = consultasCom('clinica_lancamentos', 'update')
    expect(argsDe(upd, 'update')![0]).toMatchObject({
      status: 'confirmado', assinado_por: 'Gerente Teste', confirmado_por: 1, comprovante_mime: 'application/pdf',
      comprovante_sha256: sha256(Buffer.from('%PDF recibo assinado')),
    })
    expect(upd.chamadas).toContainEqual(['eq', 'status', 'aguardando_assinatura'])
    expect(upd.chamadas).toContainEqual(['is', 'cancelado_em', null])
    expect(sincronizar).toHaveBeenCalledWith(CLINICA_ID, 'repasse')
  })

  it('sem quem assinou ou sem arquivo → 400', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow()]
    expect((await anexar({ arquivo: pdf() })).status).toBe(400)
    expect((await anexar({ assinado_por: 'Gerente Teste' })).status).toBe(400)
  })

  it('lançamento que não está aguardando (PIX, já confirmado, cancelado) → 400', async () => {
    for (const extra of [{ forma: 'pix', status: 'confirmado' }, { status: 'confirmado' }, { cancelado_em: '2026-12-02T00:00:00Z' }]) {
      fake.tabelas.clinica_lancamentos = [lancRow(extra)]
      expect((await anexar({ arquivo: pdf(), assinado_por: 'X' })).status).toBe(400)
    }
    expect(fake.updates).toHaveLength(0)
  })
})

describe('GET /lancamentos/[id]/recibo (PDF para assinar)', () => {
  const recibo = () => RECIBO(getReq(`${URL_BASE}/lancamentos/5/recibo`), { params: { id: '5' } })

  it('repasse: a clínica paga a BioPet', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow()]
    const r = await recibo()
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(recibos[0]).toMatchObject({
      lancamento_id: 5, clinica_nome: 'Clínica Exemplo', conta: 'repasse', valor: 80, data: '2026-12-01',
      pagador: 'Clínica Exemplo', recebedor: 'BioPet Medicina Veterinária',
    })
  })

  it('aluguel/comissão: a BioPet paga a clínica', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ conta: 'aluguel', status: 'confirmado' })]
    await recibo()
    expect(recibos[0]).toMatchObject({ pagador: 'BioPet Medicina Veterinária', recebedor: 'Clínica Exemplo' })
  })

  it('PIX ou cancelado não têm recibo', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ forma: 'pix' })]
    expect((await recibo()).status).toBe(400)
    fake.tabelas.clinica_lancamentos = [lancRow({ cancelado_em: '2026-12-02T00:00:00Z' })]
    expect((await recibo()).status).toBe(400)
  })
})

describe('GET /lancamentos/[id]/comprovante', () => {
  it('devolve o arquivo inline, sem cache', async () => {
    const nome = await salvarComprovante(Buffer.from('%PDF guardado'), 'application/pdf')
    fake.tabelas.clinica_lancamentos = [lancRow({ comprovante_arquivo: nome, comprovante_mime: 'application/pdf' })]
    const r = await COMPROVANTE(getReq(`${URL_BASE}/lancamentos/5/comprovante`), { params: { id: '5' } })
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(r.headers.get('content-disposition')).toMatch(/^inline/)
    expect(Buffer.from(await r.arrayBuffer()).toString()).toBe('%PDF guardado')
  })

  it('sem comprovante ou nome adulterado → 404', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow()]
    expect((await COMPROVANTE(getReq(`${URL_BASE}/lancamentos/5/comprovante`), { params: { id: '5' } })).status).toBe(404)
    fake.tabelas.clinica_lancamentos = [lancRow({ comprovante_arquivo: '../../.env' })]
    expect((await COMPROVANTE(getReq(`${URL_BASE}/lancamentos/5/comprovante`), { params: { id: '5' } })).status).toBe(404)
  })
})

describe('GET /comprovantes', () => {
  it('filtra pela situação e traz o nome da clínica', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 1 }),
      lancRow({ id: 2, status: 'confirmado', forma: 'pix' }),
      lancRow({ id: 3, status: 'confirmado', cancelado_em: '2026-12-03T00:00:00Z' }),
    ]
    const r = await COMPROVANTES(getReq(`${URL_BASE}/comprovantes?situacao=aguardando`))
    const { itens } = await r.json()
    expect(itens.map((i: { id: number }) => i.id)).toEqual([1])
    expect(itens[0]).toMatchObject({ clinica_nome: 'Clínica Exemplo', tem_comprovante: false })
  })

  it('pagina de 1000 em 1000 (limite do Supabase) até 2000 e avisa que limitou', async () => {
    fake.tabelas.clinica_lancamentos = Array.from({ length: 1000 }, (_, i) => lancRow({ id: i + 1 }))
    const { itens, limitado } = await (await COMPROVANTES(getReq(`${URL_BASE}/comprovantes`))).json()
    const ranges = consultasCom('clinica_lancamentos', 'range').map(c => argsDe(c, 'range'))
    expect(ranges).toEqual([[0, 999], [1000, 1999]])
    expect(itens).toHaveLength(2000)
    expect(limitado).toBe(true)
  })

  it('menos de 1000: uma página só, sem aviso de limite', async () => {
    fake.tabelas.clinica_lancamentos = [lancRow({ id: 1 }), lancRow({ id: 2 })]
    const { itens, limitado } = await (await COMPROVANTES(getReq(`${URL_BASE}/comprovantes`))).json()
    expect(consultasCom('clinica_lancamentos', 'range').map(c => argsDe(c, 'range'))).toEqual([[0, 999]])
    expect(itens).toHaveLength(2)
    expect(limitado).toBe(false)
  })

  it('filtros inválidos → 400', async () => {
    expect((await COMPROVANTES(getReq(`${URL_BASE}/comprovantes?situacao=xx`))).status).toBe(400)
    expect((await COMPROVANTES(getReq(`${URL_BASE}/comprovantes?conta=xx`))).status).toBe(400)
    expect((await COMPROVANTES(getReq(`${URL_BASE}/comprovantes?inicio=2026-13-01`))).status).toBe(400)
  })
})

describe('GET /resumo e /clinica/[id]', () => {
  it('resumo devolve hoje e as clínicas', async () => {
    const r = await RESUMO(getReq(`${URL_BASE}/resumo`))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ hoje: '2026-12-14', clinicas: [] })
  })

  it('clínica: período inválido → 400; inexistente → 404', async () => {
    expect((await CLINICA(getReq(`${URL_BASE}/clinica/7?inicio=2026-12-10&fim=2026-12-01`), { params: { id: '7' } })).status).toBe(400)
    fake.tabelas.clinicas = []
    expect((await CLINICA(getReq(`${URL_BASE}/clinica/7`), { params: { id: '7' } })).status).toBe(404)
  })

  it('clínica: refaz a baixa de repasse e comissão ANTES de montar a resposta', async () => {
    let consultasAntes = -1
    sincronizar.mockImplementationOnce(async () => {
      consultasAntes = consultasCom('clinicas', 'select').length
      return { marcados: [], desmarcados: [] }
    })
    const r = await CLINICA(getReq(`${URL_BASE}/clinica/7`), { params: { id: '7' } })
    expect(r.status).toBe(200)
    expect(sincronizar.mock.calls).toEqual([[CLINICA_ID, 'repasse'], [CLINICA_ID, 'comissao']])
    expect(consultasAntes).toBe(0) // nada do financeiro tinha sido carregado ainda
  })

  it('clínica: falha na baixa é logada e não derruba a resposta', async () => {
    sincronizar.mockRejectedValueOnce(new Error('timeout'))
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await CLINICA(getReq(`${URL_BASE}/clinica/7`), { params: { id: '7' } })
    expect(r.status).toBe(200)
    expect(sincronizar).toHaveBeenCalledTimes(2) // a comissão ainda é tentada
    expect(erro).toHaveBeenCalled()
    erro.mockRestore()
  })

  it('clínica: contas e período padrão (mês corrente)', async () => {
    const r = await CLINICA(getReq(`${URL_BASE}/clinica/7`), { params: { id: '7' } })
    const j = await r.json()
    expect(j.periodo).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' })
    expect(j.clinica).toEqual({ id: 7, nome: 'Clínica Exemplo' })
    expect(j.contas.aluguel).toBeNull()
    expect(j.contas.repasse.saldo).toEqual({ devido: 0, pago: 0, saldo: 0, aguardando: 0 })
  })
})

describe('contrato de aluguel', () => {
  const cadastrar = (body: unknown) => CONTRATO(jsonReq(`${URL_BASE}/clinica/7/aluguel`, body), { params: { id: '7' } })

  it('cadastra com vigência no dia 1 do mês', async () => {
    const r = await cadastrar({ valor: '1.500,00', dia_vencimento: 10, vigencia_inicio: '2026-12', observacao: 'Contrato 2026' })
    expect(r.status).toBe(201)
    expect(fake.insertsEm('clinica_aluguel')[0]).toMatchObject({
      clinica_id: 7, valor: 1500, dia_vencimento: 10, vigencia_inicio: '2026-12-01', criado_por: 1,
    })
  })

  it('dia vazio = último dia do mês', async () => {
    await cadastrar({ valor: 900, dia_vencimento: null, vigencia_inicio: '2026-11' })
    expect(fake.insertsEm('clinica_aluguel')[0]).toMatchObject({ dia_vencimento: null, valor: 900 })
  })

  it('validações → 400', async () => {
    expect((await cadastrar({ valor: '0', vigencia_inicio: '2026-12' })).status).toBe(400)
    expect((await cadastrar({ valor: '100', vigencia_inicio: '2026-13' })).status).toBe(400)
    expect((await cadastrar({ valor: '100', vigencia_inicio: '2026-12', dia_vencimento: 32 })).status).toBe(400)
  })

  it('já existe contrato ativo no mesmo mês → 409', async () => {
    fake.tabelas.clinica_aluguel = [{ id: 4 }]
    const r = await cadastrar({ valor: '100', vigencia_inicio: '2026-12' })
    expect(r.status).toBe(409)
    expect(fake.inserts).toHaveLength(0)
  })

  it('remover: soft remove condicional; inexistente → 404', async () => {
    const remover = () => REMOVER_CONTRATO(jsonReq(`${URL_BASE}/aluguel/4/remover`, {}), { params: { contratoId: '4' } })
    expect((await remover()).status).toBe(404)
    fake.tabelas.clinica_aluguel = [{ id: 4 }]
    expect((await remover()).status).toBe(200)
    const [upd] = consultasCom('clinica_aluguel', 'update').slice(-1)
    expect(argsDe(upd, 'update')![0]).toMatchObject({ removido_por: 1 })
    expect(upd.chamadas).toContainEqual(['is', 'removido_em', null])
  })
})

describe('fechamento mensal', () => {
  it('GET gera o PDF com repasse e comissões (aluguel só com contrato)', async () => {
    const r = await FECHAMENTO_PDF(getReq(`${URL_BASE}/clinica/7/fechamento?mes=2026-11`), { params: { id: '7' } })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    const d = fechamentos[0] as { competencia: string; clinica_nome: string; contas: { conta: string; sentido: string; titulo: string }[] }
    expect(d.competencia).toBe('2026-11')
    expect(d.clinica_nome).toBe('Clínica Exemplo')
    expect(d.contas.map(c => c.conta)).toEqual(['repasse', 'comissao'])
    expect(d.contas[0]).toMatchObject({ titulo: 'Repasse dos exames', sentido: 'Clínica deve à BioPet' })
    expect(d.contas[1]).toMatchObject({ sentido: 'BioPet deve à clínica' })
  })

  it('GET: o PDF que vai para a clínica não leva observação interna nas descrições', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 5, status: 'confirmado', forma: 'pix', data: '2026-11-10', observacao: 'Nota interna do PIX' }),
      lancRow({ id: 6, tipo: 'saldo_inicial', forma: null, status: 'confirmado', data: '2026-11-02', observacao: 'Nota interna do saldo' }),
    ]
    await FECHAMENTO_PDF(getReq(`${URL_BASE}/clinica/7/fechamento?mes=2026-11`), { params: { id: '7' } })
    const d = fechamentos[0] as { contas: { conta: string; linhas: { descricao: string }[] }[] }
    expect(JSON.stringify(d)).not.toContain('Nota interna')
    expect(d.contas[0].linhas.map(l => l.descricao)).toEqual(['Saldo inicial', 'Pagamento']) // o "PIX nº 1" vai à parte (16.17)
  })

  it('GET com mês futuro → 400', async () => {
    expect((await FECHAMENTO_PDF(getReq(`${URL_BASE}/clinica/7/fechamento?mes=2027-01`), { params: { id: '7' } })).status).toBe(400)
  })

  it('POST guarda o fechamento assinado; mês já fechado → 409', async () => {
    const salvar = () => FECHAMENTO_SALVAR(formReq(`${URL_BASE}/clinica/7/fechamento`, {
      mes: '2026-11', arquivo: pdf('%PDF fechamento'), assinado_por: 'Gerente Teste',
    }), { params: { id: '7' } })
    const r = await salvar()
    expect(r.status).toBe(201)
    expect(fake.insertsEm('clinica_fechamentos')[0]).toMatchObject({
      clinica_id: 7, competencia: '2026-11-01', assinado_por: 'Gerente Teste', arquivo_mime: 'application/pdf', criado_por: 1,
    })
    fake.tabelas.clinica_fechamentos = [{ id: 9 }]
    expect((await salvar()).status).toBe(409)
  })

  it('POST sem arquivo ou sem quem assinou → 400', async () => {
    expect((await FECHAMENTO_SALVAR(formReq(`${URL_BASE}/clinica/7/fechamento`, { mes: '2026-11', assinado_por: 'X' }), { params: { id: '7' } })).status).toBe(400)
    expect((await FECHAMENTO_SALVAR(formReq(`${URL_BASE}/clinica/7/fechamento`, { mes: '2026-11', arquivo: pdf() }), { params: { id: '7' } })).status).toBe(400)
  })

  it('GET /fechamentos/[id]/arquivo devolve o arquivo assinado', async () => {
    const nome = await salvarComprovante(Buffer.from('%PDF assinado'), 'application/pdf')
    fake.tabelas.clinica_fechamentos = [{ id: 9, arquivo_assinado: nome, arquivo_mime: 'application/pdf' }]
    const r = await FECHAMENTO_ARQUIVO(getReq(`${URL_BASE}/fechamentos/9/arquivo`), { params: { id: '9' } })
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('rotas antigas de baixa por seleção', () => {
  it('repasse e comissão → 410, sem mexer em agendamentos', async () => {
    for (const rota of [REPASSE_ANTIGO, COMISSAO_ANTIGA]) {
      const r = await rota(jsonReq('http://localhost/api/admin/clinicas/7/x', { agendamento_ids: [1, 2] }))
      expect(r.status).toBe(410)
      expect((await r.json()).error).toMatch(/Financeiro da clínica/)
    }
    expect(fake.updates).toHaveLength(0)
  })

  it('continuam só para admin', async () => {
    sessao = { userId: 3, role: 'user' }
    expect((await REPASSE_ANTIGO(jsonReq('http://localhost/x', {}))).status).toBe(403)
    expect((await COMISSAO_ANTIGA(semCookie('http://localhost/x'))).status).toBe(401)
  })
})
