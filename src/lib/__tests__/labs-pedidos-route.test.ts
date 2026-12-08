import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Banco em memória que respeita os filtros (eq/neq/is/in): as travas de corrida
// das rotas dependem de "update só se ainda estiver como foi lido".
type Linha = Record<string, unknown>
const db = {
  tabelas: {} as Record<string, Linha[]>,
  erroInsert: {} as Record<string, string>,
  proximoId: 100,
  inserts: [] as { tabela: string; linhas: Linha[] }[],
  updates: [] as { tabela: string; valores: Linha }[],
  deletes: [] as string[],
}
let sessao: { userId: number; role: string } | null = { userId: 7, role: 'admin' }

function builder(tabela: string) {
  type Op = 'select' | 'insert' | 'update' | 'delete'
  let op: Op = 'select'
  let payload: Linha[] = []
  let valores: Linha = {}
  const filtros: ((l: Linha) => boolean)[] = []

  const executar = () => {
    const linhas = (db.tabelas[tabela] ??= [])
    const casa = (l: Linha) => filtros.every(f => f(l))
    if (op === 'insert') {
      const erro = db.erroInsert[tabela]
      if (erro) return { data: null, error: { message: erro } }
      const novas = payload.map(l => ({ id: db.proximoId++, ...l }))
      linhas.push(...novas)
      db.inserts.push({ tabela, linhas: payload })
      return { data: novas, error: null }
    }
    if (op === 'update') {
      const alvo = linhas.filter(casa)
      alvo.forEach(l => Object.assign(l, valores))
      db.updates.push({ tabela, valores })
      return { data: alvo, error: null }
    }
    if (op === 'delete') {
      db.tabelas[tabela] = linhas.filter(l => !casa(l))
      db.deletes.push(tabela)
      return { data: null, error: null }
    }
    return { data: linhas.filter(casa), error: null }
  }

  const b: Record<string, unknown> = {}
  b.select = () => b
  for (const m of ['order', 'limit', 'gte', 'lte']) b[m] = () => b
  b.eq  = (c: string, v: unknown) => { filtros.push(l => l[c] === v); return b }
  b.neq = (c: string, v: unknown) => { filtros.push(l => l[c] !== v); return b }
  b.is  = (c: string, v: unknown) => { filtros.push(l => (l[c] ?? null) === v); return b }
  b.in  = (c: string, v: unknown[]) => { filtros.push(l => v.includes(l[c])); return b }
  b.insert = (l: Linha | Linha[]) => { op = 'insert'; payload = Array.isArray(l) ? l : [l]; return b }
  b.update = (v: Linha) => { op = 'update'; valores = v; return b }
  b.delete = () => { op = 'delete'; return b }
  const primeira = async () => {
    const r = executar()
    return { data: r.data ? (r.data[0] ?? null) : null, error: r.error }
  }
  b.single = primeira
  b.maybeSingle = primeira
  b.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
    Promise.resolve(executar()).then(ok, falha)
  return b
}

vi.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => builder(t) } }))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

import { GET as LISTAR, POST as CRIAR } from '@/app/api/labs/pedidos/route'
import { GET as DETALHE, PATCH } from '@/app/api/labs/pedidos/[id]/route'
import { POST as PAGAR, DELETE as DESFAZER } from '@/app/api/labs/pedidos/[id]/pagamento/route'

const req = (method: string, body?: unknown, url = 'http://localhost/api/labs/pedidos') =>
  new NextRequest(url, {
    method,
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) })

function pedido(over: Linha = {}): Linha {
  return {
    id: 1, tutor_id: 10, pet_id: 20, origem: 'admin', tipo_cobranca: 'cliente', forma_cobranca: 'na_hora',
    clinica_id: null, vet_id: null, status: 'confirmado', status_pagamento: 'pendente',
    valor_total: 30, custo_total: 20, fatura_id: null, forma_pagamento: null, pago_em: null, recebido_por: null,
    criado_em: '2026-12-01T12:00:00Z',
    ...over,
  }
}

