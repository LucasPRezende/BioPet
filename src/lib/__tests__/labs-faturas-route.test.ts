import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// Banco em memória que APLICA os filtros (eq/neq/is/in/lt...) — as rotas de
// fatura dependem do filtro do UPDATE para não pegar pedido de outra fatura,
// então o teste precisa que o filtro tenha efeito de verdade.
type Linha = Record<string, unknown>
let db: Record<string, Linha[]> = {}
let proximoId = 500
let sessao: { userId: number; role: string } | null = { userId: 5, role: 'admin' }
/** Roda antes de cada UPDATE (simula outro usuário mexendo no meio). */
let antesDoUpdate: ((tabela: string) => void) | null = null

function builder(tabela: string) {
  const filtros: ((r: Linha) => boolean)[] = []
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  let valores: Linha = {}
  let novas: Linha[] = []
  let limite: number | null = null

  const executar = (): { data: Linha[] | null; error: null } => {
    const linhas = db[tabela] ?? (db[tabela] = [])
    if (op === 'insert') {
      const inseridas = novas.map(n => ({ id: proximoId++, ...n }))
      linhas.push(...inseridas)
      return { data: inseridas, error: null }
    }
    const alvo = linhas.filter(r => filtros.every(f => f(r)))
    if (op === 'update') {
      antesDoUpdate?.(tabela)
      const alvoAgora = linhas.filter(r => filtros.every(f => f(r)))
      for (const r of alvoAgora) Object.assign(r, valores)
      return { data: alvoAgora.map(r => ({ ...r })), error: null }
    }
    if (op === 'delete') {
      db[tabela] = linhas.filter(r => !alvo.includes(r))
      return { data: alvo, error: null }
    }
    const res = alvo.map(r => ({ ...r }))
    return { data: limite !== null ? res.slice(0, limite) : res, error: null }
  }

  const b: Record<string, unknown> = {}
  b.select = () => b
  b.order  = () => b
  b.limit  = (n: number) => { limite = n; return b }
  b.eq  = (c: string, v: unknown) => { filtros.push(r => r[c] === v); return b }
  b.neq = (c: string, v: unknown) => { filtros.push(r => r[c] !== v); return b }
  b.is  = (c: string, v: unknown) => { filtros.push(r => (r[c] ?? null) === v); return b }
  b.in  = (c: string, vs: unknown[]) => { filtros.push(r => vs.includes(r[c])); return b }
  b.lt  = (c: string, v: string) => { filtros.push(r => String(r[c]) < v); return b }
  b.insert = (l: Linha | Linha[]) => { op = 'insert'; novas = Array.isArray(l) ? l : [l]; return b }
  b.update = (v: Linha) => { op = 'update'; valores = v; return b }
  b.delete = () => { op = 'delete'; return b }
  b.single      = async () => { const r = executar(); return { data: r.data?.[0] ?? null, error: null } }
  b.maybeSingle = async () => { const r = executar(); return { data: r.data?.[0] ?? null, error: null } }
  b.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
    Promise.resolve(executar()).then(ok, falha)
  return b
}

