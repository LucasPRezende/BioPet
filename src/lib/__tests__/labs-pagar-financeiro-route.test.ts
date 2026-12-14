import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// Banco em memória que APLICA os filtros (eq/in/is/neq/gte/lt…): as rotas de
// pagamento aos labs dependem de quais itens/pedidos cada consulta encontra.
type Linha = Record<string, unknown>
let db: Record<string, Linha[]> = {}
let proximoId = 1000
let sessao: { userId: number; role: string } | null = { userId: 5, role: 'admin' }
/** Roda antes de cada update numa tabela (para simular corrida entre dois registros). */
let antesDoUpdate: Record<string, (() => void) | undefined> = {}

function comparavel(v: unknown): number | string {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v)
  return v as number
}

function builder(tabela: string) {
  const filtros: ((l: Linha) => boolean)[] = []
  let op: 'select' | 'update' | 'delete' | 'insert' = 'select'
  let valores: Linha = {}
  let inseridas: Linha[] = []
  let de = 0, ate = Infinity, limite = Infinity

  const exec = () => {
    const linhas = db[tabela] ?? (db[tabela] = [])
    if (op === 'insert') return { data: inseridas, error: null }
    const alvo = linhas.filter(l => filtros.every(f => f(l)))
    if (op === 'update') {
      antesDoUpdate[tabela]?.()
      const alvoAgora = linhas.filter(l => filtros.every(f => f(l)))
      alvoAgora.forEach(l => Object.assign(l, valores))
      return { data: alvoAgora.map(l => ({ ...l })), error: null }
    }
    if (op === 'delete') {
      db[tabela] = linhas.filter(l => !alvo.includes(l))
      return { data: alvo, error: null }
    }
    return { data: alvo.slice(0, limite).slice(de, ate + 1).map(l => ({ ...l })), error: null }
  }

  const b: Record<string, unknown> = {}
  b.select = () => b
  b.eq  = (c: string, v: unknown) => { filtros.push(l => l[c] === v); return b }
  b.neq = (c: string, v: unknown) => { filtros.push(l => l[c] !== v); return b }
  b.is  = (c: string, v: unknown) => { filtros.push(l => (l[c] ?? null) === v); return b }
  b.in  = (c: string, vs: unknown[]) => { filtros.push(l => vs.includes(l[c])); return b }
  b.gte = (c: string, v: unknown) => { filtros.push(l => comparavel(l[c]) >= comparavel(v)); return b }
  b.gt  = (c: string, v: unknown) => { filtros.push(l => comparavel(l[c]) > comparavel(v)); return b }
  b.lt  = (c: string, v: unknown) => { filtros.push(l => comparavel(l[c]) < comparavel(v)); return b }
  b.lte = (c: string, v: unknown) => { filtros.push(l => comparavel(l[c]) <= comparavel(v)); return b }
  b.order = () => b
  b.limit = (n: number) => { limite = n; return b }
  b.range = (a: number, z: number) => { de = a; ate = z; return b }
  b.insert = (ls: Linha | Linha[]) => {
    op = 'insert'
    inseridas = (Array.isArray(ls) ? ls : [ls]).map(l => ({ id: proximoId++, ...l }))
    ;(db[tabela] ??= []).push(...inseridas)
    return b
  }
  b.update = (v: Linha) => { op = 'update'; valores = v; return b }
  b.delete = () => { op = 'delete'; return b }
  b.single = async () => { const r = exec(); return { data: r.data[0] ?? null, error: r.data[0] ? null : { message: 'nenhuma linha' } } }
  b.maybeSingle = async () => { const r = exec(); return { data: r.data[0] ?? null, error: null } }
  b.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => Promise.resolve().then(exec).then(ok, falha)
  return b
}

vi.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => builder(t) } }))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