beforeEach(() => {
  sessao = { userId: 7, role: 'admin' }
  db.proximoId = 100
  db.erroInsert = {}
  db.inserts = []; db.updates = []; db.deletes = []
  db.tabelas = {
    pets: [{ id: 20, tutor_id: 10 }],
    clinicas: [
      { id: 3, ativo: true, lab_cobranca: 'fatura' },
      { id: 4, ativo: true, lab_cobranca: 'na_hora' },
      { id: 5, ativo: false, lab_cobranca: 'na_hora' },
    ],
    veterinarios: [{ id: 8, lab_cobranca: 'fatura', clinica_id: 4 }],
    lab_laboratorios: [
      { id: 1, nome: 'Labocani', ativo: true, margem_cliente_pct: 50, margem_parceiro_pct: 30 },
    ],
    lab_exames: [
      { id: 11, laboratorio_id: 1, codigo: 'A1', nome: 'Hemograma', prazo_dias_uteis: 2, custo: 20, preco_cliente: null, preco_parceiro: null, sob_consulta: false, ativo: true },
      { id: 12, laboratorio_id: 1, codigo: 'B2', nome: 'T4 livre', prazo_dias_uteis: 5, custo: '45.50', preco_cliente: null, preco_parceiro: null, sob_consulta: false, ativo: true },
    ],
    pedido_lab: [],
    pedido_lab_item: [],
  }
})

describe('autorização', () => {
  it('nega quem não é admin em todas as rotas', async () => {
    sessao = { userId: 9, role: 'user' }
    db.tabelas.pedido_lab = [pedido()]
    expect((await LISTAR(req('GET'))).status).toBe(403)
    expect((await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11] }))).status).toBe(403)
    expect((await DETALHE(req('GET'), params(1))).status).toBe(403)
    expect((await PATCH(req('PATCH', { status: 'coletado' }), params(1))).status).toBe(403)
    expect((await PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1))).status).toBe(403)
    expect((await DESFAZER(req('DELETE'), params(1))).status).toBe(403)
    expect(db.inserts).toHaveLength(0)
    expect(db.updates).toHaveLength(0)
  })

  it('sem cookie → 401; sessão inválida → 403', async () => {
    sessao = null
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11] }))
    expect(r.status).toBe(403)
    const semCookie = await LISTAR(new NextRequest('http://localhost/api/labs/pedidos'))
    expect(semCookie.status).toBe(401)
  })
})