// Funções do banco (migration v59) reproduzidas em memória com a MESMA regra do
// SQL: o teste cobre a rota usando a função; o SQL em si é conferido no DEV.
type RespRpc = { data: unknown; error: { message: string } | null }
const falha = (message: string): RespRpc => ({ data: null, error: { message } })
const rpcs: Record<string, (a: Record<string, unknown>) => RespRpc> = {
  lab_gerar_fatura: a => {
    antesDoUpdate?.('pedido_lab')   // outro usuário mexe antes da trava
    const clin = a.p_clinica_id as number | null
    const vet  = a.p_vet_id as number | null
    if ((clin === null) === (vet === null)) return falha('LAB_PAGADOR_INVALIDO')
    const ids = Array.from(new Set(a.p_pedido_ids as number[]))
    if (!ids.length) return falha('LAB_SEM_PEDIDOS')
    const eleg = db.pedido_lab.filter(p => ids.includes(p.id as number)
      && p.forma_cobranca === 'fatura' && p.status !== 'cancelado'
      && (p.fatura_id ?? null) === null && p.status_pagamento === 'pendente'
      && (clin !== null ? p.clinica_id === clin : (p.vet_id === vet && (p.clinica_id ?? null) === null)))
    if (eleg.length !== ids.length) return falha('LAB_PEDIDO_INELEGIVEL')
    const id = proximoId++
    const total = Math.round(eleg.reduce((s, p) => s + Number(p.valor_total), 0) * 100) / 100
    db.lab_fatura.push({ id, clinica_id: clin, vet_id: vet, vencimento: a.p_vencimento, valor_total: total,
      status: 'aberta', observacoes: a.p_observacoes, criado_por: a.p_criado_por, criado_em: new Date().toISOString(),
      forma_pagamento: null, pago_em: null, cancelada_em: null, cancelada_por: null })
    ;(db.lab_fatura_pedido ??= []).push(...eleg.map(p => ({ fatura_id: id, pedido_id: p.id, valor: p.valor_total })))
    for (const p of eleg) Object.assign(p, { fatura_id: id, status_pagamento: 'faturado' })
    return { data: id, error: null }
  },
  lab_pagar_fatura: a => mudarFatura(a.p_fatura_id as number, 'aberta',
    { status: 'paga', forma_pagamento: a.p_forma, pago_em: a.p_pago_em },
    { status_pagamento: 'pago', forma_pagamento: a.p_forma, pago_em: a.p_pago_em, recebido_por: a.p_recebido_por }),
  lab_cancelar_fatura: a => mudarFatura(a.p_fatura_id as number, 'aberta',
    { status: 'cancelada', cancelada_em: new Date().toISOString(), cancelada_por: a.p_cancelada_por },
    { status_pagamento: 'pendente', fatura_id: null }),
  lab_estornar_fatura: a => mudarFatura(a.p_fatura_id as number, 'paga',
    { status: 'aberta', forma_pagamento: null, pago_em: null },
    { status_pagamento: 'faturado', forma_pagamento: null, pago_em: null, recebido_por: null }),
}
function mudarFatura(id: number, exigido: string, naFatura: Linha, nosPedidos: Linha): RespRpc {
  antesDoUpdate?.('lab_fatura')
  const f = db.lab_fatura.find(x => x.id === id)
  if (!f) return falha('LAB_FATURA_NAO_ENCONTRADA')
  if (f.status !== exigido) return falha(`LAB_FATURA_STATUS:${f.status}`)
  Object.assign(f, naFatura)
  for (const p of db.pedido_lab.filter(p => p.fatura_id === id)) Object.assign(p, nosPedidos)
  return { data: null, error: null }
}
const chamadasRpc: string[] = []

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (t: string) => builder(t),
    rpc: async (nome: string, args: Record<string, unknown>) => { chamadasRpc.push(nome); return rpcs[nome](args) },
  },
}))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

import { GET as GET_FATURAS, POST as POST_FATURA } from '@/app/api/labs/faturas/route'
import { GET as GET_FATURA, PATCH as PATCH_FATURA } from '@/app/api/labs/faturas/[id]/route'
import { GET as GET_PAGADORES, PATCH as PATCH_PAGADOR } from '@/app/api/labs/pagadores/route'

const req = (url: string, method = 'GET', body?: unknown, cookie = true) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { ...(cookie ? { cookie: 'sys_session=x' } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) })

function pedido(id: number, extra: Linha): Linha {
  return {
    id, tutor_id: 1, pet_id: 1, origem: 'clinica', tipo_cobranca: 'parceiro',
    forma_cobranca: 'fatura', status: 'confirmado', status_pagamento: 'pendente',
    fatura_id: null, clinica_id: null, vet_id: null, valor_total: 0, custo_total: 0,
    forma_pagamento: null, pago_em: null, recebido_por: null,
    criado_em: `2026-12-0${(id % 7) + 1}T12:00:00Z`,
    ...extra,
  }
}

