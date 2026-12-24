import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { promises as fs, readFileSync } from 'fs'
import os from 'os'
import path from 'path'

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

const sincronizar = vi.fn(async (_c: number, _conta: string) => ({ marcados: [] as number[], desmarcados: [] as number[] }))
const duplicado = vi.fn(async (_s: string | null, _p: string | null) => null as number | null)
vi.mock('@/lib/financeiro-clinicas/dados', async (original) => ({
  ...(await original<typeof import('@/lib/financeiro-clinicas/dados')>()),
  sincronizarBaixas: (c: number, conta: string) => sincronizar(c, conta),
  procurarLancamentoDuplicado: (s: string | null, p: string | null) => duplicado(s, p),
}))

import { fake } from './fake-supabase'
import { argsDe, consultasCom, limparConsultas } from './financeiro-clinicas-espiao'
import { sha256 } from '@/lib/financeiro-clinicas/arquivos'
import {
  contasDoMesmoSentido, linhasDoPixDividido, validarPixDividido, type PixDivididoInput,
} from '@/lib/financeiro-clinicas/pix-dividido'
import {
  extratoDaConta, saldoDaConta, situacaoAluguel, validarNovoLancamento, type Lancamento,
} from '@/lib/financeiro-clinicas/regras'
import { extratoParaClinica } from '@/lib/financeiro-clinicas/portal'
import { montarCsvLancamentos } from '@/lib/financeiro-clinicas/csv'
import { prepararPixDividido, resumoPixDividido, rotuloForma } from '@/components/financeiro-clinicas/util'
import { POST as DIVIDIR } from '@/app/api/admin/financeiro-clinicas/lancamentos/dividido/route'
import { POST as CANCELAR } from '@/app/api/admin/financeiro-clinicas/lancamentos/[id]/cancelar/route'

// PIX dividido (16.16): um PIX pagando aluguel + comissões, com descontos.

const HOJE = '2026-12-24'
const CLINICA_ID = 7

// Caso que motivou a regra: aluguel 509,58 + comissão 970,77 − 154,72 = 1.325,63
const base = (extra: Partial<PixDivididoInput> = {}): PixDivididoInput => ({
  partes: [{ conta: 'aluguel', valor: 509.58 }, { conta: 'comissao', valor: 970.77 }],
  descontos: [
    { conta: 'comissao', valor: 84.72, motivo: 'Compra de produto' },
    { conta: 'comissao', valor: 70, motivo: 'Cobrança errada de exame' },
  ],
  valorPix: 1325.63, data: HOJE, temArquivo: true, ...extra,
})

describe('validarPixDividido', () => {
  it('aceita quando contas − descontos = PIX (sem erro de ponto flutuante)', () => {
    expect(validarPixDividido(base(), HOJE)).toBeNull()
    expect(validarPixDividido(base({
      partes: [{ conta: 'aluguel', valor: 0.1 }, { conta: 'comissao', valor: 0.2 }], descontos: [], valorPix: 0.3,
    }), HOJE)).toBeNull()
  })

  it('recusa quando não fecha, mesmo por um centavo', () => {
    expect(validarPixDividido(base({ valorPix: 1325.64 }), HOJE)).toMatch(/não fecha/)
    // O erro real: somar o aluguel inteiro e esquecer os descontos
    expect(validarPixDividido(base({ descontos: [] }), HOJE)).toMatch(/não fecha/)
  })

  it('não junta contas de sentidos opostos', () => {
    expect(validarPixDividido(base({
      partes: [{ conta: 'repasse', valor: 100 }, { conta: 'comissao', valor: 50 }], descontos: [], valorPix: 150,
    }), HOJE)).toMatch(/não pode juntar/)
    expect(contasDoMesmoSentido('aluguel')).toEqual(['comissao', 'aluguel'])
    expect(contasDoMesmoSentido('repasse')).toEqual(['repasse'])
  })

  it('desconto exige motivo, valor e uma conta do PIX, e não passa do valor da conta', () => {
    const d = (x: object) => base({ descontos: [{ conta: 'comissao', valor: 10, motivo: 'x', ...x }] })
    expect(validarPixDividido(d({ motivo: '  ' }), HOJE)).toMatch(/motivo/)
    expect(validarPixDividido(d({ valor: 0 }), HOJE)).toMatch(/maior que zero/)
    expect(validarPixDividido(d({ valor: NaN }), HOJE)).toMatch(/maior que zero/)
    expect(validarPixDividido(d({ conta: 'repasse' }), HOJE)).toMatch(/uma das contas/)
    expect(validarPixDividido(d({ valor: 971 }), HOJE)).toMatch(/passam do valor/)
  })

  it('exige divisão de verdade, comprovante, data válida e conta sem repetir', () => {
    expect(validarPixDividido(base({ partes: [{ conta: 'comissao', valor: 50 }], descontos: [], valorPix: 50 }), HOJE)).toMatch(/mais de uma conta/)
    expect(validarPixDividido(base({ partes: [] }), HOJE)).toMatch(/cada conta/)
    expect(validarPixDividido(base({ partes: [{ conta: 'comissao', valor: 1 }, { conta: 'comissao', valor: 2 }] }), HOJE)).toMatch(/duas vezes/)
    expect(validarPixDividido(base({ temArquivo: false }), HOJE)).toMatch(/comprovante/)
    expect(validarPixDividido(base({ data: '2026-12-25' }), HOJE)).toMatch(/futuro/)
    expect(validarPixDividido(base({ data: 'x' }), HOJE)).toMatch(/Data/)
    expect(validarPixDividido(base({ valorPix: NaN }), HOJE)).toMatch(/valor do PIX/)
  })

  it('uma conta só com desconto vale', () => {
    expect(validarPixDividido(base({
      partes: [{ conta: 'repasse', valor: 100 }], descontos: [{ conta: 'repasse', valor: 10, motivo: 'ajuste' }], valorPix: 90,
    }), HOJE)).toBeNull()
  })

  it('desconto não entra como lançamento avulso', () => {
    expect(validarNovoLancamento({ conta: 'comissao', tipo: 'desconto', valor: 10, data: HOJE, observacao: 'x', temArquivo: false }, HOJE)).toMatch(/inválido/)
  })
})