describe('POST /api/labs/pedidos', () => {
  it('origem admin vira cobrança cliente, na hora, preço com margem cliente', async () => {
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11, 12] }))
    expect(r.status).toBe(201)
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab).toMatchObject({
      origem: 'admin', tipo_cobranca: 'cliente', forma_cobranca: 'na_hora',
      clinica_id: null, vet_id: null, status: 'confirmado', status_pagamento: 'pendente',
      valor_total: 98.25, custo_total: 65.5, criado_por: 7,
    })
    const itens = db.inserts.filter(i => i.tabela === 'pedido_lab_item').flatMap(i => i.linhas)
    expect(itens).toHaveLength(2)
    expect(itens[0]).toMatchObject({ pedido_id: 100, lab_exame_id: 11, laboratorio_id: 1, nome: 'Hemograma', custo_snapshot: 20, preco_snapshot: 30, prazo_dias_uteis: 2 })
    expect(itens[1]).toMatchObject({ lab_exame_id: 12, custo_snapshot: 45.5, preco_snapshot: 68.25 })
    expect((await r.json()).id).toBe(100)
  })

  it('ignora valor mandado pelo front', async () => {
    await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11], valor_total: 1, preco: 1 }))
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab.valor_total).toBe(30)
  })

  it('origem clínica com lab_cobranca fatura vira parceiro + fatura', async () => {
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'clinica', clinica_id: 3, itens: [11] }))
    expect(r.status).toBe(201)
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab).toMatchObject({ tipo_cobranca: 'parceiro', forma_cobranca: 'fatura', clinica_id: 3, vet_id: null, valor_total: 26 })
  })

  it('clínica que paga na hora vira parceiro + na hora', async () => {
    await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'clinica', clinica_id: 4, itens: [11] }))
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab).toMatchObject({ tipo_cobranca: 'parceiro', forma_cobranca: 'na_hora' })
  })

  it('origem vet: pagador é o vet (não grava a clínica dele)', async () => {
    await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'vet', vet_id: 8, clinica_id: 4, itens: [11] }))
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab).toMatchObject({ tipo_cobranca: 'parceiro', forma_cobranca: 'fatura', vet_id: 8, clinica_id: null })
  })

  it('origem admin não grava clínica/vet mesmo se vierem no corpo', async () => {
    await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', clinica_id: 3, vet_id: 8, itens: [11] }))
    const [cab] = db.inserts.filter(i => i.tabela === 'pedido_lab').flatMap(i => i.linhas)
    expect(cab).toMatchObject({ clinica_id: null, vet_id: null, forma_cobranca: 'na_hora' })
  })

  it('origem clínica sem clinica_id → 400', async () => {
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'clinica', itens: [11] }))
    expect(r.status).toBe(400)
    expect(db.inserts).toHaveLength(0)
  })

  it('origem vet sem vet_id → 400', async () => {
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'vet', itens: [11] }))
    expect(r.status).toBe(400)
  })

  it('clínica inativa → 400; inexistente → 404', async () => {
    expect((await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'clinica', clinica_id: 5, itens: [11] }))).status).toBe(400)
    expect((await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'clinica', clinica_id: 99, itens: [11] }))).status).toBe(404)
    expect(db.inserts).toHaveLength(0)
  })

  it('pet de outro tutor → 404', async () => {
    const r = await CRIAR(req('POST', { tutor_id: 11, pet_id: 20, origem: 'admin', itens: [11] }))
    expect(r.status).toBe(404)
    expect(db.inserts).toHaveLength(0)
  })

  it('origem inválida ou sem itens → 400', async () => {
    expect((await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'agente', itens: [11] }))).status).toBe(400)
    expect((await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [] }))).status).toBe(400)
  })

  it('exame sob consulta → 400 sem gravar', async () => {
    db.tabelas.lab_exames[0].sob_consulta = true
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11] }))
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/sob consulta/)
    expect(db.inserts).toHaveLength(0)
  })

  it('se os itens falham, apaga o pedido criado', async () => {
    db.erroInsert.pedido_lab_item = 'falhou'
    const r = await CRIAR(req('POST', { tutor_id: 10, pet_id: 20, origem: 'admin', itens: [11] }))
    expect(r.status).toBe(500)
    expect(db.deletes).toContain('pedido_lab')
    expect(db.tabelas.pedido_lab).toHaveLength(0)
  })
})