beforeEach(() => {
  // "Hoje" em Brasília: 08/12/2026
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-08T15:00:00Z'))
  sessao = { userId: 5, role: 'admin' }
  antesDoUpdate = null
  chamadasRpc.length = 0
  proximoId = 500
  db = {
    clinicas: [
      { id: 1, nome: 'Clínica Alfa', ativo: true, lab_cobranca: 'fatura', lab_dia_vencimento: 15, email: 'alfa@x.com', telefone: '21999990000' },
      { id: 2, nome: 'Clínica Beta', ativo: true, lab_cobranca: 'fatura', lab_dia_vencimento: 5,  email: null, telefone: null },
    ],
    veterinarios: [
      { id: 3, nome: 'Dra. Carla', clinica_id: 1, lab_cobranca: 'fatura', lab_dia_vencimento: null, email: null, whatsapp: '21988887777' },
    ],
    pedido_lab: [
      pedido(1, { clinica_id: 1, valor_total: 100 }),
      pedido(2, { clinica_id: 1, vet_id: 3, valor_total: 50.5 }),  // clínica paga, não o vet
      pedido(3, { vet_id: 3, valor_total: 30 }),
      pedido(4, { clinica_id: 2, valor_total: 10.1 }),
      pedido(5, { clinica_id: 2, valor_total: 0.2 }),
      // não elegíveis:
      pedido(6, { clinica_id: 1, valor_total: 999, fatura_id: 77, status_pagamento: 'faturado' }),
      pedido(7, { clinica_id: 1, valor_total: 999, status: 'cancelado' }),
      pedido(8, { clinica_id: 1, valor_total: 999, forma_cobranca: 'na_hora' }),
      pedido(9, { clinica_id: 1, valor_total: 999, status_pagamento: 'pago' }),
    ],
    lab_fatura: [],
    lab_fatura_pedido: [],
    tutores: [{ id: 1, nome: 'Maria', telefone: '21900000000' }],
    pets: [{ id: 1, nome: 'Rex', especie: 'canina' }],
    pedido_lab_item: [],
  }
})

afterEach(() => { vi.useRealTimers() })

const pedidoDb = (id: number) => db.pedido_lab.find(p => p.id === id)!

describe('acesso', () => {
  it('nega quem não é admin em todas as rotas', async () => {
    sessao = { userId: 9, role: 'user' }
    expect((await GET_FATURAS(req('/api/labs/faturas'))).status).toBe(403)
    expect((await POST_FATURA(req('/api/labs/faturas', 'POST', { clinica_id: 1, vencimento: '2026-12-20' }))).status).toBe(403)
    expect((await GET_FATURA(req('/api/labs/faturas/1'), params(1))).status).toBe(403)
    expect((await PATCH_FATURA(req('/api/labs/faturas/1', 'PATCH', { acao: 'cancelar' }), params(1))).status).toBe(403)
    expect((await GET_PAGADORES(req('/api/labs/pagadores'))).status).toBe(403)
    expect((await PATCH_PAGADOR(req('/api/labs/pagadores', 'PATCH', { tipo: 'clinica', id: 1, lab_cobranca: 'na_hora', lab_dia_vencimento: null }))).status).toBe(403)
    expect(db.lab_fatura).toHaveLength(0)
  })

  it('sem cookie → 401', async () => {
    expect((await GET_FATURAS(req('/api/labs/faturas', 'GET', undefined, false))).status).toBe(401)
  })
})

