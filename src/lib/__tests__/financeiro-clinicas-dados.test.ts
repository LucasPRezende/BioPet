import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

import { fake } from './fake-supabase'
import { argsDe, consultasCom, limparConsultas } from './financeiro-clinicas-espiao'
import {
  cobrancasComissao, cobrancasRepasse, carregarFinanceiroClinica, montarResumoClinicas,
  sincronizarBaixas, type AgendamentoFinanceiro,
} from '@/lib/financeiro-clinicas/dados'
import { itensComissaoClinica } from '@/lib/comissao-exame'
import type { Lancamento } from '@/lib/financeiro-clinicas/regras'

// Financeiro das clínicas: de agendamento para cobrança, resumo e baixa
// automática dos exames pelo extrato.

const CLINICA = 7
const HOJE = '2026-12-14'

const ag = (extra: Partial<AgendamentoFinanceiro> = {}): AgendamentoFinanceiro => ({
  id: 1, clinica_id: CLINICA, comissao_clinica_id: null, status: 'concluido',
  status_pagamento: 'a_receber', forma_pagamento: 'pix', pagamento_responsavel: 'clinica',
  valor: 100, data_hora: '2026-10-05T09:00:00', tipo_exame: 'Hemograma',
  repasse_confirmado: false, repasse_via_extrato: false,
  comissao_clinica_confirmada: false, comissao_via_extrato: false,
  pets: { nome: 'Pet Teste' },
  ...extra,
})

const agComissao = (extra: Partial<AgendamentoFinanceiro> = {}): AgendamentoFinanceiro => ag({
  clinica_id: null, comissao_clinica_id: CLINICA, pagamento_responsavel: 'tutor', status_pagamento: 'pago',
  agendamento_testes_rapidos: [{ comissao: 30, testes_rapidos: { nome: 'FIV/FeLV' } }],
  agendamento_exames: [{ tipo_exame: 'Hemograma', comissao_clinica: 0 }],
  ...extra,
})

const lanc = (extra: Partial<Lancamento> = {}): Lancamento => ({
  id: 1, clinica_id: CLINICA, conta: 'repasse', tipo: 'pagamento', valor: 100, data: '2026-11-01',
  forma: 'pix', status: 'confirmado', comprovante_arquivo: 'x.pdf', observacao: null, cancelado_em: null,
  ...extra,
})