import { GET as GET_PAGAR, POST as POST_PAGAR } from '@/app/api/labs/pagamentos-lab/route'
import { DELETE as DELETE_PAGAR } from '@/app/api/labs/pagamentos-lab/[id]/route'
import { GET as GET_FIN } from '@/app/api/labs/financeiro/route'
import { lucroPorLab, rotuloReferencia, topExames } from '@/lib/lab-pagar-db'

const LABOCANI = 1    // mensal, vence dia 10 do mês seguinte
const HORMONALLE = 2  // por pedido, 5 dias após o envio

function req(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(`http://localhost${url}`, {
    method: init?.method ?? 'GET',
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
}

function pedido(id: number, extra: Linha = {}): Linha {
  return {
    id, tutor_id: 1, pet_id: 1, origem: 'admin', tipo_cobranca: 'cliente', forma_cobranca: 'na_hora',
    clinica_id: null, vet_id: null, status: 'enviado', status_pagamento: 'pago', fatura_id: null,
    valor_total: 0, custo_total: 0, enviado_em: '2026-11-20T15:00:00Z', criado_em: '2026-11-18T15:00:00Z',
    ...extra,
  }
}

function item(id: number, pedido_id: number, laboratorio_id: number, custo: number, preco: number, extra: Linha = {}): Linha {
  return {
    id, pedido_id, laboratorio_id, lab_exame_id: id, nome: `Exame ${id}`,
    custo_snapshot: custo, preco_snapshot: preco, pagamento_lab_id: null, ...extra,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))   // 15/12/2026 em Brasília
  proximoId = 1000
  sessao = { userId: 5, role: 'admin' }
  antesDoUpdate = {}
  db = {
    lab_laboratorios: [
      { id: LABOCANI,   nome: 'Labocani',   ativo: true, pagamento_modo: 'mensal',     pagamento_dia_vencimento: 10,   pagamento_prazo_dias: 0, margem_cliente_pct: 50, margem_parceiro_pct: 30 },
      { id: HORMONALLE, nome: 'Hormonalle', ativo: true, pagamento_modo: 'por_pedido', pagamento_dia_vencimento: null, pagamento_prazo_dias: 5, margem_cliente_pct: 50, margem_parceiro_pct: 30 },
    ],
    tutores: [{ id: 1, nome: 'Maria' }],
    pets:    [{ id: 1, nome: 'Rex' }],
    system_users: [{ id: 5, nome: 'Lucas' }],
    pedido_lab: [
      pedido(10, { enviado_em: '2026-11-20T15:00:00Z' }),                          // nov
      pedido(11, { enviado_em: '2026-12-01T02:00:00Z' }),                          // 30/11 23h em SP → nov
      pedido(12, { status: 'concluido', enviado_em: '2026-12-05T15:00:00Z' }),     // dez
      pedido(13, { enviado_em: '2026-12-08T15:00:00Z' }),                          // Hormonalle
      pedido(14, { enviado_em: '2026-12-12T15:00:00Z' }),                          // Hormonalle
      pedido(15, { status: 'coletado', enviado_em: null }),                        // ainda não enviado
    ],
    pedido_lab_item: [
      item(100, 10, LABOCANI, 40, 60),
      item(101, 10, LABOCANI, 10.1, 15),
      item(102, 11, LABOCANI, 20.2, 30),
      item(103, 12, LABOCANI, 50, 75),
      item(104, 13, HORMONALLE, 80, 120),
      item(105, 14, HORMONALLE, 30, 45),
      item(106, 15, LABOCANI, 99, 150),                       // pedido não enviado
      item(107, 10, LABOCANI, 5, 8, { pagamento_lab_id: 1 }), // já pago
    ],
    lab_pagamento: [
      { id: 1, laboratorio_id: LABOCANI, referencia: '2026-10', vencimento: '2026-11-10', valor_previsto: 5, valor_pago: 5.5, pago_em: '2026-11-09', forma_pagamento: 'pix', observacoes: 'NF 1', registrado_por: 5, criado_em: '2026-11-09T12:00:00Z' },
    ],
    lab_fatura: [],
  }
})

