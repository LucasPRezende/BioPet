import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'

// Extras do financeiro das clínicas: exportação CSV, portal da clínica
// (somente leitura, sem vazar dado interno) e alertas do dashboard.

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

// Sessão da clínica (portal): cookie "clinica_session" = "sessao-<id>".
let clinicaLogada: number | null = 7
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) =>
      nome === 'clinica_session' && clinicaLogada !== null ? { value: `sessao-${clinicaLogada}` } : undefined,
  }),
}))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async (token: string) => {
    const id = parseInt(token.replace('sessao-', ''))
    return isNaN(id) ? null : { clinicaId: id, primeiraSenha: false }
  },
}))

vi.mock('@/lib/estoque', () => ({
  resumoEstoque: async () => [],
  precisaRepor: () => false,
  DIAS_ALERTA_VALIDADE: 30,
}))

import { fake } from './fake-supabase'
import { consultasCom, limparConsultas } from './financeiro-clinicas-espiao'
import {
  BOM, celulaCsv, dataCsv, dataHoraCsv, lancamentosDoPeriodo, montarCsvLancamentos, neutralizarFormula,
  nomeArquivoExportacao, valorCsv, type LancamentoExportavel,
} from '@/lib/financeiro-clinicas/csv'
import { alertasFinanceiroClinicas, diasEntre, mesAnterior, type EntradaAlertasFinanceiro } from '@/lib/financeiro-clinicas/alertas'
import type { Lancamento } from '@/lib/financeiro-clinicas/regras'
import { salvarComprovante } from '@/lib/financeiro-clinicas/arquivos'
import { GET as EXPORTAR } from '@/app/api/admin/financeiro-clinicas/exportar/route'
import { GET as PORTAL } from '@/app/api/clinica/financeiro/route'
import { GET as PORTAL_COMPROVANTE } from '@/app/api/clinica/financeiro/comprovante/[id]/route'
import { GET as ALERTAS } from '@/app/api/admin/dashboard/alertas/route'

const CLINICA_ID = 7

const exportavel = (extra: Partial<LancamentoExportavel> = {}): LancamentoExportavel => ({
  id: 1, clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', conta: 'repasse', tipo: 'pagamento',
  forma: 'pix', valor: 150, data: '2026-12-10', status: 'confirmado', assinado_por: null,
  pix_id_transacao: 'E123', observacao: null, criado_por_nome: 'Usuária Teste',
  criado_em: '2026-12-10T13:05:00Z', cancelado_em: null, cancelado_motivo: null, tem_comprovante: true,
  ...extra,
})

const lanc = (extra: Partial<Lancamento> = {}): Lancamento => ({
  id: 1, clinica_id: CLINICA_ID, conta: 'repasse', tipo: 'pagamento', valor: 100, data: '2026-12-10',
  forma: 'pix', status: 'confirmado', comprovante_arquivo: 'x.pdf', observacao: null, cancelado_em: null,
  ...extra,
})

// ── CSV (puro) ───────────────────────────────────────────────────────────────