describe('linhas do grupo e efeito nas contas', () => {
  const linhas = linhasDoPixDividido(base())
  const lancs: Lancamento[] = linhas.map((l, i) => ({
    id: i + 1, clinica_id: CLINICA_ID, conta: l.conta, tipo: l.tipo, valor: l.valor, data: HOJE,
    forma: l.tipo === 'pagamento' ? 'pix' : null, status: 'confirmado', comprovante_arquivo: 'a.jpg',
    observacao: l.motivo ?? 'anotação interna', cancelado_em: null, grupo_id: 'g1', grupo_total: 1325.63,
  }))
  const exame = [{ chave: 'ag:1', data: '2026-12-01', valor: 970.77, descricao: 'Exames' }]

  it('os pagamentos somam o PIX; os descontos ficam em linhas próprias', () => {
    expect(linhas).toEqual([
      { conta: 'aluguel', tipo: 'pagamento', valor: 509.58, motivo: null },
      { conta: 'comissao', tipo: 'pagamento', valor: 816.05, motivo: null },
      { conta: 'comissao', tipo: 'desconto', valor: 84.72, motivo: 'Compra de produto' },
      { conta: 'comissao', tipo: 'desconto', valor: 70, motivo: 'Cobrança errada de exame' },
    ])
    expect(Math.round(linhas.filter(l => l.tipo === 'pagamento').reduce((s, l) => s + l.valor * 100, 0))).toBe(132563)
  })

  it('conta toda coberta por desconto não ganha pagamento de R$ 0', () => {
    expect(linhasDoPixDividido({
      partes: [{ conta: 'aluguel', valor: 100 }, { conta: 'comissao', valor: 30 }],
      descontos: [{ conta: 'comissao', valor: 30, motivo: 'x' }],
    }).map(l => [l.conta, l.tipo, l.valor])).toEqual([['aluguel', 'pagamento', 100], ['comissao', 'desconto', 30]])
  })

  it('o desconto abate a conta: a comissão fica zerada', () => {
    expect(saldoDaConta(exame, lancs, 'comissao')).toMatchObject({ devido: 970.77, pago: 970.77, saldo: 0 })
  })

  it('desconto no aluguel abate o mês, mas não conta como pago na semana', () => {
    const contrato = [{ id: 1, valor: 100, dia_vencimento: null, vigencia_inicio: '2026-12-01' }]
    const l = (id: number, tipo: Lancamento['tipo'], valor: number): Lancamento => ({ ...lancs[0], id, tipo, valor })
    const s = situacaoAluguel(contrato, [l(1, 'pagamento', 80), l(2, 'desconto', 20)], HOJE)
    expect(s.meses[0].situacao).toBe('quitado')
    expect(s.pagoNaSemana).toBe(80)
  })

  it('a clínica vê o motivo do desconto, mas não a observação interna', () => {
    const e = extratoDaConta(exame, lancs, 'comissao', { inicio: '2026-12-01', fim: '2026-12-31' })
    expect(e.linhas.map(l => l.descricao)).toContain('Pagamento PIX (dividido) — anotação interna')
    const daClinica = extratoParaClinica(e, lancs).linhas.map(l => l.descricao)
    expect(daClinica).toEqual(['Exames', 'Pagamento PIX (dividido)', 'Desconto — Compra de produto', 'Desconto — Cobrança errada de exame'])
  })

  it('planilha identifica o desconto e o total do PIX', () => {
    const csv = montarCsvLancamentos([{
      ...lancs[2], clinica_nome: 'Clínica', assinado_por: null, pix_id_transacao: null, criado_por_nome: null,
      criado_em: null, cancelado_motivo: null, tem_comprovante: true,
    }])
    const linha = csv.split('\r\n')[1]
    expect(linha).toContain(';Desconto;;84,72;')
    expect(linha.endsWith(';Sim;1325,63')).toBe(true)
    expect(rotuloForma({ tipo: 'desconto', forma: null })).toBe('Desconto')
  })
})