describe('GET /api/labs/faturas', () => {
  it('agrupa a faturar por pagador (clínica antes do vet) e sugere vencimento pelo dia configurado', async () => {
    const r = await GET_FATURAS(req('/api/labs/faturas'))
    expect(r.status).toBe(200)
    const j = await r.json()
    const porChave = Object.fromEntries(j.a_faturar.map((g: Linha) => [g.clinica_id ? `c${g.clinica_id}` : `v${g.vet_id}`, g]))
    expect(Object.keys(porChave).sort()).toEqual(['c1', 'c2', 'v3'])

    expect(porChave.c1).toMatchObject({ pagador_nome: 'Clínica Alfa', qtd_pedidos: 2, valor_total: 150.5, vencimento_sugerido: '2026-12-15' })
    expect(porChave.c1.pedido_ids.sort()).toEqual([1, 2])
    // dia 5 já passou em 08/12 → mês seguinte
    expect(porChave.c2).toMatchObject({ pagador_nome: 'Clínica Beta', qtd_pedidos: 2, valor_total: 10.3, vencimento_sugerido: '2027-01-05' })
    // vet sem dia configurado → hoje + 7
    expect(porChave.v3).toMatchObject({ pagador_nome: 'Dra. Carla', qtd_pedidos: 1, valor_total: 30, vencimento_sugerido: '2026-12-15' })
  })

  it('lista faturas com flag vencida e resumo do que está em aberto', async () => {
    db.lab_fatura = [
      { id: 10, clinica_id: 1, vet_id: null, vencimento: '2026-12-01', valor_total: 80,  status: 'aberta', criado_em: '2026-11-20T10:00:00Z' },
      { id: 11, clinica_id: 2, vet_id: null, vencimento: '2026-12-20', valor_total: 40,  status: 'aberta', criado_em: '2026-12-01T10:00:00Z' },
      { id: 12, clinica_id: null, vet_id: 3, vencimento: '2026-11-01', valor_total: 500, status: 'paga',  criado_em: '2026-10-20T10:00:00Z' },
    ]
    db.pedido_lab.push(pedido(20, { clinica_id: 1, fatura_id: 10, status_pagamento: 'faturado', valor_total: 80 }))
    db.lab_fatura_pedido = [{ fatura_id: 10, pedido_id: 20, valor: 80 }]

    const j = await (await GET_FATURAS(req('/api/labs/faturas'))).json()
    const f10 = j.faturas.find((f: Linha) => f.id === 10)
    expect(f10).toMatchObject({ vencida: true, pagador_nome: 'Clínica Alfa', qtd_pedidos: 1 })
    expect(j.faturas.find((f: Linha) => f.id === 11).vencida).toBe(false)
    expect(j.faturas.find((f: Linha) => f.id === 12)).toMatchObject({ vencida: false, pagador_nome: 'Dra. Carla' })
    expect(j.resumo).toEqual({ total_aberto: 120, qtd_aberto: 2, total_vencido: 80, qtd_vencido: 1 })

    const so = await (await GET_FATURAS(req('/api/labs/faturas?status=vencida'))).json()
    expect(so.faturas.map((f: Linha) => f.id)).toEqual([10])
  })
})