afterEach(() => { vi.useRealTimers() })

// ── Permissão ────────────────────────────────────────────────────────────────

describe('permissão', () => {
  it('nega quem não é admin em todas as rotas', async () => {
    sessao = { userId: 9, role: 'clinica' }
    expect((await GET_PAGAR(req('/api/labs/pagamentos-lab'))).status).toBe(403)
    expect((await POST_PAGAR(req('/api/labs/pagamentos-lab', { method: 'POST', body: { laboratorio_id: 1, item_ids: [100], valor_pago: 1 } }))).status).toBe(403)
    expect((await DELETE_PAGAR(req('/api/labs/pagamentos-lab/1', { method: 'DELETE' }), { params: Promise.resolve({ id: '1' }) })).status).toBe(403)
    expect((await GET_FIN(req('/api/labs/financeiro'))).status).toBe(403)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('sem sessão → 401', async () => {
    const r = await GET_PAGAR(new NextRequest('http://localhost/api/labs/pagamentos-lab'))
    expect(r.status).toBe(401)
  })
})

// ── GET a pagar ──────────────────────────────────────────────────────────────

describe('GET pagamentos-lab', () => {
  it('agrupa lab mensal por competência e lab por_pedido por pedido, com vencimento certo', async () => {
    const r = await GET_PAGAR(req('/api/labs/pagamentos-lab'))
    expect(r.status).toBe(200)
    const j = await r.json()
    const resumo = j.a_pagar.map((g: Record<string, unknown>) => ({
      lab: g.laboratorio_id, ref: g.referencia, label: g.referencia_label, venc: g.vencimento,
      valor: g.valor_previsto, itens: g.item_ids, vencido: g.vencido,
    }))
    expect(resumo).toEqual([
      // Labocani nov/2026 (inclui o envio de 30/11 23h em Brasília) → vence 10/12, já vencido em 15/12
      { lab: LABOCANI, ref: '2026-11', label: 'Novembro/2026', venc: '2026-12-10', valor: 70.3, itens: [100, 101, 102], vencido: true },
      // Hormonalle pedido 13: 08/12 + 5 dias
      { lab: HORMONALLE, ref: 'pedido:13', label: 'Pedido #13', venc: '2026-12-13', valor: 80, itens: [104], vencido: true },
      // Hormonalle pedido 14: 12/12 + 5 dias
      { lab: HORMONALLE, ref: 'pedido:14', label: 'Pedido #14', venc: '2026-12-17', valor: 30, itens: [105], vencido: false },
      // Labocani dez/2026 → vence 10/01/2027
      { lab: LABOCANI, ref: '2026-12', label: 'Dezembro/2026', venc: '2027-01-10', valor: 50, itens: [103], vencido: false },
    ])
    // item de pedido não enviado (106) e item já pago (107) ficam de fora
    const todos = j.a_pagar.flatMap((g: { item_ids: number[] }) => g.item_ids)
    expect(todos).not.toContain(106)
    expect(todos).not.toContain(107)

    expect(j.a_pagar[0].pedidos[0]).toMatchObject({ id: 10, tutor_nome: 'Maria', pet_nome: 'Rex', custo: 50.1, qtd_exames: 2 })

    expect(j.totais.a_pagar).toBe(230.3)
    expect(j.totais.vencido).toBe(150.3)
    expect(j.totais.por_lab).toEqual([
      { laboratorio_id: HORMONALLE, nome: 'Hormonalle', a_pagar: 110, vencido: 80, grupos: 2 },
      { laboratorio_id: LABOCANI,   nome: 'Labocani',   a_pagar: 120.3, vencido: 70.3, grupos: 2 },
    ])
  })

  it('histórico traz diferença (pago − previsto), lab e itens', async () => {
    const j = await (await GET_PAGAR(req('/api/labs/pagamentos-lab'))).json()
    expect(j.pagamentos).toHaveLength(1)
    expect(j.pagamentos[0]).toMatchObject({
      id: 1, laboratorio_nome: 'Labocani', referencia_label: 'Outubro/2026',
      valor_previsto: 5, valor_pago: 5.5, diferenca: 0.5, qtd_exames: 1, pedido_ids: [10], registrado_por_nome: 'Lucas',
    })
  })

  it('filtra o histórico por laboratorio_id', async () => {
    const j = await (await GET_PAGAR(req(`/api/labs/pagamentos-lab?laboratorio_id=${HORMONALLE}`))).json()
    expect(j.pagamentos).toHaveLength(0)
  })
})

// ── POST registrar pagamento ─────────────────────────────────────────────────

describe('POST pagamentos-lab', () => {
  const post = (body: unknown) => POST_PAGAR(req('/api/labs/pagamentos-lab', { method: 'POST', body }))
  const itensDoPagamento = (id: number) => db.pedido_lab_item.filter(i => i.pagamento_lab_id === id).map(i => i.id)

  it('calcula valor_previsto no backend (ignora o do front) e grava a diferença', async () => {
    const r = await post({
      laboratorio_id: LABOCANI, item_ids: [100, 101, 102], valor_pago: '72,00', pago_em: '2026-12-14',
      forma_pagamento: 'pix', observacoes: ' NF 555 ', valor_previsto: 1,
    })
    expect(r.status).toBe(201)
    const j = await r.json()
    expect(j.pagamento).toMatchObject({
      referencia: '2026-11', vencimento: '2026-12-10', valor_previsto: 70.3, valor_pago: 72, diferenca: 1.7, qtd_exames: 3,
    })
    const gravado = db.lab_pagamento.find(p => p.id === j.pagamento.id)!
    expect(gravado).toMatchObject({
      laboratorio_id: LABOCANI, referencia: '2026-11', vencimento: '2026-12-10',
      valor_previsto: 70.3, valor_pago: 72, pago_em: '2026-12-14', forma_pagamento: 'pix',
      observacoes: 'NF 555', registrado_por: 5,
    })
    expect(itensDoPagamento(j.pagamento.id)).toEqual([100, 101, 102])
  })

  it('pagamento parcial de um grupo é aceito (a fatura do lab manda)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100], valor_pago: 40, pago_em: '2026-12-14' })
    expect(r.status).toBe(201)
    expect((await r.json()).pagamento.valor_previsto).toBe(40)
  })

  it('recusa item de outro lab (409)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100, 104], valor_pago: 120, pago_em: '2026-12-14' })
    expect(r.status).toBe(409)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('recusa item já pago (409)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100, 107], valor_pago: 45, pago_em: '2026-12-14' })
    expect(r.status).toBe(409)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('recusa item de pedido não enviado (409)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [106], valor_pago: 99, pago_em: '2026-12-14' })
    expect(r.status).toBe(409)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('recusa item inexistente (409)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100, 999], valor_pago: 40, pago_em: '2026-12-14' })
    expect(r.status).toBe(409)
  })

  it('recusa itens de grupos diferentes — meses diferentes no lab mensal (400)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100, 103], valor_pago: 90, pago_em: '2026-12-14' })
    expect(r.status).toBe(400)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('recusa itens de grupos diferentes — pedidos diferentes no lab por pedido (400)', async () => {
    const r = await post({ laboratorio_id: HORMONALLE, item_ids: [104, 105], valor_pago: 110, pago_em: '2026-12-14' })
    expect(r.status).toBe(400)
  })

  it.each([
    [{ valor_pago: -1 }, 'valor negativo'],
    [{ valor_pago: 'abc' }, 'valor inválido'],
    [{ pago_em: '2026-12-16' }, 'data futura'],
    [{ pago_em: '2026-02-30' }, 'data inexistente'],
    [{ forma_pagamento: 'cheque' }, 'forma inválida'],
    [{ item_ids: [] }, 'sem itens'],
    [{ laboratorio_id: 'x' }, 'lab inválido'],
  ])('valida o corpo (%o: %s) → 400', async (extra) => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100], valor_pago: 40, pago_em: '2026-12-14', ...extra })
    expect(r.status).toBe(400)
    expect(db.lab_pagamento).toHaveLength(1)
  })

  it('valor pago zero é aceito (ex.: lab abonou)', async () => {
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100], valor_pago: 0, pago_em: '2026-12-14' })
    expect(r.status).toBe(201)
    expect((await r.json()).pagamento.diferenca).toBe(-40)
  })

  it('lab inexistente → 404', async () => {
    const r = await post({ laboratorio_id: 77, item_ids: [100], valor_pago: 40, pago_em: '2026-12-14' })
    expect(r.status).toBe(404)
  })

  it('se outro registro pagou um item no meio, desfaz tudo e devolve 409', async () => {
    antesDoUpdate.pedido_lab_item = () => {
      antesDoUpdate.pedido_lab_item = undefined
      db.pedido_lab_item.find(i => i.id === 101)!.pagamento_lab_id = 1   // corrida
    }
    const r = await post({ laboratorio_id: LABOCANI, item_ids: [100, 101], valor_pago: 50, pago_em: '2026-12-14' })
    expect(r.status).toBe(409)
    expect(db.lab_pagamento.map(p => p.id)).toEqual([1])                              // apagou o novo
    expect(db.pedido_lab_item.find(i => i.id === 100)!.pagamento_lab_id).toBeNull()  // desligou o que ligou
    expect(db.pedido_lab_item.find(i => i.id === 101)!.pagamento_lab_id).toBe(1)     // o do outro registro fica
  })
})

