import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Banco em memória que respeita os filtros (eq/neq/is/in), como nos outros testes de labs.
type Linha = Record<string, unknown>
const db = {
  tabelas: {} as Record<string, Linha[]>,
  inserts: [] as { tabela: string; linhas: Linha[] }[],
  updates: [] as { tabela: string; valores: Linha }[],
}
let sessao: { userId: number; role: string } | null = { userId: 7, role: 'admin' }

function builder(tabela: string) {
  let op: 'select' | 'insert' | 'update' = 'select'
  let payload: Linha[] = []
  let valores: Linha = {}
  const filtros: ((l: Linha) => boolean)[] = []
  const executar = () => {
    const linhas = (db.tabelas[tabela] ??= [])
    const casa = (l: Linha) => filtros.every(f => f(l))
    if (op === 'insert') {
      const novas = payload.map((l, i) => ({ id: 900 + i, ...l }))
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
  const primeira = async () => { const r = executar(); return { data: r.data ? (r.data[0] ?? null) : null, error: r.error } }
  b.single = primeira
  b.maybeSingle = primeira
  b.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => Promise.resolve(executar()).then(ok, falha)
  return b
}

const enviarWhats = vi.fn(async (_tel: string, _texto: string) => true)
const criarPreferencia = vi.fn(async (_x: unknown) => ({ id: 'pref-1', init_point: 'https://mp.example/pay/pref-1' }))
const expirar = vi.fn(async (_id: string) => {})
const gerarPdf = vi.fn(async (_e: unknown) => Buffer.from('%PDF-fake'))

vi.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => builder(t) } }))
vi.mock('@/lib/system-auth', () => ({ SESSION_COOKIE_NAME: 'sys_session', parseSystemSession: async () => sessao }))
vi.mock('@/lib/evolution', () => ({ sendWhatsAppText: (t: string, m: string) => enviarWhats(t, m) }))
vi.mock('@/lib/mp-preference', () => ({ expirarPreferenciaMp: (id: string) => expirar(id) }))
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: class {},
  Preference: class { create(x: unknown) { return criarPreferencia(x) } },
}))
vi.mock('@/lib/generate-etiqueta-tubo-pdf', () => ({ generateEtiquetasTuboPDF: (e: unknown) => gerarPdf(e) }))

import { GET as DETALHE, PATCH } from '@/app/api/labs/pedidos/[id]/route'
import { GET as LISTAR } from '@/app/api/labs/pedidos/route'
import { GET as ETIQUETAS } from '@/app/api/labs/pedidos/[id]/etiquetas/route'
import { POST as COBRAR } from '@/app/api/labs/pedidos/[id]/cobranca/route'
import { POST as PAGAR, DELETE as DESFAZER } from '@/app/api/labs/pedidos/[id]/pagamento/route'
import { baixarPedidoLabPeloMp } from '@/lib/lab-webhook'
import type { EtiquetaTubo } from '@/lib/lab-tubos'

const req = (method: string, body?: unknown, url = 'http://localhost/api/labs/pedidos/1') =>
  new NextRequest(url, {
    method,
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })

const LABOCANI = { nome: 'Labocani' }
const HORMONALLE = { nome: 'Hormonalle' }