describe('GET /api/labs/pedidos', () => {
  it('lista com lucro, qtd de itens, busca por tutor/pet e resumo sem cancelados', async () => {
    db.tabelas.pedido_lab = [
      pedido({ id: 1, valor_total: '30.00', custo_total: '20.00', tutores: { nome: 'João Araújo', telefone: '21' }, pets: { nome: 'Rex' }, pedido_lab_item: [{ id: 1 }, { id: 2 }] }),
      pedido({ id: 2, status: 'cancelado', valor_total: 50, custo_total: 40, tutores: { nome: 'Maria', telefone: '22' }, pets: { nome: 'Mia' }, pedido_lab_item: [{ id: 3 }] }),
    ]
    const r = await LISTAR(req('GET'))
    const j = await r.json()
    expect(j.pedidos).toHaveLength(2)
    expect(j.pedidos[0]).toMatchObject({ id: 1, lucro: 10, qtd_itens: 2, valor_total: 30 })
    expect(j.pedidos[0].pedido_lab_item).toBeUndefined()
    expect(j.resumo).toMatchObject({ pedidos: 1, receita: 30, custo: 20, lucro: 10 })

    const busca = await (await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?q=joao'))).json()
    expect(busca.pedidos.map((p: { id: number }) => p.id)).toEqual([1])
    const porPet = await (await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?q=mia'))).json()
    expect(porPet.pedidos.map((p: { id: number }) => p.id)).toEqual([2])
  })

  it('pedidos antigos do DEV (rascunho, a_receber, valores nulos) não quebram a lista', async () => {
    db.tabelas.pedido_lab = [
      pedido({ id: 3, status: 'rascunho', status_pagamento: 'a_receber', valor_total: null, custo_total: 0, tutores: null, pets: null, pedido_lab_item: null }),
    ]
    const r = await LISTAR(req('GET'))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.pedidos[0]).toMatchObject({ id: 3, status: 'rascunho', valor_total: 0, lucro: 0, qtd_itens: 0 })
  })

  it('recusa filtro inválido', async () => {
    expect((await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?status=rascunho'))).status).toBe(400)
    expect((await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?de=01/12/2026'))).status).toBe(400)
  })
})

describe('GET /api/labs/pedidos/[id]', () => {
  it('traz itens com lucro, fatura e lucro total', async () => {
    db.tabelas.pedido_lab = [pedido({
      fatura_id: 4, lab_fatura: { id: 4, status: 'aberta', vencimento: '2027-01-10' },
      pedido_lab_item: [{ id: 2, custo_snapshot: '20.00', preco_snapshot: '26.00', lab_laboratorios: { nome: 'Labocani' } }],
    })]
    const j = await (await DETALHE(req('GET'), params(1))).json()
    expect(j.lucro).toBe(10)
    expect(j.fatura).toEqual({ id: 4, status: 'aberta', vencimento: '2027-01-10' })
    expect(j.itens[0]).toMatchObject({ lucro: 6, preco_snapshot: 26 })
  })

  it('inexistente → 404', async () => {
    expect((await DETALHE(req('GET'), params(9))).status).toBe(404)
  })
})

describe('PATCH /api/labs/pedidos/[id]', () => {
  it('avança status válido e grava enviado_em', async () => {
    db.tabelas.pedido_lab = [pedido({ status: 'coletado' })]
    const r = await PATCH(req('PATCH', { status: 'enviado' }), params(1))
    expect(r.status).toBe(200)
    expect(db.tabelas.pedido_lab[0].status).toBe('enviado')
    expect(db.tabelas.pedido_lab[0].enviado_em).toBeTruthy()
  })

  it('concluido grava concluido_em', async () => {
    db.tabelas.pedido_lab = [pedido({ status: 'enviado' })]
    await PATCH(req('PATCH', { status: 'concluido' }), params(1))
    expect(db.tabelas.pedido_lab[0].concluido_em).toBeTruthy()
  })

  it.each([
    ['confirmado', 'enviado'],
    ['confirmado', 'concluido'],
    ['concluido', 'coletado'],
    ['cancelado', 'confirmado'],
    ['rascunho', 'coletado'],
  ])('recusa transição %s → %s', async (de, para) => {
    db.tabelas.pedido_lab = [pedido({ status: de })]
    const r = await PATCH(req('PATCH', { status: para }), params(1))
    expect(r.status).toBe(409)
    expect(db.updates).toHaveLength(0)
  })

  it('status desconhecido → 400', async () => {
    db.tabelas.pedido_lab = [pedido()]
    expect((await PATCH(req('PATCH', { status: 'rascunho' }), params(1))).status).toBe(400)
  })

  it('cancela pedido pendente e grava cancelado_em', async () => {
    db.tabelas.pedido_lab = [pedido({ status: 'coleta_agendada' })]
    const r = await PATCH(req('PATCH', { status: 'cancelado' }), params(1))
    expect(r.status).toBe(200)
    expect(db.tabelas.pedido_lab[0]).toMatchObject({ status: 'cancelado' })
    expect(db.tabelas.pedido_lab[0].cancelado_em).toBeTruthy()
  })

  it.each([
    ['pago', { status_pagamento: 'pago' }, /desfaça o pagamento/],
    ['faturado', { status_pagamento: 'faturado', fatura_id: 4 }, /fatura/],
    ['enviado', { status: 'enviado' }, /enviado/],
  ])('recusa cancelar pedido %s com 409 e motivo', async (_n, over, motivo) => {
    db.tabelas.pedido_lab = [pedido(over)]
    const r = await PATCH(req('PATCH', { status: 'cancelado' }), params(1))
    expect(r.status).toBe(409)
    expect((await r.json()).error).toMatch(motivo)
    expect(db.updates).toHaveLength(0)
  })

  it('edita observações', async () => {
    db.tabelas.pedido_lab = [pedido({ status: 'concluido' })]
    const r = await PATCH(req('PATCH', { observacoes: '  resultado por e-mail ' }), params(1))
    expect(r.status).toBe(200)
    expect(db.tabelas.pedido_lab[0].observacoes).toBe('resultado por e-mail')
  })
})

describe('pagamento na hora', () => {
  it('marca pago com forma, data e quem recebeu', async () => {
    db.tabelas.pedido_lab = [pedido()]
    const r = await PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1))
    expect(r.status).toBe(200)
    expect(db.tabelas.pedido_lab[0]).toMatchObject({ status_pagamento: 'pago', forma_pagamento: 'pix', recebido_por: 7 })
    expect(db.tabelas.pedido_lab[0].pago_em).toBeTruthy()
  })

  it('recusa pedido de fatura (409)', async () => {
    db.tabelas.pedido_lab = [pedido({ forma_cobranca: 'fatura', tipo_cobranca: 'parceiro', origem: 'clinica', clinica_id: 3 })]
    const r = await PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1))
    expect(r.status).toBe(409)
    expect((await r.json()).error).toMatch(/fatura/)
    expect(db.updates).toHaveLength(0)
  })

  it('recusa forma inválida (400)', async () => {
    db.tabelas.pedido_lab = [pedido()]
    expect((await PAGAR(req('POST', { forma_pagamento: 'cheque' }), params(1))).status).toBe(400)
    expect((await PAGAR(req('POST', {}), params(1))).status).toBe(400)
  })

  it('recusa pedido já pago e pedido cancelado', async () => {
    db.tabelas.pedido_lab = [pedido({ status_pagamento: 'pago' })]
    expect((await PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1))).status).toBe(409)
    db.tabelas.pedido_lab = [pedido({ status: 'cancelado' })]
    expect((await PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1))).status).toBe(409)
  })

  it('corrida: se outro clique já pagou entre a leitura e o update, devolve 409', async () => {
    db.tabelas.pedido_lab = [pedido()]
    const [r1, r2] = await Promise.all([
      PAGAR(req('POST', { forma_pagamento: 'pix' }), params(1)),
      PAGAR(req('POST', { forma_pagamento: 'dinheiro' }), params(1)),
    ])
    const status = [r1.status, r2.status].sort()
    expect(status).toEqual([200, 409])
  })

  it('desfaz pagamento na hora', async () => {
    db.tabelas.pedido_lab = [pedido({ status_pagamento: 'pago', forma_pagamento: 'pix', pago_em: 'x', recebido_por: 7 })]
    const r = await DESFAZER(req('DELETE'), params(1))
    expect(r.status).toBe(200)
    expect(db.tabelas.pedido_lab[0]).toMatchObject({ status_pagamento: 'pendente', forma_pagamento: null, pago_em: null, recebido_por: null })
  })

  it('não desfaz pagamento de fatura nem pedido pendente', async () => {
    db.tabelas.pedido_lab = [pedido({ forma_cobranca: 'fatura', status_pagamento: 'pago', fatura_id: 4 })]
    expect((await DESFAZER(req('DELETE'), params(1))).status).toBe(409)
    db.tabelas.pedido_lab = [pedido()]
    expect((await DESFAZER(req('DELETE'), params(1))).status).toBe(409)
    expect(db.updates).toHaveLength(0)
  })
})