describe('POST /api/labs/faturas', () => {
  const post = (body: unknown) => POST_FATURA(req('/api/labs/faturas', 'POST', body))

  it('sem pagador → 400', async () => {
    expect((await post({ vencimento: '2026-12-20' })).status).toBe(400)
    expect(db.lab_fatura).toHaveLength(0)
  })

  it('com clínica E vet → 400', async () => {
    expect((await post({ clinica_id: 1, vet_id: 3, vencimento: '2026-12-20' })).status).toBe(400)
    expect(db.lab_fatura).toHaveLength(0)
  })

  it('vencimento no passado ou inválido → 400', async () => {
    expect((await post({ clinica_id: 1, vencimento: '2026-12-07' })).status).toBe(400)
    expect((await post({ clinica_id: 1, vencimento: '2026-02-30' })).status).toBe(400)
    expect(db.lab_fatura).toHaveLength(0)
  })

  it('pedido não elegível (já em outra fatura, cancelado, na hora, pago ou de outro pagador) → 409', async () => {
    for (const id of [6, 7, 8, 9, 3, 4]) {
      const r = await post({ clinica_id: 1, vencimento: '2026-12-20', pedido_ids: [1, id] })
      expect(r.status).toBe(409)
    }
    expect(db.lab_fatura).toHaveLength(0)
    expect(pedidoDb(1).fatura_id).toBeNull()
  })

  it('cria a fatura com o total calculado no backend e marca os pedidos como faturados', async () => {
    const r = await post({ clinica_id: 1, vencimento: '2026-12-20', valor_total: 1, observacoes: ' dez/26 ' })
    expect(r.status).toBe(201)
    expect(db.lab_fatura).toHaveLength(1)
    const f = db.lab_fatura[0]
    expect(f).toMatchObject({ clinica_id: 1, vet_id: null, vencimento: '2026-12-20', valor_total: 150.5, status: 'aberta', criado_por: 5, observacoes: 'dez/26' })
    for (const id of [1, 2]) expect(pedidoDb(id)).toMatchObject({ fatura_id: f.id, status_pagamento: 'faturado' })
    expect(chamadasRpc).toEqual(['lab_gerar_fatura'])
    expect(db.lab_fatura_pedido).toEqual([
      { fatura_id: f.id, pedido_id: 1, valor: 100 },
      { fatura_id: f.id, pedido_id: 2, valor: 50.5 },
    ])
    // os outros não mudam
    expect(pedidoDb(3)).toMatchObject({ fatura_id: null, status_pagamento: 'pendente' })
    expect(pedidoDb(6).fatura_id).toBe(77)
  })

  it('fatura do vet só pega pedidos sem clínica', async () => {
    const r = await post({ vet_id: 3, vencimento: '2026-12-20' })
    expect(r.status).toBe(201)
    expect(db.lab_fatura[0]).toMatchObject({ vet_id: 3, clinica_id: null, valor_total: 30 })
    expect(pedidoDb(3).status_pagamento).toBe('faturado')
    expect(pedidoDb(2).status_pagamento).toBe('pendente')
  })

  it('com pedido_ids fatura só os escolhidos', async () => {
    const r = await post({ clinica_id: 2, vencimento: '2026-12-20', pedido_ids: [5] })
    expect(r.status).toBe(201)
    expect(db.lab_fatura[0].valor_total).toBe(0.2)
    expect(pedidoDb(4).fatura_id).toBeNull()
  })

  it('pagador sem nada a faturar → 400', async () => {
    db.pedido_lab = db.pedido_lab.filter(p => p.clinica_id !== 2)
    expect((await post({ clinica_id: 2, vencimento: '2026-12-20' })).status).toBe(400)
    expect(db.lab_fatura).toHaveLength(0)
  })

  it('pedido pego por outra fatura no meio → a função recusa sem gravar nada e devolve 409', async () => {
    antesDoUpdate = tabela => {
      if (tabela === 'pedido_lab' && pedidoDb(2).fatura_id === null) {
        Object.assign(pedidoDb(2), { fatura_id: 999, status_pagamento: 'faturado' })
      }
    }
    const r = await post({ clinica_id: 1, vencimento: '2026-12-20' })
    expect(r.status).toBe(409)
    expect(db.lab_fatura).toHaveLength(0)
    expect(pedidoDb(1)).toMatchObject({ fatura_id: null, status_pagamento: 'pendente' })
    expect(pedidoDb(2).fatura_id).toBe(999)
    expect(db.lab_fatura_pedido).toHaveLength(0)
  })
})