function pedido(over: Linha = {}): Linha {
  return {
    id: 1, tutor_id: 10, pet_id: 20, origem: 'admin', tipo_cobranca: 'cliente', forma_cobranca: 'na_hora',
    clinica_id: null, vet_id: null, status: 'confirmado', status_pagamento: 'pendente',
    valor_total: 60, custo_total: 40, fatura_id: null, forma_pagamento: null, pago_em: null, recebido_por: null,
    criado_em: '2026-12-08T12:00:00Z',
    mp_init_point: null, mp_preference_id: null, mp_payment_id: null, cobranca_enviada_em: null, cobranca_telefone: null,
    tutores: { nome: 'Ana Souza', telefone: '(21) 99999-1111' },
    pets: { nome: 'Rex', especie: 'Cão' },
    clinicas: null, veterinarios: null,
    pedido_lab_item: [
      { id: 1, lab_exame_id: 11, laboratorio_id: 3, nome: 'Hemograma', preco_snapshot: 30, custo_snapshot: 20, lab_laboratorios: LABOCANI },
      { id: 2, lab_exame_id: 12, laboratorio_id: 3, nome: 'ALT (TGP)', preco_snapshot: 15, custo_snapshot: 10, lab_laboratorios: LABOCANI },
      { id: 3, lab_exame_id: 21, laboratorio_id: 2, nome: 'T4T (RIE)', preco_snapshot: 15, custo_snapshot: 10, lab_laboratorios: HORMONALLE },
    ],
    ...over,
  }
}

beforeEach(() => {
  sessao = { userId: 7, role: 'admin' }
  db.inserts = []; db.updates = []
  enviarWhats.mockClear(); enviarWhats.mockImplementation(async () => true)
  criarPreferencia.mockClear(); expirar.mockClear(); gerarPdf.mockClear()
  process.env.MP_ACCESS_TOKEN = 'TEST-token'
  db.tabelas = {
    pedido_lab: [pedido()],
    lab_exames: [
      { id: 11, categoria: 'HEMATOLOGIA', tubos: null },
      { id: 12, categoria: 'BIOQUÍMICAS', tubos: null },
      { id: 21, categoria: 'INVESTIGAÇÃO DA FUNÇÃO TIREOIDIANA', tubos: null },
    ],
    notificacoes: [],
  }
})

describe('detalhe do pedido: tubos e cobrança', () => {
  it('traz os tubos por lab e para quem vai a cobrança', async () => {
    const j = await (await DETALHE(req('GET'), params(1))).json()
    expect(j.tubos.map((r: { lab_nome: string; tubo: string }) => [r.lab_nome, r.tubo])).toEqual([
      ['Hormonalle', 'soro'], ['Labocani', 'edta'], ['Labocani', 'soro'],
    ])
    expect(j.resumo_tubos).toBe('Hormonalle: 1 Soro · Labocani: 1 Roxo EDTA, 1 Soro')
    expect(j.cobranca).toMatchObject({
      disponivel: true, pode_cobrar: true, destinatario: { tipo: 'tutor', nome: 'Ana Souza', telefone: '21999991111' },
    })
  })

  it('correção do catálogo muda o tubo do pedido', async () => {
    db.tabelas.lab_exames[1].tubos = ['heparina']
    const j = await (await DETALHE(req('GET'), params(1))).json()
    expect(j.tubos.map((r: { tubo: string }) => r.tubo)).toContain('heparina')
  })
})

describe('etiquetas (PDF 10x15)', () => {
  it('gera uma etiqueta por tubo, com lab, tubo, pet e tutor', async () => {
    const res = await ETIQUETAS(req('GET'), params(1))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    const etiquetas = gerarPdf.mock.calls[0][0] as EtiquetaTubo[]
    expect(etiquetas.map(e => [e.lab, e.tubo, e.numero, e.total])).toEqual([
      ['Hormonalle', 'Tubo vermelho/amarelo (soro)', 1, 3],
      ['Labocani', 'Tubo roxo (EDTA)', 2, 3],
      ['Labocani', 'Tubo vermelho/amarelo (soro)', 3, 3],
    ])
    expect(etiquetas[0]).toMatchObject({ pedidoId: 1, pet: 'Rex', especie: 'Cão', tutor: 'Ana Souza' })
  })

  it('pedido cancelado não gera etiqueta; só admin', async () => {
    db.tabelas.pedido_lab[0].status = 'cancelado'
    expect((await ETIQUETAS(req('GET'), params(1))).status).toBe(409)
    sessao = { userId: 9, role: 'user' }
    expect((await ETIQUETAS(req('GET'), params(1))).status).toBe(403)
    expect(gerarPdf).not.toHaveBeenCalled()
  })
})