beforeEach(() => {
  fake.reset()
  limparConsultas()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T15:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('cobranças de repasse (clínica deve à BioPet)', () => {
  it('exame que a clínica cobrou do tutor, a receber, entra na data do exame', () => {
    expect(cobrancasRepasse([ag()], CLINICA, HOJE)).toEqual([
      { chave: 'ag:1', data: '2026-10-05', valor: 100, descricao: 'Pet Teste — Hemograma', agendamento_id: 1 },
    ])
  })

  it('descrição não leva nome de tutor', () => {
    const c = cobrancasRepasse([ag({ tutores: { nome: 'Fulano' } } as Partial<AgendamentoFinanceiro>)], CLINICA, HOJE)
    expect(c[0].descricao).not.toMatch(/Fulano/)
  })

  it('pago à clínica (status pago_clinica) também é devido', () => {
    expect(cobrancasRepasse([ag({ status_pagamento: 'pago_clinica' })], CLINICA, HOJE)).toHaveLength(1)
  })

  it('fica de fora: outra clínica, tutor paga, cancelado, faltou, pendente, pago, valor zero, exame futuro', () => {
    const fora = [
      ag({ id: 2, clinica_id: 8 }),
      ag({ id: 3, pagamento_responsavel: 'tutor' }),
      ag({ id: 4, status: 'cancelado' }),
      ag({ id: 5, status: 'faltou' }),
      ag({ id: 6, status_pagamento: 'pendente' }),
      ag({ id: 7, status_pagamento: 'pago' }),
      ag({ id: 8, valor: 0 }),
      ag({ id: 9, valor: null }),
      ag({ id: 10, data_hora: '2026-12-15T08:00:00' }),
    ]
    expect(cobrancasRepasse(fora, CLINICA, HOJE)).toEqual([])
  })

  it('exame de hoje entra', () => {
    expect(cobrancasRepasse([ag({ data_hora: '2026-12-14T18:00:00' })], CLINICA, HOJE)).toHaveLength(1)
  })

  it('confirmado fora do extrato não entra; confirmado pelo extrato continua na conta', () => {
    expect(cobrancasRepasse([ag({ repasse_confirmado: true, repasse_via_extrato: false })], CLINICA, HOJE)).toEqual([])
    expect(cobrancasRepasse([ag({ repasse_confirmado: true, repasse_via_extrato: true, status_pagamento: 'pago_clinica' })], CLINICA, HOJE))
      .toHaveLength(1)
  })
})

describe('cobranças de comissão (BioPet deve à clínica)', () => {
  it('BioPet recebeu do tutor: valor e nome do que gera comissão', () => {
    expect(cobrancasComissao([agComissao()], CLINICA, HOJE)).toEqual([
      { chave: 'ag:1', data: '2026-10-05', valor: 30, descricao: 'Pet Teste — FIV/FeLV', agendamento_id: 1 },
    ])
  })

  it('soma sub-exames e linhas de exame com comissão', () => {
    const a = agComissao({ agendamento_exames: [{ tipo_exame: 'Hemograma', comissao_clinica: 12.5 }] })
    expect(cobrancasComissao([a], CLINICA, HOJE)[0]).toMatchObject({ valor: 42.5, descricao: 'Pet Teste — FIV/FeLV, Hemograma' })
  })

  it('fica de fora: não pago, gratuito, outra clínica, cancelado/faltou, sem valor de comissão, futuro', () => {
    const fora = [
      agComissao({ id: 2, status_pagamento: 'pendente' }),
      agComissao({ id: 3, forma_pagamento: 'gratuito' }),
      agComissao({ id: 4, comissao_clinica_id: 8 }),
      agComissao({ id: 5, status: 'cancelado' }),
      agComissao({ id: 6, status: 'faltou' }),
      agComissao({ id: 7, agendamento_testes_rapidos: [{ comissao: 0, testes_rapidos: { nome: 'X' } }] }),
      agComissao({ id: 8, data_hora: '2027-01-02T10:00:00' }),
    ]
    expect(cobrancasComissao(fora, CLINICA, HOJE)).toEqual([])
  })

  it('confirmada fora do extrato não entra; pelo extrato continua', () => {
    expect(cobrancasComissao([agComissao({ comissao_clinica_confirmada: true, comissao_via_extrato: false })], CLINICA, HOJE)).toEqual([])
    expect(cobrancasComissao([agComissao({ comissao_clinica_confirmada: true, comissao_via_extrato: true })], CLINICA, HOJE)).toHaveLength(1)
  })
})

describe('itensComissaoClinica (mesma conta do relatório de clínicas)', () => {
  it('ignora comissão zerada e nomeia PCR', () => {
    expect(itensComissaoClinica({
      agendamento_pcr: [{ comissao: 20, exames_pcr: [{ nome: 'Erliquiose' }] }, { comissao: 0, exames_pcr: { nome: 'Outro' } }],
      agendamento_bioquimica: [{ comissao: '5', bioquimica_exames: { nome: 'Ureia' } }],
      agendamento_exames: null,
    })).toEqual({ valor: 25, nomes: ['Ureia', 'PCR Erliquiose'] })
  })
})

describe('resumo das clínicas', () => {
  const clinicas = [
    { id: CLINICA, nome: 'Clínica Exemplo' },
    { id: 8, nome: 'Clínica Sem Nada' },
    { id: 9, nome: 'Clínica Aluguel' },
  ]

  it('só clínicas com valor, lançamento ou contrato; conta aluguel só com contrato', () => {
    const r = montarResumoClinicas({
      clinicas,
      agsRepasse: [ag({ id: 1 }), ag({ id: 2 })],
      agsComissao: [],
      lancamentos: [
        lanc({ id: 1, valor: 50 }),
        lanc({ id: 2, forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null, valor: 30 }),
      ],
      contratos: [{ id: 1, clinica_id: 9, valor: 1500, dia_vencimento: 10, vigencia_inicio: '2026-11-01', removido_em: null }],
      hoje: HOJE,
    })
    expect(r.map(c => c.clinica_id)).toEqual([9, CLINICA])
    const ex = r.find(c => c.clinica_id === CLINICA)!
    expect(ex.contas.repasse).toEqual({ devido: 200, pago: 50, saldo: 150, aguardando: 30 })
    expect(ex.contas.comissao.saldo).toBe(0)
    expect(ex.contas.aluguel).toBeNull()
    expect(ex.tem_aluguel).toBe(false)
    expect(ex.aguardando_assinatura).toBe(1)
    const al = r.find(c => c.clinica_id === 9)!
    expect(al.tem_aluguel).toBe(true)
    expect(al.contas.aluguel).toMatchObject({ devido: 3000, pago: 0, saldo: 3000 })
  })
})

describe('carregarFinanceiroClinica', () => {
  it('clínica que não existe → null', async () => {
    expect(await carregarFinanceiroClinica(CLINICA, HOJE)).toBeNull()
  })

  it('monta as contas no período e lista lançamentos com nomes', async () => {
    fake.tabelas.clinicas = [{ id: CLINICA, nome: 'Clínica Exemplo' }]
    fake.tabelas.agendamentos = [ag({ id: 1, data_hora: '2026-12-02T10:00:00' })]
    fake.tabelas.clinica_lancamentos = [{ ...lanc({ id: 3, data: '2026-12-05', valor: 40 }), criado_por: 2, confirmado_por: 2 }]
    fake.tabelas.system_users = [{ id: 2, nome: 'Admin Teste' }]
    const r = await carregarFinanceiroClinica(CLINICA, HOJE)
    expect(r!.periodo).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' })
    expect(r!.contas.repasse.saldo).toMatchObject({ devido: 100, pago: 40, saldo: 60 })
    expect(r!.contas.repasse.extrato.linhas.map(l => l.tipo)).toEqual(['cobranca', 'pagamento'])
    expect(r!.contas.aluguel).toBeNull()
    expect(r!.lancamentos[0]).toMatchObject({ id: 3, criado_por_nome: 'Admin Teste', tem_comprovante: true })
  })
})

describe('sincronizarBaixas (baixa automática dos exames)', () => {
  const updates = () => consultasCom('agendamentos', 'update').map(c => ({
    valores: argsDe(c, 'update')![0] as Record<string, unknown>,
    ids: argsDe(c, 'in')![1] as number[],
    eqs: c.chamadas.filter(ch => ch[0] === 'eq').map(ch => ch.slice(1)),
  }))

  it('repasse: quita os exames mais antigos primeiro e marca as flags do extrato', async () => {
    fake.tabelas.agendamentos = [
      ag({ id: 11, data_hora: '2026-10-01T09:00:00' }),
      ag({ id: 12, data_hora: '2026-10-02T09:00:00' }),
      ag({ id: 13, data_hora: '2026-10-03T09:00:00' }),
    ]
    fake.tabelas.clinica_lancamentos = [
      lanc({ id: 1, valor: 150 }),
      lanc({ id: 2, valor: 500, cancelado_em: '2026-11-02T10:00:00Z' }),          // cancelado: não conta
      lanc({ id: 3, valor: 500, forma: 'dinheiro', status: 'aguardando_assinatura' }), // aguardando: não conta
    ]
    const r = await sincronizarBaixas(CLINICA, 'repasse')
    expect(r).toEqual({ marcados: [11], desmarcados: [] })
    const [u] = updates()
    expect(u.ids).toEqual([11])
    expect(u.valores).toMatchObject({
      repasse_confirmado: true, status_pagamento: 'pago_clinica', repasse_via_extrato: true,
    })
    expect(typeof u.valores.repasse_em).toBe('string')
    expect(u.eqs).toContainEqual(['clinica_id', CLINICA])
  })

  it('repasse: pagamento cancelado desfaz a baixa que o extrato tinha dado', async () => {
    fake.tabelas.agendamentos = [
      ag({ id: 11, data_hora: '2026-10-01T09:00:00', repasse_confirmado: true, repasse_via_extrato: true, status_pagamento: 'pago_clinica' }),
      ag({ id: 12, data_hora: '2026-10-02T09:00:00', repasse_confirmado: true, repasse_via_extrato: true, status_pagamento: 'pago_clinica' }),
    ]
    fake.tabelas.clinica_lancamentos = [lanc({ id: 1, valor: 100 })]
    const r = await sincronizarBaixas(CLINICA, 'repasse')
    expect(r).toEqual({ marcados: [], desmarcados: [12] })
    const [u] = updates()
    expect(u.ids).toEqual([12])
    expect(u.valores).toEqual({
      repasse_confirmado: false, repasse_em: null, status_pagamento: 'a_receber', repasse_via_extrato: false,
    })
    // O próprio UPDATE só atinge o que o extrato marcou
    expect(u.eqs).toContainEqual(['repasse_via_extrato', true])
  })

  it('nunca desmarca exame confirmado fora do extrato (via_extrato=false)', async () => {
    fake.tabelas.agendamentos = [
      ag({ id: 11, repasse_confirmado: true, repasse_via_extrato: false, status_pagamento: 'pago_clinica' }),
    ]
    fake.tabelas.clinica_lancamentos = []
    const r = await sincronizarBaixas(CLINICA, 'repasse')
    expect(r).toEqual({ marcados: [], desmarcados: [] })
    expect(updates()).toHaveLength(0)
  })

  it('nada a mudar → nenhum update', async () => {
    fake.tabelas.agendamentos = [ag({ id: 11, repasse_confirmado: true, repasse_via_extrato: true })]
    fake.tabelas.clinica_lancamentos = [lanc({ valor: 100 })]
    expect(await sincronizarBaixas(CLINICA, 'repasse')).toEqual({ marcados: [], desmarcados: [] })
    expect(updates()).toHaveLength(0)
  })

  it('saldo inicial entra na fila antes dos exames', async () => {
    fake.tabelas.agendamentos = [ag({ id: 11, data_hora: '2026-10-05T09:00:00' })]
    fake.tabelas.clinica_lancamentos = [
      lanc({ id: 1, tipo: 'saldo_inicial', forma: null, valor: 80, data: '2026-09-30', observacao: 'Planilha antiga', comprovante_arquivo: null }),
      lanc({ id: 2, valor: 100 }),
    ]
    // 100 pagos: 80 do saldo inicial + 20 do exame → exame ainda não quitado
    expect(await sincronizarBaixas(CLINICA, 'repasse')).toEqual({ marcados: [], desmarcados: [] })
  })

  it('comissão: marca e desmarca as flags de comissão', async () => {
    fake.tabelas.agendamentos = [
      agComissao({ id: 21, data_hora: '2026-10-01T09:00:00' }),
      agComissao({ id: 22, data_hora: '2026-10-02T09:00:00', comissao_clinica_confirmada: true, comissao_via_extrato: true }),
    ]
    fake.tabelas.clinica_lancamentos = [lanc({ conta: 'comissao', valor: 30 })]
    const r = await sincronizarBaixas(CLINICA, 'comissao')
    expect(r).toEqual({ marcados: [21], desmarcados: [22] })
    const [marca, desmarca] = updates()
    expect(marca.ids).toEqual([21])
    expect(marca.valores).toMatchObject({ comissao_clinica_confirmada: true, comissao_via_extrato: true })
    expect(typeof marca.valores.comissao_clinica_em).toBe('string')
    expect(marca.valores).not.toHaveProperty('status_pagamento')
    expect(marca.eqs).toContainEqual(['comissao_clinica_id', CLINICA])
    expect(desmarca.ids).toEqual([22])
    expect(desmarca.valores).toEqual({ comissao_clinica_confirmada: false, comissao_clinica_em: null, comissao_via_extrato: false })
    expect(desmarca.eqs).toContainEqual(['comissao_via_extrato', true])
  })
  // Cada UPDATE repete os filtros da carga: se o exame mudou entre a leitura
  // e a gravação (cancelado, confirmado por outra pessoa), o UPDATE não o pega.
  const chamadasDo = (u: { valores: Record<string, unknown> }) =>
    consultasCom('agendamentos', 'update').find(c => argsDe(c, 'update')![0] === u.valores)!.chamadas

  it('marcar repasse: exige clínica pagadora, status válido, a receber/pago à clínica e ainda não confirmado', async () => {
    fake.tabelas.agendamentos = [ag({ id: 11 })]
    fake.tabelas.clinica_lancamentos = [lanc({ valor: 100 })]
    await sincronizarBaixas(CLINICA, 'repasse')
    const ch = chamadasDo(updates()[0])
    expect(ch).toContainEqual(['eq', 'clinica_id', CLINICA])
    expect(ch).toContainEqual(['eq', 'pagamento_responsavel', 'clinica'])
    expect(ch).toContainEqual(['not', 'status', 'in', '("cancelado","faltou")'])
    expect(ch).toContainEqual(['in', 'status_pagamento', ['a_receber', 'pago_clinica']])
    // IS NOT TRUE: pega false e null (coluna antiga, sem NOT NULL)
    expect(ch).toContainEqual(['not', 'repasse_confirmado', 'is', true])
  })

  it('desmarcar repasse: exige pago à clínica e marcado pelo extrato', async () => {
    fake.tabelas.agendamentos = [ag({ id: 11, repasse_confirmado: true, repasse_via_extrato: true, status_pagamento: 'pago_clinica' })]
    fake.tabelas.clinica_lancamentos = []
    await sincronizarBaixas(CLINICA, 'repasse')
    const ch = chamadasDo(updates()[0])
    expect(ch).toContainEqual(['eq', 'clinica_id', CLINICA])
    expect(ch).toContainEqual(['eq', 'status_pagamento', 'pago_clinica'])
    expect(ch).toContainEqual(['eq', 'repasse_via_extrato', true])
  })

  it('comissão: marcar exige não confirmada e status válido; desmarcar exige marcada pelo extrato', async () => {
    fake.tabelas.agendamentos = [
      agComissao({ id: 21, data_hora: '2026-10-01T09:00:00' }),
      agComissao({ id: 22, data_hora: '2026-10-02T09:00:00', comissao_clinica_confirmada: true, comissao_via_extrato: true }),
    ]
    fake.tabelas.clinica_lancamentos = [lanc({ conta: 'comissao', valor: 30 })]
    await sincronizarBaixas(CLINICA, 'comissao')
    const [marca, desmarca] = updates()
    const chM = chamadasDo(marca)
    expect(chM).toContainEqual(['eq', 'comissao_clinica_id', CLINICA])
    expect(chM).toContainEqual(['eq', 'comissao_clinica_confirmada', false])
    expect(chM).toContainEqual(['not', 'status', 'in', '("cancelado","faltou")'])
    expect(chM).toContainEqual(['eq', 'status_pagamento', 'pago'])
    const chD = chamadasDo(desmarca)
    expect(chD).toContainEqual(['eq', 'comissao_clinica_id', CLINICA])
    expect(chD).toContainEqual(['eq', 'comissao_via_extrato', true])
  })

  it('recalcula depois de aplicar e para quando não sobra diferença', async () => {
    const antes = [ag({ id: 11 })]
    const depois = [ag({ id: 11, repasse_confirmado: true, repasse_via_extrato: true, status_pagamento: 'pago_clinica' })]
    // O banco falso não aplica o UPDATE: simula lendo o estado novo depois dele.
    Object.defineProperty(fake.tabelas, 'agendamentos', {
      get: () => (fake.updatesDe('agendamentos').length ? depois : antes), configurable: true, enumerable: true,
    })
    fake.tabelas.clinica_lancamentos = [lanc({ valor: 100 })]
    expect(await sincronizarBaixas(CLINICA, 'repasse')).toEqual({ marcados: [11], desmarcados: [] })
    expect(updates()).toHaveLength(1)
    // 2 leituras dos exames: a passada que aplicou e a que conferiu
    expect(consultasCom('agendamentos', 'select').filter(c => !c.chamadas.some(ch => ch[0] === 'update'))).toHaveLength(2)
  })

  it('se a diferença continua (outra admin lançando ao mesmo tempo), aplica de novo, no máximo 3 passadas', async () => {
    fake.tabelas.agendamentos = [ag({ id: 11 })] // o falso nunca "grava": a diferença não some
    fake.tabelas.clinica_lancamentos = [lanc({ valor: 100 })]
    expect(await sincronizarBaixas(CLINICA, 'repasse')).toEqual({ marcados: [11], desmarcados: [] })
    expect(updates().map(u => u.ids)).toEqual([[11], [11], [11]])
  })
})