describe('formulário', () => {
  const form = {
    partes: { aluguel: '509,58', comissao: '970,77' },
    descontos: [{ conta: 'comissao' as const, valor: '154,72', motivo: ' ajuste ' }],
    valorPix: '1.325,63', data: HOJE, observacao: '', pixId: ' E1 ', temArquivo: true,
  }
  const contas = contasDoMesmoSentido('aluguel')

  it('monta o envio com os textos digitados', () => {
    const p = prepararPixDividido(form, contas, CLINICA_ID, HOJE)
    expect(p.erro).toBeNull()
    expect(JSON.parse(p.campos!.partes)).toEqual([{ conta: 'comissao', valor: '970,77' }, { conta: 'aluguel', valor: '509,58' }])
    expect(JSON.parse(p.campos!.descontos)).toEqual([{ conta: 'comissao', valor: '154,72', motivo: 'ajuste' }])
    expect(p.campos).toMatchObject({ clinica_id: '7', valor: '1.325,63', pix_id_transacao: 'E1' })
  })

  it('valor ilegível vira erro, não some', () => {
    expect(prepararPixDividido({ ...form, partes: { ...form.partes, aluguel: 'abc' } }, contas, CLINICA_ID, HOJE).erro).toMatch(/Aluguel/)
  })

  it('confere ao vivo se fecha e quanto falta', () => {
    expect(resumoPixDividido(form, contas, '1.325,63')).toMatchObject({ esperado: 1325.63, fecha: true })
    expect(resumoPixDividido(form, contas, '1.325,00')).toMatchObject({ diferenca: -0.63, fecha: false })
    expect(resumoPixDividido(form, contas, '')).toMatchObject({ diferenca: null, fecha: false })
  })
})