describe('cobrança pelo WhatsApp', () => {
  it('gera o link do MP, manda para o tutor e grava o envio', async () => {
    const res = await COBRAR(req('POST'), params(1))
    expect(res.status).toBe(200)
    const pref = criarPreferencia.mock.calls[0][0] as { body: { external_reference: string; items: { unit_price: number }[] } }
    expect(pref.body.external_reference).toBe('biopet-pedidolab-1')
    expect(pref.body.items.map(i => i.unit_price)).toEqual([30, 15, 15])
    const [tel, texto] = enviarWhats.mock.calls[0]
    expect(tel).toBe('21999991111')
    expect(texto).toContain('https://mp.example/pay/pref-1')
    expect(texto).toMatch(/Total: R\$\s60,00/)
    expect(texto).toContain('• Hemograma')
    const p = db.tabelas.pedido_lab[0]
    expect(p.mp_init_point).toBe('https://mp.example/pay/pref-1')
    expect(p.mp_preference_id).toBe('pref-1')
    expect(p.cobranca_telefone).toBe('21999991111')
    expect(p.cobranca_enviada_em).toBeTruthy()
  })

  it('reenviar usa o mesmo link (não cria outro no MP)', async () => {
    db.tabelas.pedido_lab[0].mp_init_point = 'https://mp.example/pay/antigo'
    await COBRAR(req('POST'), params(1))
    expect(criarPreferencia).not.toHaveBeenCalled()
    expect(enviarWhats.mock.calls[0][1]).toContain('https://mp.example/pay/antigo')
  })

  it('parceiro na hora com clínica: cobra a clínica', async () => {
    db.tabelas.pedido_lab[0] = pedido({
      origem: 'clinica', tipo_cobranca: 'parceiro', clinica_id: 4,
      clinicas: { nome: 'Clínica Boa Vida', telefone: '21 3333-4444' },
    })
    await COBRAR(req('POST'), params(1))
    expect(enviarWhats.mock.calls[0][0]).toBe('2133334444')
  })

  it('recusa pedido de fatura, pago, cancelado ou sem telefone', async () => {
    for (const over of [
      { forma_cobranca: 'fatura' }, { status_pagamento: 'pago' }, { status: 'cancelado' },
      { tutores: { nome: 'Ana', telefone: null } },
    ]) {
      db.tabelas.pedido_lab[0] = pedido(over)
      expect((await COBRAR(req('POST'), params(1))).status).toBe(409)
    }
    expect(enviarWhats).not.toHaveBeenCalled()
    expect(criarPreferencia).not.toHaveBeenCalled()
  })

  it('WhatsApp fora do ar: devolve a mensagem para mandar à mão e não marca enviado', async () => {
    enviarWhats.mockImplementation(async () => false)
    const res = await COBRAR(req('POST'), params(1))
    expect(res.status).toBe(502)
    const j = await res.json()
    expect(j.mensagem).toContain('https://mp.example/pay/pref-1')
    expect(db.tabelas.pedido_lab[0].cobranca_enviada_em).toBeNull()
  })

  it('só admin', async () => {
    sessao = { userId: 9, role: 'user' }
    expect((await COBRAR(req('POST'), params(1))).status).toBe(403)
  })
})