describe('CSV dos lançamentos', () => {
  it('começa com BOM, usa ";" e CRLF, vírgula decimal e datas dd/mm/aaaa', () => {
    const csv = montarCsvLancamentos([exportavel({ valor: 1234.5 })])
    expect(csv.startsWith(BOM)).toBe(true)
    const linhas = csv.slice(1).split('\r\n')
    expect(linhas[0]).toBe('Data;Clínica;Conta;Tipo;Forma;Valor;Situação;Quem assinou;ID da transação;Observação;Lançado por;Lançado em;Cancelado em;Motivo do cancelamento;Tem comprovante;Total do PIX dividido')
    // 13:05 UTC = 10:05 em Brasília
    expect(linhas[1]).toBe('10/12/2026;Clínica Exemplo;Repasse dos exames;Pagamento;PIX;1234,50;Confirmado;;E123;;Usuária Teste;10/12/2026 10:05;;;Sim;')
    expect(linhas[2]).toBe('') // termina com CRLF
  })

  it('situação: confirmado, aguardando assinatura e cancelado (com motivo)', () => {
    const csv = montarCsvLancamentos([
      exportavel({ id: 1, forma: 'dinheiro', status: 'aguardando_assinatura', tem_comprovante: false, pix_id_transacao: null }),
      exportavel({ id: 2, cancelado_em: '2026-12-11T02:30:00Z', cancelado_motivo: 'Lançado em dobro' }),
      exportavel({ id: 3, tipo: 'saldo_inicial', forma: null, conta: 'aluguel', observacao: 'Planilha antiga' }),
    ])
    const [, l1, l2, l3] = csv.slice(1).split('\r\n')
    expect(l1).toContain(';Dinheiro;150,00;Aguardando assinatura;')
    expect(l1.endsWith(';Não;')).toBe(true)
    // 02:30 UTC do dia 11 = 23:30 do dia 10 em Brasília
    expect(l2).toContain(';Cancelado;')
    expect(l2).toContain(';10/12/2026 23:30;Lançado em dobro;Sim;')
    expect(l3).toContain(';Aluguel;Saldo inicial;;150,00;Confirmado;;E123;Planilha antiga;')
  })

  it('escapa aspas, ";" e quebras de linha', () => {
    expect(celulaCsv('a;b')).toBe('"a;b"')
    expect(celulaCsv('diz "oi"')).toBe('"diz ""oi"""')
    expect(celulaCsv('linha1\nlinha2')).toBe('"linha1\nlinha2"')
    expect(celulaCsv('linha1\r\nlinha2')).toBe('"linha1\r\nlinha2"')
    expect(celulaCsv(null)).toBe('')
    const csv = montarCsvLancamentos([exportavel({ observacao: 'pago; "metade"\nresto depois' })])
    expect(csv).toContain(';"pago; ""metade""\nresto depois";')
  })

  it('neutraliza injeção de fórmula (= + - @, tab e CR no início)', () => {
    for (const v of ['=1+1', '+5', '-2', '@SUM(A1)', '\tx', '\rx']) {
      expect(neutralizarFormula(v)).toBe(`'${v}`)
    }
    expect(neutralizarFormula('normal')).toBe('normal')
    expect(neutralizarFormula('1=1')).toBe('1=1')
    expect(celulaCsv('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`)
    const csv = montarCsvLancamentos([exportavel({ observacao: '=cmd|calc', assinado_por: '@fulano', clinica_nome: '-Clínica' })])
    expect(csv).toContain(";'=cmd|calc;")
    expect(csv).toContain(";'@fulano;")
    expect(csv).toContain(";'-Clínica;")
  })

  it('helpers de valor, data e período', () => {
    expect(valorCsv(0.1 + 0.2)).toBe('0,30')
    expect(valorCsv(80)).toBe('80,00')
    expect(dataCsv('2026-01-05')).toBe('05/01/2026')
    expect(dataCsv(null)).toBe('')
    expect(dataHoraCsv('nada')).toBe('')
    expect(nomeArquivoExportacao('2026-12-01', '2026-12-31')).toBe('financeiro-clinicas_2026-12-01_2026-12-31.csv')
    const itens = [
      exportavel({ id: 3, data: '2026-12-31', clinica_nome: 'B' }),
      exportavel({ id: 2, data: '2026-12-01', clinica_nome: 'B' }),
      exportavel({ id: 1, data: '2026-12-01', clinica_nome: 'A' }),
      exportavel({ id: 4, data: '2026-11-30' }),
      exportavel({ id: 5, data: '2027-01-01' }),
    ]
    expect(lancamentosDoPeriodo(itens, '2026-12-01', '2026-12-31').map(l => l.id)).toEqual([1, 2, 3])
  })
})

// ── Alertas (puro) ───────────────────────────────────────────────────────────

const entrada = (extra: Partial<EntradaAlertasFinanceiro> = {}): EntradaAlertasFinanceiro => ({
  hoje: '2026-12-14',
  clinicas: [{ id: CLINICA_ID, nome: 'Clínica Exemplo' }, { id: 8, nome: 'Clínica Teste' }],
  lancamentos: [],
  contratos: [],
  cobrancas: [],
  fechamentos: [],
  ...extra,
})

describe('alertas do financeiro das clínicas', () => {
  it('diasEntre e mesAnterior', () => {
    expect(diasEntre('2026-12-12', '2026-12-14')).toBe(2)
    expect(diasEntre('2026-02-28', '2026-03-01')).toBe(1)
    expect(mesAnterior('2026-01')).toBe('2025-12')
    expect(mesAnterior('2026-12')).toBe('2026-11')
  })

  it('dinheiro aguardando assinatura: só a partir de 2 dias, não cancelado', () => {
    const r = alertasFinanceiroClinicas(entrada({
      lancamentos: [
        lanc({ id: 1, forma: 'dinheiro', status: 'aguardando_assinatura', data: '2026-12-13', valor: 50 }), // 1 dia
        lanc({ id: 2, forma: 'dinheiro', status: 'aguardando_assinatura', data: '2026-12-12', valor: 60 }), // 2 dias
        lanc({ id: 3, forma: 'dinheiro', status: 'aguardando_assinatura', data: '2026-12-01', valor: 70, clinica_id: 8 }),
        lanc({ id: 4, forma: 'dinheiro', status: 'aguardando_assinatura', data: '2026-12-01', cancelado_em: '2026-12-02T10:00:00Z' }),
        lanc({ id: 5, forma: 'dinheiro', status: 'confirmado', data: '2026-12-01' }),
      ],
    }))
    expect(r.aguardando_assinatura).toEqual([
      { id: 3, clinica_id: 8, clinica_nome: 'Clínica Teste', valor: 70, data: '2026-12-01', dias: 13 },
      { id: 2, clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', valor: 60, data: '2026-12-12', dias: 2 },
    ])
  })

  it('aluguel em aberto: vencido ou vencendo em até 5 dias; quitado ou longe do vencimento não entra', () => {
    const contrato = { id: 1, clinica_id: CLINICA_ID, valor: 1000, dia_vencimento: 10, vigencia_inicio: '2026-11-01', removido_em: null }
    // Nov quitado (1000) + 300 em dezembro → dez parcial, venceu dia 10
    const pagos = [
      lanc({ id: 1, conta: 'aluguel', valor: 1000, data: '2026-11-08' }),
      lanc({ id: 2, conta: 'aluguel', valor: 300, data: '2026-12-05' }),
    ]
    const r = alertasFinanceiroClinicas(entrada({ contratos: [contrato], lancamentos: pagos }))
    expect(r.aluguel_em_aberto).toEqual([
      { clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', competencia: '2026-12', falta: 700, vencimento: '2026-12-10', vencido: true },
    ])

    // Vence dia 19: hoje 14 → faltam 5 dias → entra (não vencido)
    const c19 = { ...contrato, dia_vencimento: 19 }
    const r5 = alertasFinanceiroClinicas(entrada({ contratos: [c19], lancamentos: [pagos[0]] }))
    expect(r5.aluguel_em_aberto).toEqual([
      { clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', competencia: '2026-12', falta: 1000, vencimento: '2026-12-19', vencido: false },
    ])
    // Vence dia 20: faltam 6 dias → ainda não
    const c20 = { ...contrato, dia_vencimento: 20 }
    expect(alertasFinanceiroClinicas(entrada({ contratos: [c20], lancamentos: [pagos[0]] })).aluguel_em_aberto).toEqual([])
    // Vence hoje (dia 14): entra, não vencido
    const c14 = { ...contrato, dia_vencimento: 14 }
    expect(alertasFinanceiroClinicas(entrada({ contratos: [c14], lancamentos: [pagos[0]] })).aluguel_em_aberto[0].vencido).toBe(false)
    // Tudo pago: nada
    const tudo = [pagos[0], lanc({ id: 3, conta: 'aluguel', valor: 1000, data: '2026-12-05' })]
    expect(alertasFinanceiroClinicas(entrada({ contratos: [contrato], lancamentos: tudo })).aluguel_em_aberto).toEqual([])
    // Contrato removido: nada
    expect(alertasFinanceiroClinicas(entrada({ contratos: [{ ...contrato, removido_em: '2026-12-01T00:00:00Z' }] })).aluguel_em_aberto).toEqual([])
  })

  it('dinheiro aguardando não abate o aluguel (fora do saldo)', () => {
    const contrato = { id: 1, clinica_id: CLINICA_ID, valor: 500, dia_vencimento: 10, vigencia_inicio: '2026-12-01', removido_em: null }
    const r = alertasFinanceiroClinicas(entrada({
      contratos: [contrato],
      lancamentos: [lanc({ id: 9, conta: 'aluguel', forma: 'dinheiro', status: 'aguardando_assinatura', valor: 500, data: '2026-12-09' })],
    }))
    expect(r.aluguel_em_aberto.map(a => a.falta)).toEqual([500])
  })

  it('fechamento pendente: só a partir do dia 5, com movimento no mês anterior e sem fechamento ativo', () => {
    const base = {
      cobrancas: [{ clinica_id: CLINICA_ID, data: '2026-11-20' }],
      lancamentos: [lanc({ id: 1, clinica_id: 8, data: '2026-11-03' })],
    }
    // Dia 4: ainda não cobra
    expect(alertasFinanceiroClinicas(entrada({ ...base, hoje: '2026-12-04' })).fechamento_pendente).toEqual([])
    // Dia 5: as duas clínicas
    expect(alertasFinanceiroClinicas(entrada({ ...base, hoje: '2026-12-05' })).fechamento_pendente).toEqual([
      { clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', competencia: '2026-11' },
      { clinica_id: 8, clinica_nome: 'Clínica Teste', competencia: '2026-11' },
    ])
    // Fechamento assinado da clínica 7; o removido da 8 não conta
    const r = alertasFinanceiroClinicas(entrada({
      ...base, hoje: '2026-12-05',
      fechamentos: [
        { clinica_id: CLINICA_ID, competencia: '2026-11-01', removido_em: null },
        { clinica_id: 8, competencia: '2026-11-01', removido_em: '2026-12-02T00:00:00Z' },
      ],
    }))
    expect(r.fechamento_pendente.map(f => f.clinica_id)).toEqual([8])
    // Fechamento de outro mês não serve
    const r2 = alertasFinanceiroClinicas(entrada({
      ...base, hoje: '2026-12-05', fechamentos: [{ clinica_id: CLINICA_ID, competencia: '2026-10-01' }],
    }))
    expect(r2.fechamento_pendente.map(f => f.clinica_id)).toEqual([CLINICA_ID, 8])
  })

  it('fechamento pendente: movimento fora do mês anterior ou lançamento cancelado não contam; aluguel conta', () => {
    const r = alertasFinanceiroClinicas(entrada({
      hoje: '2026-12-10',
      cobrancas: [{ clinica_id: CLINICA_ID, data: '2026-12-02' }, { clinica_id: CLINICA_ID, data: '2026-10-31' }],
      lancamentos: [lanc({ id: 1, clinica_id: 8, data: '2026-11-03', cancelado_em: '2026-11-04T00:00:00Z' })],
    }))
    expect(r.fechamento_pendente).toEqual([])

    const comAluguel = alertasFinanceiroClinicas(entrada({
      hoje: '2026-12-10',
      contratos: [{ id: 1, clinica_id: 8, valor: 500, dia_vencimento: null, vigencia_inicio: '2026-11-01', removido_em: null }],
    }))
    expect(comAluguel.fechamento_pendente).toEqual([{ clinica_id: 8, clinica_nome: 'Clínica Teste', competencia: '2026-11' }])

    // Virada de ano: em janeiro cobra dezembro
    const jan = alertasFinanceiroClinicas(entrada({ hoje: '2027-01-06', cobrancas: [{ clinica_id: CLINICA_ID, data: '2026-12-31' }] }))
    expect(jan.fechamento_pendente).toEqual([{ clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', competencia: '2026-12' }])
  })
})

// ── Rotas ────────────────────────────────────────────────────────────────────

let dir = ''
const dirAnterior = process.env.COMPROVANTES_STORAGE_DIR

const SHA = 'a'.repeat(64)
const lancRow = (extra: Record<string, unknown> = {}) => ({
  id: 5, clinica_id: CLINICA_ID, conta: 'repasse', tipo: 'pagamento', valor: 80, data: '2026-12-10',
  forma: 'pix', status: 'confirmado', comprovante_arquivo: 'arquivo-interno.pdf', comprovante_mime: 'application/pdf',
  comprovante_sha256: SHA, pix_id_transacao: 'E999', assinado_por: null,
  leitura_ia: { pagador_nome: 'Fulano Leitura', valor: 80 }, observacao: 'Pagamento parcial',
  criado_por: 1, criado_em: '2026-12-10T12:00:00Z', confirmado_em: null, confirmado_por: 2,
  cancelado_em: null, cancelado_por: null, cancelado_motivo: null,
  ...extra,
})

beforeEach(async () => {
  fake.reset()
  limparConsultas()
  sessao = { userId: 1, role: 'admin' }
  clinicaLogada = CLINICA_ID
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T15:00:00Z'))
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'biopet-fin-extras-'))
  process.env.COMPROVANTES_STORAGE_DIR = dir
  fake.tabelas.clinicas = [{ id: CLINICA_ID, nome: 'Clínica Exemplo' }]
  fake.tabelas.system_users = [{ id: 1, nome: 'Usuária Interna' }, { id: 2, nome: 'Outra Usuária' }]
})

afterEach(async () => {
  vi.useRealTimers()
  if (dirAnterior !== undefined) process.env.COMPROVANTES_STORAGE_DIR = dirAnterior
  else delete process.env.COMPROVANTES_STORAGE_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

const URL_EXPORTAR = 'http://localhost/api/admin/financeiro-clinicas/exportar'
const adminReq = (url: string) => new NextRequest(url, { headers: { cookie: 'sys_session=x' } })

describe('GET /api/admin/financeiro-clinicas/exportar', () => {
  it('401 sem cookie, 403 para não-admin', async () => {
    expect((await EXPORTAR(new NextRequest(URL_EXPORTAR))).status).toBe(401)
    sessao = { userId: 3, role: 'user' }
    expect((await EXPORTAR(adminReq(URL_EXPORTAR))).status).toBe(403)
    sessao = null
    expect((await EXPORTAR(adminReq(URL_EXPORTAR))).status).toBe(401)
  })

  it('400 com período ou clínica inválidos', async () => {
    expect((await EXPORTAR(adminReq(`${URL_EXPORTAR}?inicio=2026-12-31&fim=2026-12-01`))).status).toBe(400)
    expect((await EXPORTAR(adminReq(`${URL_EXPORTAR}?inicio=2026-02-30&fim=2026-03-01`))).status).toBe(400)
    expect((await EXPORTAR(adminReq(`${URL_EXPORTAR}?clinica_id=abc`))).status).toBe(400)
  })

  it('CSV do período com cancelados e aguardando, BOM e nome do arquivo', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 5 }),
      lancRow({ id: 6, forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null, pix_id_transacao: null, data: '2026-12-11' }),
      lancRow({ id: 7, cancelado_em: '2026-12-12T15:00:00Z', cancelado_por: 2, cancelado_motivo: 'Duplicado', data: '2026-12-12' }),
      lancRow({ id: 8, data: '2026-11-30' }),                 // fora do período
      lancRow({ id: 9, clinica_id: 8, data: '2026-12-13' }),  // outra clínica, sem nome cadastrado
    ]
    const res = await EXPORTAR(adminReq(`${URL_EXPORTAR}?inicio=2026-12-01&fim=2026-12-31`))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="financeiro-clinicas_2026-12-01_2026-12-31.csv"')
    expect(res.headers.get('cache-control')).toBe('private, no-store')

    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    const texto = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    const linhas = texto.slice(1).trim().split('\r\n')
    expect(linhas).toHaveLength(5) // cabeçalho + 4 lançamentos do período
    expect(linhas[1]).toBe('10/12/2026;Clínica Exemplo;Repasse dos exames;Pagamento;PIX;80,00;Confirmado;;E999;Pagamento parcial;Usuária Interna;10/12/2026 09:00;;;Sim;')
    expect(linhas[2]).toContain(';Dinheiro;80,00;Aguardando assinatura;')
    expect(linhas[3]).toContain(';Cancelado;')
    expect(linhas[3]).toContain(';Duplicado;')
    expect(linhas[4]).toContain('13/12/2026;Clínica #8;')
    expect(texto).not.toContain('30/11/2026')
  })

  it('padrão é o mês corrente', async () => {
    const res = await EXPORTAR(adminReq(URL_EXPORTAR))
    expect(res.headers.get('content-disposition')).toContain('financeiro-clinicas_2026-12-01_2026-12-31.csv')
  })
})

const portalReq = (q = '') => new NextRequest(`http://localhost/api/clinica/financeiro${q}`)

describe('GET /api/clinica/financeiro (portal)', () => {
  it('401 sem sessão da clínica', async () => {
    clinicaLogada = null
    expect((await PORTAL(portalReq())).status).toBe(401)
  })

  it('400 com período inválido', async () => {
    expect((await PORTAL(portalReq('?inicio=2026-12-31&fim=2026-12-01'))).status).toBe(400)
  })

  it('devolve saldos/extratos/pagamentos sem leitura da IA, nomes e ids de usuárias, sha e arquivo interno', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 5 }),
      lancRow({ id: 6, cancelado_em: '2026-12-12T15:00:00Z', cancelado_por: 2, cancelado_motivo: 'Duplicado', comprovante_sha256: 'b'.repeat(64), pix_id_transacao: 'E888' }),
      lancRow({ id: 10, clinica_id: 8 }), // outra clínica: não aparece
    ]
    fake.tabelas.clinica_fechamentos = [{
      id: 3, clinica_id: CLINICA_ID, competencia: '2026-11-01', assinado_por: 'Responsável Exemplo',
      observacao: null, criado_por: 1, criado_em: '2026-12-05T10:00:00Z', removido_em: null,
    }]
    const res = await PORTAL(portalReq('?inicio=2026-12-01&fim=2026-12-31'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const json = await res.json()
    const bruto = JSON.stringify(json)

    for (const proibido of ['leitura_ia', 'Fulano Leitura', 'Usuária Interna', 'Outra Usuária', 'criado_por', 'confirmado_por',
      'cancelado_por', SHA, 'comprovante_sha256', 'arquivo-interno.pdf', 'comprovante_arquivo', 'pix_id_transacao', 'E999']) {
      expect(bruto).not.toContain(proibido)
    }

    expect(json.clinica).toEqual({ id: CLINICA_ID, nome: 'Clínica Exemplo' })
    expect(json.periodo).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' })
    expect(json.contas.repasse.saldo).toEqual({ devido: 0, pago: 80, saldo: -80, aguardando: 0 })
    expect(json.contas.aluguel).toBeNull()
    expect(json.lancamentos.map((l: { id: number }) => l.id).sort()).toEqual([5, 6])
    const l5 = json.lancamentos.find((l: { id: number }) => l.id === 5)
    expect(l5).toEqual({
      id: 5, conta: 'repasse', tipo: 'pagamento', forma: 'pix', valor: 80, data: '2026-12-10', status: 'confirmado',
      assinado_por: null, tem_comprovante: true, cancelado: false,
    })
    const l6 = json.lancamentos.find((l: { id: number }) => l.id === 6)
    expect(l6.cancelado).toBe(true)
    expect(json.fechamentos).toEqual([{ id: 3, competencia: '2026-11', assinado_por: 'Responsável Exemplo', criado_em: '2026-12-05T10:00:00Z' }])
  })

  it('não mostra observação interna nem motivo de cancelamento (lançamentos e descrições do extrato)', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 5, observacao: 'Nota interna do PIX' }),
      lancRow({ id: 6, forma: 'dinheiro', observacao: 'Nota interna do dinheiro', cancelado_em: '2026-12-12T15:00:00Z', cancelado_motivo: 'Motivo interno' }),
      lancRow({ id: 7, tipo: 'pagamento_anterior', forma: null, comprovante_arquivo: null, valor: 10, data: '2026-12-03', observacao: 'Nota interna anterior' }),
      lancRow({ id: 8, conta: 'comissao', tipo: 'saldo_inicial', forma: null, comprovante_arquivo: null, valor: 30, data: '2026-12-02', observacao: 'Nota interna do saldo' }),
      lancRow({ id: 9, conta: 'comissao', tipo: 'saldo_inicial', forma: null, comprovante_arquivo: null, valor: 40, data: '2026-12-02', observacao: 'Nota interna cancelada', cancelado_em: '2026-12-04T10:00:00Z', cancelado_motivo: 'Saldo digitado errado' }),
    ]
    const json = await (await PORTAL(portalReq('?inicio=2026-12-01&fim=2026-12-31'))).json()
    const bruto = JSON.stringify(json)
    for (const proibido of ['Nota interna', 'Motivo interno', 'Saldo digitado errado', 'observacao', 'cancelado_motivo']) {
      expect(bruto).not.toContain(proibido)
    }
    const descr = (conta: 'repasse' | 'comissao') =>
      json.contas[conta].extrato.linhas.map((l: { descricao: string; tipo: string }) => [l.tipo, l.descricao])
    expect(descr('repasse')).toEqual([
      ['pagamento', 'Pagamento anterior ao sistema'],
      ['pagamento', 'Pagamento PIX'],
      ['cancelado', 'Pagamento em dinheiro'],
    ])
    expect(descr('comissao')).toEqual([
      ['cobranca', 'Saldo inicial'],
      ['cancelado', 'Saldo inicial'],
    ])
    // Valores e saldos continuam iguais aos do admin
    expect(json.contas.comissao.saldo).toEqual({ devido: 30, pago: 0, saldo: 30, aguardando: 0 })
  })

  it('aluguel aparece com meses e contratos (sem dados internos do contrato)', async () => {
    fake.tabelas.clinica_aluguel = [{
      id: 1, clinica_id: CLINICA_ID, valor: 1000, dia_vencimento: 10, vigencia_inicio: '2026-12-01',
      observacao: 'Nota interna do contrato', criado_em: '2026-12-01T10:00:00Z', removido_em: null,
    }]
    const json = await (await PORTAL(portalReq())).json()
    expect(json.contas.aluguel.situacao.meses).toHaveLength(1)
    expect(json.contas.aluguel.contratos).toEqual([{ id: 1, valor: 1000, dia_vencimento: 10, vigencia_inicio: '2026-12-01' }])
    expect(JSON.stringify(json)).not.toContain('Nota interna do contrato')
  })
})