describe('rotas', () => {
  let dir = ''
  const dirAnterior = process.env.COMPROVANTES_STORAGE_DIR
  const arquivo = () => new File(['%PDF-1.4 pix'], 'pix.pdf', { type: 'application/pdf' })
  const enviar = (extra: Record<string, string | File | undefined> = {}) => {
    const fd = new FormData()
    const campos = {
      clinica_id: String(CLINICA_ID), valor: '1.325,63', data: HOJE, pix_id_transacao: 'E123', arquivo: arquivo(),
      partes: JSON.stringify([{ conta: 'aluguel', valor: '509,58' }, { conta: 'comissao', valor: '970,77' }]),
      descontos: JSON.stringify([{ conta: 'comissao', valor: '154,72', motivo: 'ajuste' }]), ...extra,
    }
    for (const [k, v] of Object.entries(campos)) if (v !== undefined) fd.append(k, v)
    return DIVIDIR(new NextRequest('http://localhost/x', { method: 'POST', headers: { cookie: 'sys_session=x' }, body: fd }))
  }

  beforeEach(async () => {
    fake.reset(); limparConsultas(); sincronizar.mockClear(); duplicado.mockReset(); duplicado.mockResolvedValue(null)
    sessao = { userId: 1, role: 'admin' }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-24T15:00:00Z'))
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'biopet-pix-div-'))
    process.env.COMPROVANTES_STORAGE_DIR = dir
    fake.tabelas.clinicas = [{ id: CLINICA_ID }]
    fake.tabelas.clinica_aluguel = [{ id: 1 }]
  })
  afterEach(async () => {
    vi.useRealTimers()
    if (dirAnterior !== undefined) process.env.COMPROVANTES_STORAGE_DIR = dirAnterior
    else delete process.env.COMPROVANTES_STORAGE_DIR
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('só admin', async () => {
    sessao = { userId: 2, role: 'user' }
    expect((await enviar()).status).toBe(403)
    expect(fake.inserts).toHaveLength(0)
  })

  it('grava o grupo num insert só; hash e ID do PIX só na primeira linha', async () => {
    expect((await enviar()).status).toBe(201)
    expect(fake.inserts).toHaveLength(1)
    const linhas = fake.insertsEm('clinica_lancamentos')
    expect(linhas.map(l => [l.conta, l.tipo, l.forma, l.valor])).toEqual([
      ['aluguel', 'pagamento', 'pix', 509.58], ['comissao', 'pagamento', 'pix', 816.05], ['comissao', 'desconto', null, 154.72],
    ])
    expect(new Set(linhas.map(l => l.grupo_id)).size).toBe(1)
    expect(linhas.every(l => l.grupo_total === 1325.63 && l.comprovante_arquivo && l.status === 'confirmado')).toBe(true)
    expect(linhas.map(l => l.comprovante_sha256)).toEqual([sha256(Buffer.from('%PDF-1.4 pix')), null, null])
    expect(linhas.map(l => l.pix_id_transacao)).toEqual(['E123', null, null])
    expect(linhas[2].observacao).toBe('ajuste')
    expect(sincronizar.mock.calls).toEqual([[CLINICA_ID, 'comissao']])
    expect(await fs.readdir(dir)).toHaveLength(1)
  })

  it('soma que não fecha, JSON quebrado ou falta de comprovante → 400, sem gravar', async () => {
    expect((await enviar({ valor: '1.480,35' })).status).toBe(400)
    expect((await enviar({ partes: '{' })).status).toBe(400)
    expect((await enviar({ partes: '[null]' })).status).toBe(400)
    expect((await enviar({ arquivo: undefined })).status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
    expect(await fs.readdir(dir)).toHaveLength(0)
  })

  it('aluguel sem contrato → 400; comprovante repetido → 409', async () => {
    fake.tabelas.clinica_aluguel = []
    expect((await enviar()).status).toBe(400)
    fake.tabelas.clinica_aluguel = [{ id: 1 }]
    duplicado.mockResolvedValue(3)
    const r = await enviar()
    expect(r.status).toBe(409)
    expect((await r.json()).duplicado_id).toBe(3)
    expect(fake.inserts).toHaveLength(0)
  })

  const cancelar = () => CANCELAR(new NextRequest('http://localhost/x', {
    method: 'POST', headers: { cookie: 'sys_session=x' }, body: JSON.stringify({ motivo: 'errado' }),
  }), { params: Promise.resolve({ id: '10' }) })

  it('cancelar uma parte cancela o PIX inteiro e refaz a baixa das contas do grupo', async () => {
    // Cancelado pela linha do aluguel: a comissão do mesmo PIX também volta
    fake.tabelas.clinica_lancamentos = [
      { id: 10, clinica_id: CLINICA_ID, conta: 'aluguel', status: 'confirmado', cancelado_em: null, grupo_id: 'g1' },
      { id: 11, clinica_id: CLINICA_ID, conta: 'comissao', status: 'confirmado', cancelado_em: null, grupo_id: 'g1' },
    ]
    const r = await cancelar()
    expect(await r.json()).toMatchObject({ ok: true, cancelados: 2 })
    const upd = consultasCom('clinica_lancamentos', 'update')
    expect(argsDe(upd[0], 'eq')).toEqual(['grupo_id', 'g1'])
    expect(argsDe(upd[0], 'is')).toEqual(['cancelado_em', null])
    expect(sincronizar.mock.calls).toEqual([[CLINICA_ID, 'comissao']])
  })

  it('lançamento avulso continua cancelado só pelo próprio id', async () => {
    fake.tabelas.clinica_lancamentos = [
      { id: 10, clinica_id: CLINICA_ID, conta: 'comissao', status: 'confirmado', cancelado_em: null, grupo_id: null },
    ]
    await cancelar()
    expect(argsDe(consultasCom('clinica_lancamentos', 'update')[0], 'eq')).toEqual(['id', 10])
  })
})

describe('migration v62', () => {
  const sql = readFileSync(path.join(process.cwd(), 'supabase/migration_v62_pix_dividido.sql'), 'utf8')
  it('libera o tipo desconto só dentro de grupo e não mexe nas travas de duplicidade', () => {
    expect(sql).toMatch(/'saldo_inicial', 'desconto'\)/)
    expect(sql).toMatch(/tipo <> 'desconto' OR \(grupo_id IS NOT NULL/)
    expect(sql).not.toMatch(/DROP INDEX|DROP TABLE|DELETE FROM/i)
  })
})