describe('baixa automática pelo webhook do MP', () => {
  const pagamento = { id: 555, transaction_amount: 60, payment_method_id: 'pix', payment_type_id: 'bank_transfer' }

  it('dá baixa no pedido pendente e confirma no WhatsApp', async () => {
    db.tabelas.pedido_lab[0].cobranca_telefone = '21999991111'
    expect(await baixarPedidoLabPeloMp(1, pagamento)).toBe('baixado')
    expect(db.tabelas.pedido_lab[0]).toMatchObject({
      status_pagamento: 'pago', forma_pagamento: 'pix', mp_payment_id: '555', recebido_por: null,
    })
    expect(enviarWhats.mock.calls[0][0]).toBe('21999991111')
    expect(db.tabelas.notificacoes[0]).toMatchObject({ motivo: 'pagamento_confirmado' })
  })

  it('aviso repetido do MP não baixa de novo', async () => {
    await baixarPedidoLabPeloMp(1, pagamento)
    expect(await baixarPedidoLabPeloMp(1, pagamento)).toBe('ja_processado')
    expect(db.tabelas.notificacoes).toHaveLength(1)
  })

  it('pedido cancelado ou já pago à mão: não baixa e avisa a equipe para estornar', async () => {
    db.tabelas.pedido_lab[0].status = 'cancelado'
    expect(await baixarPedidoLabPeloMp(1, pagamento)).toBe('sem_baixa')
    expect(db.tabelas.pedido_lab[0].status_pagamento).toBe('pendente')
    expect(db.tabelas.notificacoes[0]).toMatchObject({ motivo: 'pagamento_pedido_lab_sem_baixa' })
  })

  it('pagou menos que o pedido: baixa, mas avisa a divergência', async () => {
    expect(await baixarPedidoLabPeloMp(1, { ...pagamento, transaction_amount: 50 })).toBe('baixado')
    expect(db.tabelas.notificacoes[0]).toMatchObject({ motivo: 'pagamento_divergente' })
  })

  it('cartão de crédito vira forma cartao_credito', async () => {
    await baixarPedidoLabPeloMp(1, { id: 9, transaction_amount: 60, payment_method_id: 'visa', payment_type_id: 'credit_card' })
    expect(db.tabelas.pedido_lab[0].forma_pagamento).toBe('cartao_credito')
  })
})

describe('link para de valer quando não precisa mais', () => {
  beforeEach(() => {
    db.tabelas.pedido_lab[0].mp_preference_id = 'pref-9'
    db.tabelas.pedido_lab[0].mp_init_point = 'https://mp.example/pay/pref-9'
  })

  it('pago à mão: expira o link do MP', async () => {
    expect((await PAGAR(req('POST', { forma_pagamento: 'dinheiro' }), params(1))).status).toBe(200)
    expect(expirar).toHaveBeenCalledWith('pref-9')
    expect(db.tabelas.pedido_lab[0].mp_init_point).toBeNull()
  })

  it('cancelado: expira o link do MP', async () => {
    expect((await PATCH(req('PATCH', { status: 'cancelado' }), params(1))).status).toBe(200)
    expect(expirar).toHaveBeenCalledWith('pref-9')
  })

  it('pago pelo MP não se desfaz pelo sistema', async () => {
    Object.assign(db.tabelas.pedido_lab[0], { status_pagamento: 'pago', mp_payment_id: '555' })
    const res = await DESFAZER(req('DELETE'), params(1))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/Mercado Pago/)
    expect(db.tabelas.pedido_lab[0].status_pagamento).toBe('pago')
  })
})

describe('lista de pedidos: para qual lab vai', () => {
  beforeEach(() => {
    db.tabelas.pedido_lab = [
      pedido(),
      pedido({ id: 2, pedido_lab_item: [{ id: 9, laboratorio_id: 3, lab_laboratorios: LABOCANI }] }),
    ]
  })

  it('cada pedido traz os labs, sem repetir', async () => {
    const j = await (await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos'))).json()
    const p1 = j.pedidos.find((p: { id: number }) => p.id === 1)
    expect(p1.labs).toEqual([{ id: 2, nome: 'Hormonalle' }, { id: 3, nome: 'Labocani' }])
  })

  it('filtra por lab', async () => {
    const j = await (await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?laboratorio_id=2'))).json()
    expect(j.pedidos.map((p: { id: number }) => p.id)).toEqual([1])
    expect((await LISTAR(req('GET', undefined, 'http://localhost/api/labs/pedidos?laboratorio_id=x'))).status).toBe(400)
  })
})