describe('GET /api/clinica/financeiro/comprovante/[id] (portal)', () => {
  const pedir = (id: string) => PORTAL_COMPROVANTE(new NextRequest(`http://localhost/api/clinica/financeiro/comprovante/${id}`), { params: { id } })

  it('401 sem sessão', async () => {
    clinicaLogada = null
    expect((await pedir('5')).status).toBe(401)
  })

  it('serve o comprovante da própria clínica inline, sem cache e com nosniff', async () => {
    const nome = await salvarComprovante(Buffer.from('%PDF-1.4 comprovante'), 'application/pdf')
    fake.tabelas.clinica_lancamentos = [{ id: 5, clinica_id: CLINICA_ID, comprovante_arquivo: nome, comprovante_mime: 'application/pdf' }]
    const res = await pedir('5')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="comprovante-5.pdf"')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('%PDF-1.4 comprovante')
  })

  it('lançamento de outra clínica → 404 (mesmo com o arquivo existindo)', async () => {
    const nome = await salvarComprovante(Buffer.from('%PDF-1.4 de outra'), 'application/pdf')
    fake.tabelas.clinica_lancamentos = [{ id: 5, clinica_id: 8, comprovante_arquivo: nome, comprovante_mime: 'application/pdf' }]
    expect((await pedir('5')).status).toBe(404)
  })

  it('sem comprovante, id inválido ou inexistente → 404', async () => {
    fake.tabelas.clinica_lancamentos = [{ id: 5, clinica_id: CLINICA_ID, comprovante_arquivo: null, comprovante_mime: null }]
    expect((await pedir('5')).status).toBe(404)
    expect((await pedir('abc')).status).toBe(404)
    fake.tabelas.clinica_lancamentos = []
    expect((await pedir('5')).status).toBe(404)
  })
})