describe('PATCH /api/labs/faturas/[id]', () => {
  beforeEach(() => {
    db.lab_fatura = [
      { id: 50, clinica_id: 1, vet_id: null, vencimento: '2026-12-20', valor_total: 150.5, status: 'aberta', forma_pagamento: null, pago_em: null, criado_em: '2026-12-08T10:00:00Z' },
    ]
    Object.assign(pedidoDb(1), { fatura_id: 50, status_pagamento: 'faturado' })
    Object.assign(pedidoDb(2), { fatura_id: 50, status_pagamento: 'faturado' })
    db.lab_fatura_pedido = [
      { fatura_id: 50, pedido_id: 1, valor: 100 },
      { fatura_id: 50, pedido_id: 2, valor: 50.5 },
    ]
  })
  const patch = (body: unknown, id = 50) => PATCH_FATURA(req(`/api/labs/faturas/${id}`, 'PATCH', body), params(id))
  const fatura = () => db.lab_fatura.find(f => f.id === 50)!

  it('pagar marca a fatura e todos os pedidos como pagos', async () => {
    const r = await patch({ acao: 'pagar', forma_pagamento: 'pix', pago_em: '2026-12-08' })
    expect(r.status).toBe(200)
    expect(fatura()).toMatchObject({ status: 'paga', forma_pagamento: 'pix' })
    expect(String(fatura().pago_em)).toContain('2026-12-08')
    for (const id of [1, 2]) {
      expect(pedidoDb(id)).toMatchObject({ status_pagamento: 'pago', forma_pagamento: 'pix', recebido_por: 5, fatura_id: 50 })
    }
    expect(pedidoDb(3).status_pagamento).toBe('pendente')
  })

  it('pagar valida forma e data', async () => {
    expect((await patch({ acao: 'pagar', forma_pagamento: 'cheque' })).status).toBe(400)
    expect((await patch({ acao: 'pagar', forma_pagamento: 'pix', pago_em: '2026-12-09' })).status).toBe(400)
    expect(fatura().status).toBe('aberta')
  })

  it('cancelar devolve os pedidos para pendente e sem fatura', async () => {
    const r = await patch({ acao: 'cancelar' })
    expect(r.status).toBe(200)
    expect(fatura().status).toBe('cancelada')
    for (const id of [1, 2]) expect(pedidoDb(id)).toMatchObject({ status_pagamento: 'pendente', fatura_id: null })

    // e voltam para "a faturar"
    const j = await (await GET_FATURAS(req('/api/labs/faturas'))).json()
    const c1 = j.a_faturar.find((g: Linha) => g.clinica_id === 1)
    expect(c1.pedido_ids.sort()).toEqual([1, 2])
    expect(fatura().cancelada_por).toBe(5)
  })

  it('fatura cancelada continua mostrando os pedidos que tinha (histórico)', async () => {
    await patch({ acao: 'cancelar' })
    // pedido 1 sofre reajuste depois e entra em outra fatura: a cancelada mostra o valor de quando entrou
    Object.assign(pedidoDb(1), { valor_total: 120, fatura_id: 51, status_pagamento: 'faturado' })
    const j = await (await GET_FATURA(req('/api/labs/faturas/50'), params(50))).json()
    expect(j.fatura.status).toBe('cancelada')
    expect(j.pedidos.map((p: Linha) => [p.id, p.valor_total])).toEqual(expect.arrayContaining([[1, 100], [2, 50.5]]))
    expect(j.soma_pedidos).toBe(150.5)
    const lista = await (await GET_FATURAS(req('/api/labs/faturas?status=cancelada'))).json()
    expect(lista.faturas[0]).toMatchObject({ id: 50, qtd_pedidos: 2 })
  })

  it('fatura que mudou de status entre a conferência e a função → 409 sem mexer nos pedidos', async () => {
    antesDoUpdate = tabela => { if (tabela === 'lab_fatura') fatura().status = 'cancelada' }
    const r = await patch({ acao: 'pagar', forma_pagamento: 'pix' })
    expect(r.status).toBe(409)
    expect((await r.json()).error).toContain('cancelada')
    expect(pedidoDb(1).status_pagamento).toBe('faturado')
  })

  it('não paga fatura cancelada', async () => {
    fatura().status = 'cancelada'
    const r = await patch({ acao: 'pagar', forma_pagamento: 'pix' })
    expect(r.status).toBe(409)
    expect(fatura().status).toBe('cancelada')
    expect(pedidoDb(1).status_pagamento).toBe('faturado')
  })

  it('não cancela fatura paga (estorna antes)', async () => {
    fatura().status = 'paga'
    expect((await patch({ acao: 'cancelar' })).status).toBe(409)
  })

  it('estornar volta a fatura para aberta e os pedidos para faturado', async () => {
    await patch({ acao: 'pagar', forma_pagamento: 'dinheiro' })
    const r = await patch({ acao: 'estornar' })
    expect(r.status).toBe(200)
    expect(fatura()).toMatchObject({ status: 'aberta', forma_pagamento: null, pago_em: null })
    for (const id of [1, 2]) {
      expect(pedidoDb(id)).toMatchObject({ status_pagamento: 'faturado', forma_pagamento: null, pago_em: null, recebido_por: null, fatura_id: 50 })
    }
  })

  it('estornar fatura aberta → 409', async () => {
    expect((await patch({ acao: 'estornar' })).status).toBe(409)
  })

  it('altera vencimento só de fatura aberta e não aceita data passada', async () => {
    expect((await patch({ acao: 'vencimento', vencimento: '2027-01-10' })).status).toBe(200)
    expect(fatura().vencimento).toBe('2027-01-10')
    expect((await patch({ acao: 'vencimento', vencimento: '2026-12-01' })).status).toBe(400)
    fatura().status = 'paga'
    expect((await patch({ acao: 'vencimento', vencimento: '2027-02-10' })).status).toBe(409)
    expect(fatura().vencimento).toBe('2027-01-10')
  })

  it('fatura inexistente → 404; ação inválida → 400', async () => {
    expect((await patch({ acao: 'cancelar' }, 404)).status).toBe(404)
    expect((await patch({ acao: 'apagar' })).status).toBe(400)
  })

  it('GET traz pagador e pedidos com tutor, pet e exames', async () => {
    db.pedido_lab_item = [
      { id: 1, pedido_id: 1, codigo: 'T4', nome: 'T4 livre', preco_snapshot: 100 },
      { id: 2, pedido_id: 2, codigo: null, nome: 'Cortisol', preco_snapshot: 50.5 },
    ]
    const r = await GET_FATURA(req('/api/labs/faturas/50'), params(50))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.pagador).toMatchObject({ tipo: 'clinica', nome: 'Clínica Alfa', telefone: '21999990000' })
    expect(j.pedidos).toHaveLength(2)
    expect(j.pedidos[0]).toMatchObject({ tutor: 'Maria', pet: 'Rex' })
    expect(j.pedidos.flatMap((p: { itens: Linha[] }) => p.itens.map(i => i.nome)).sort()).toEqual(['Cortisol', 'T4 livre'])
    expect(j.soma_pedidos).toBe(150.5)
  })
})