// ── DELETE desfazer ──────────────────────────────────────────────────────────

describe('DELETE pagamentos-lab/[id]', () => {
  const del = (id: string) => DELETE_PAGAR(req(`/api/labs/pagamentos-lab/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) })

  it('desliga os itens e apaga o pagamento', async () => {
    const r = await del('1')
    expect(r.status).toBe(200)
    expect((await r.json()).itens_liberados).toBe(1)
    expect(db.lab_pagamento).toHaveLength(0)
    expect(db.pedido_lab_item.find(i => i.id === 107)!.pagamento_lab_id).toBeNull()
  })

  it('inexistente → 404; id inválido → 400', async () => {
    expect((await del('55')).status).toBe(404)
    expect((await del('abc')).status).toBe(400)
  })
})

// ── Financeiro ───────────────────────────────────────────────────────────────

describe('GET financeiro', () => {
  beforeEach(() => {
    db.pedido_lab = [
      // dezembro (período)
      pedido(20, { criado_em: '2026-12-02T15:00:00Z', valor_total: 135, custo_total: 90, status_pagamento: 'pago' }),
      pedido(21, { criado_em: '2026-12-03T15:00:00Z', origem: 'clinica', clinica_id: 3, tipo_cobranca: 'parceiro', forma_cobranca: 'fatura', status: 'confirmado', status_pagamento: 'pendente', valor_total: 104, custo_total: 80, enviado_em: null }),
      pedido(22, { criado_em: '2026-12-04T15:00:00Z', status: 'cancelado', status_pagamento: 'pendente', valor_total: 999, custo_total: 500, enviado_em: null }),
      pedido(23, { criado_em: '2026-12-01T02:30:00Z', origem: 'vet', vet_id: 4, tipo_cobranca: 'parceiro', status: 'confirmado', status_pagamento: 'pendente', valor_total: 13, custo_total: 10, enviado_em: null }), // 30/11 23h30 SP → fora de dezembro
      pedido(24, { criado_em: '2026-12-10T15:00:00Z', status: 'coletado', status_pagamento: 'pendente', valor_total: 60, custo_total: 40, enviado_em: null }),
    ]
    db.pedido_lab_item = [
      item(200, 20, LABOCANI, 40, 60, { lab_exame_id: 1, nome: 'Hemograma' }),
      item(201, 20, LABOCANI, 50, 75, { lab_exame_id: 2, nome: 'Bioquímico' }),
      item(202, 21, HORMONALLE, 80, 104, { lab_exame_id: 3, nome: 'T4 livre' }),
      item(203, 22, HORMONALLE, 500, 999, { lab_exame_id: 3, nome: 'T4 livre' }),   // cancelado
      item(204, 23, LABOCANI, 10, 13, { lab_exame_id: 1, nome: 'Hemograma' }),     // fora do período
      item(205, 24, LABOCANI, 40, 60, { lab_exame_id: 1, nome: 'Hemograma' }),
    ]
    db.lab_fatura = [
      { id: 1, clinica_id: 3, vet_id: null, vencimento: '2026-12-10', valor_total: 200, status: 'aberta' },
      { id: 2, clinica_id: 3, vet_id: null, vencimento: '2026-12-20', valor_total: 150, status: 'aberta' },
      { id: 3, clinica_id: 3, vet_id: null, vencimento: '2026-11-20', valor_total: 999, status: 'paga' },
    ]
  })

  it('padrão = mês atual; ignora cancelados e soma por lab corretamente', async () => {
    const r = await GET_FIN(req('/api/labs/financeiro'))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.periodo).toEqual({ de: '2026-12-01', ate: '2026-12-31' })
    expect(j.resumo).toMatchObject({ pedidos: 3, receita: 299, custo: 210, lucro: 89, recebido: 135, a_receber: 164 })
    expect(j.resumo.margem_pct).toBeCloseTo(29.77, 2)
    expect(j.por_lab).toEqual([
      { laboratorio_id: LABOCANI,   nome: 'Labocani',   qtd_exames: 3, receita: 195, custo: 130, lucro: 65, margem_pct: 33.33 },
      { laboratorio_id: HORMONALLE, nome: 'Hormonalle', qtd_exames: 1, receita: 104, custo: 80,  lucro: 24, margem_pct: 23.08 },
    ])
    expect(j.por_origem).toEqual([
      expect.objectContaining({ origem: 'tutor',   pedidos: 2, receita: 195, lucro: 65 }),
      expect.objectContaining({ origem: 'clinica', pedidos: 1, receita: 104, lucro: 24 }),
      expect.objectContaining({ origem: 'vet',     pedidos: 0, receita: 0,   lucro: 0 }),
    ])
    expect(j.top_exames[0]).toMatchObject({ nome: 'Hemograma', laboratorio_nome: 'Labocani', qtd: 2, lucro: 40 })
    expect(j.top_exames.map((e: { nome: string }) => e.nome)).toEqual(['Hemograma', 'Bioquímico', 'T4 livre'])
  })

  it('período personalizado considera o fuso de Brasília', async () => {
    const j = await (await GET_FIN(req('/api/labs/financeiro?de=2026-11-30&ate=2026-11-30'))).json()
    expect(j.resumo).toMatchObject({ pedidos: 1, receita: 13 })
    expect(j.por_origem.find((o: { origem: string }) => o.origem === 'vet')).toMatchObject({ pedidos: 1, receita: 13, lucro: 3 })
  })

  it('posição atual: a receber na hora, faturas, a faturar e a pagar aos labs', async () => {
    const j = await (await GET_FIN(req('/api/labs/financeiro?de=2026-01-01&ate=2026-01-31'))).json()
    expect(j.resumo.pedidos).toBe(0)
    const p = j.posicao_atual
    // na hora pendente não cancelado: 23 (vet, 13) + 24 (tutor, 60); 22 cancelado fora
    expect(p.a_receber_na_hora).toEqual({ total: 73, pedidos: 2, tutores: 60, parceiros: 13 })
    expect(p.faturas_abertas).toEqual({ total: 350, qtd: 2, vencidas: 200, qtd_vencidas: 1 })
    expect(p.a_faturar).toEqual({ total: 104, pedidos: 1, pagadores: 1 })
    // só o pedido 20 foi enviado (20/11 → Labocani nov, vence 10/12: vencido)
    expect(p.a_pagar_labs).toMatchObject({ total: 90, vencido: 90 })
  })

  it('dados antigos do DEV: status fora do fluxo novo ficam de fora; custo_snapshot nulo conta 0', async () => {
    db.pedido_lab.push(
      pedido(30, { criado_em: '2026-12-05T15:00:00Z', status: 'rascunho', status_pagamento: 'a_receber', valor_total: 500, custo_total: 0, enviado_em: null }),
      pedido(31, { criado_em: '2026-12-06T15:00:00Z', status: 'enviado', status_pagamento: 'pago_clinica', valor_total: 50, custo_total: 0, enviado_em: '2026-12-06T15:00:00Z' }),
    )
    db.pedido_lab_item.push(
      item(300, 30, LABOCANI, 100, 500),
      item(301, 31, LABOCANI, 0, 50, { custo_snapshot: null }),
    )
    const j = await (await GET_FIN(req('/api/labs/financeiro'))).json()
    // 30 (rascunho) não entra; 31 entra com custo 0
    expect(j.resumo).toMatchObject({ pedidos: 4, receita: 349, custo: 210, lucro: 139 })
    expect(j.por_lab.find((l: { laboratorio_id: number }) => l.laboratorio_id === LABOCANI))
      .toMatchObject({ qtd_exames: 4, receita: 245, custo: 130, lucro: 115 })
    expect(j.por_origem[0]).toMatchObject({ origem: 'tutor', pedidos: 3, receita: 245 })
    // rascunho pendente na hora não vira "a receber"
    expect(j.posicao_atual.a_receber_na_hora.total).toBe(73)
    // item com custo nulo de pedido enviado: deve 0 ao lab, sem quebrar
    expect(j.posicao_atual.a_pagar_labs.total).toBe(90)

    const g = await (await GET_PAGAR(req('/api/labs/pagamentos-lab'))).json()
    expect(g.a_pagar.find((x: { referencia: string }) => x.referencia === '2026-12')).toMatchObject({ valor_previsto: 0, item_ids: [301] })
  })

  it('período inválido → 400', async () => {
    expect((await GET_FIN(req('/api/labs/financeiro?de=2026-12-10&ate=2026-12-01'))).status).toBe(400)
    expect((await GET_FIN(req('/api/labs/financeiro?de=ontem'))).status).toBe(400)
  })
})

// ── Funções puras ────────────────────────────────────────────────────────────

describe('agregados puros', () => {
  it('rotuloReferencia', () => {
    expect(rotuloReferencia('2026-12')).toBe('Dezembro/2026')
    expect(rotuloReferencia('2027-01')).toBe('Janeiro/2027')
    expect(rotuloReferencia('pedido:123')).toBe('Pedido #123')
  })

  it('lucroPorLab e topExames somam centavos sem erro de ponto flutuante', () => {
    const itens = [0.1, 0.2].map(c => ({ pedido_id: 1, laboratorio_id: 1, lab_exame_id: 9, nome: 'X', custo_snapshot: c, preco_snapshot: c * 2 }))
    const nomes = new Map([[1, 'Lab']])
    expect(lucroPorLab(itens, nomes)[0]).toMatchObject({ receita: 0.6, custo: 0.3, lucro: 0.3, margem_pct: 50 })
    expect(topExames(itens, nomes)[0]).toMatchObject({ qtd: 2, receita: 0.6, lucro: 0.3 })
  })
})