describe('GET /api/admin/dashboard/alertas — financeiro_clinicas', () => {
  it('traz os alertas do financeiro junto com os outros', async () => {
    fake.tabelas.clinica_lancamentos = [
      lancRow({ id: 6, forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null, data: '2026-12-10' }),
    ]
    const res = await ALERTAS(adminReq('http://localhost/api/admin/dashboard/alertas'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.financeiro_clinicas).toEqual({
      aguardando_assinatura: [{ id: 6, clinica_id: CLINICA_ID, clinica_nome: 'Clínica Exemplo', valor: 80, data: '2026-12-10', dias: 4 }],
      aluguel_em_aberto: [],
      fechamento_pendente: [],
    })
    expect(json.falta_pagamento).toBe(0)
  })

  it('busca só os fechamentos da competência do mês anterior', async () => {
    await ALERTAS(adminReq('http://localhost/api/admin/dashboard/alertas'))
    const [q] = consultasCom('clinica_fechamentos', 'select')
    expect(q.chamadas).toContainEqual(['eq', 'competencia', '2026-11-01'])
    expect(q.chamadas).toContainEqual(['is', 'removido_em', null])
  })

  it('falha no financeiro não derruba os outros alertas (listas vazias)', async () => {
    fake.erros.clinica_lancamentos = 'tabela não existe'
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await ALERTAS(adminReq('http://localhost/api/admin/dashboard/alertas'))
    erro.mockRestore()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.financeiro_clinicas).toEqual({ aguardando_assinatura: [], aluguel_em_aberto: [], fechamento_pendente: [] })
    expect(json).toHaveProperty('falta_laudo', 0)
    expect(json).toHaveProperty('estoque_baixo')
  })
})