describe('/api/labs/pagadores', () => {
  const patch = (body: unknown) => PATCH_PAGADOR(req('/api/labs/pagadores', 'PATCH', body))

  it('GET devolve clínicas e vets com a configuração de cobrança', async () => {
    const j = await (await GET_PAGADORES(req('/api/labs/pagadores'))).json()
    expect(j.clinicas[0]).toMatchObject({ id: 1, nome: 'Clínica Alfa', lab_cobranca: 'fatura', lab_dia_vencimento: 15 })
    expect(j.vets[0]).toMatchObject({ id: 3, clinica_id: 1, lab_cobranca: 'fatura' })
  })

  it.each([0, 29, 1.5, 'abc', -3])('rejeita dia de vencimento %s', async dia => {
    const r = await patch({ tipo: 'clinica', id: 1, lab_cobranca: 'fatura', lab_dia_vencimento: dia })
    expect(r.status).toBe(400)
    expect(db.clinicas[0].lab_dia_vencimento).toBe(15)
  })

  it('aceita dia 1..28 e dia vazio', async () => {
    expect((await patch({ tipo: 'clinica', id: 1, lab_cobranca: 'fatura', lab_dia_vencimento: 28 })).status).toBe(200)
    expect(db.clinicas[0].lab_dia_vencimento).toBe(28)
    expect((await patch({ tipo: 'vet', id: 3, lab_cobranca: 'na_hora', lab_dia_vencimento: null })).status).toBe(200)
    expect(db.veterinarios[0]).toMatchObject({ lab_cobranca: 'na_hora', lab_dia_vencimento: null })
  })

  it('rejeita tipo e forma de cobrança inválidos; id inexistente → 404', async () => {
    expect((await patch({ tipo: 'tutor', id: 1, lab_cobranca: 'fatura', lab_dia_vencimento: 10 })).status).toBe(400)
    expect((await patch({ tipo: 'clinica', id: 1, lab_cobranca: 'boleto', lab_dia_vencimento: 10 })).status).toBe(400)
    expect((await patch({ tipo: 'clinica', id: 999, lab_cobranca: 'fatura', lab_dia_vencimento: 10 })).status).toBe(404)
  })

  it('mudar a configuração não mexe em pedidos já criados', async () => {
    const antes = JSON.stringify(db.pedido_lab)
    await patch({ tipo: 'clinica', id: 1, lab_cobranca: 'na_hora', lab_dia_vencimento: null })
    expect(JSON.stringify(db.pedido_lab)).toBe(antes)
  })
})
