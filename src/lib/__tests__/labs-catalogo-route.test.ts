import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { readFileSync } from 'fs'
import { join } from 'path'

// Catálogo dos Labs Parceiros sem frete: rotas (permissão, preço final pela
// margem/ajuste, validação) com banco falso, e o seed gerado das tabelas em PDF.

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
let sessao: { userId: number; role: string } | null = { userId: 5, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

import { fake } from './fake-supabase'
import { GET as GET_EXAMES, POST as POST_EXAME } from '@/app/api/labs/exames/route'
import { PATCH as PATCH_EXAME } from '@/app/api/labs/exames/[id]/route'
import { GET as GET_LABS } from '@/app/api/labs/laboratorios/route'
import { PATCH as PATCH_LAB } from '@/app/api/labs/laboratorios/[id]/route'
import { validarPatchLaboratorio, validarCamposExame, enriquecerExame, casaBusca } from '@/lib/labs-catalogo'

const URL_BASE = 'http://localhost/api/labs'
const req = (url: string, method = 'GET', body?: unknown) =>
  new NextRequest(url, {
    method,
    headers: { cookie: 'sys_session=x', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) })

const LABOCANI = {
  id: 1, nome: 'Labocani', ativo: true, pagamento_modo: 'mensal', pagamento_dia_vencimento: 10,
  pagamento_prazo_dias: 0, margem_cliente_pct: '50.00', margem_parceiro_pct: '30.00', contato: null, observacoes: null,
}
const exame = (over: Record<string, unknown>) => ({
  id: 1, laboratorio_id: 1, codigo: null, nome: 'Hemograma', categoria: 'HEMATOLOGIA', material: null,
  prazo_dias_uteis: null, custo: '20.00', preco_cliente: null, preco_parceiro: null,
  sob_consulta: false, ativo: true, atualizado_em: '2026-12-08T12:00:00Z', ...over,
})

beforeEach(() => {
  fake.reset()
  sessao = { userId: 5, role: 'admin' }
})

describe('permissão', () => {
  it('nega quem não é admin em todas as rotas do catálogo', async () => {
    sessao = { userId: 9, role: 'user' }
    expect((await GET_EXAMES(req(`${URL_BASE}/exames`))).status).toBe(403)
    expect((await GET_LABS(req(`${URL_BASE}/laboratorios`))).status).toBe(403)
    expect((await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', { laboratorio_id: 1, nome: 'X', custo: 10 }))).status).toBe(403)
    expect((await PATCH_EXAME(req(`${URL_BASE}/exames/1`, 'PATCH', { custo: 1 }), params(1))).status).toBe(403)
    expect((await PATCH_LAB(req(`${URL_BASE}/laboratorios/1`, 'PATCH', { margem_cliente_pct: 10 }), params(1))).status).toBe(403)
    expect(fake.updates).toHaveLength(0)
    expect(fake.inserts).toHaveLength(0)
  })

  it('sem cookie → 401', async () => {
    const r = await GET_EXAMES(new NextRequest(`${URL_BASE}/exames`))
    expect(r.status).toBe(401)
  })
})

describe('GET /api/labs/exames', () => {
  it('calcula o preço final pela margem do lab e respeita o ajuste manual', async () => {
    fake.tabelas.lab_laboratorios = [LABOCANI]
    fake.tabelas.lab_exames = [
      exame({ id: 1, custo: '20.00' }),
      exame({ id: 2, nome: 'Coombs direto', custo: '348.00', preco_cliente: '500.00' }),
      exame({ id: 3, nome: 'Fotodocumentação de Biópsia', custo: null, sob_consulta: true }),
    ]
    const r = await GET_EXAMES(req(`${URL_BASE}/exames`))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.laboratorios).toHaveLength(1)
    expect(j.laboratorios[0].margem_cliente_pct).toBe(50)

    const [hemo, coombs, foto] = j.exames
    // margem: 20 × 1,5 = 30 (cliente) e 20 × 1,3 = 26 (parceiro)
    expect(hemo).toMatchObject({
      custo: 20, preco_cliente_final: 30, preco_parceiro_final: 26,
      preco_cliente_ajustado: false, preco_parceiro_ajustado: false,
      lucro_cliente: 10, lucro_parceiro: 6,
    })
    // ajuste manual no cliente ganha da margem; parceiro segue a margem (348 × 1,3)
    expect(coombs).toMatchObject({
      preco_cliente_final: 500, preco_cliente_ajustado: true,
      preco_parceiro_final: 452.4, preco_parceiro_ajustado: false,
      lucro_cliente: 152,
    })
    // sob consulta: sem preço (fora do pedido)
    expect(foto).toMatchObject({
      sob_consulta: true, preco_cliente_final: null, preco_parceiro_final: null, lucro_cliente: null,
    })
  })

  it('busca sem acento por nome', async () => {
    fake.tabelas.lab_laboratorios = [LABOCANI]
    fake.tabelas.lab_exames = [exame({ id: 1, nome: 'Fósforo' }), exame({ id: 2, nome: 'Glicose' })]
    const j = await (await GET_EXAMES(req(`${URL_BASE}/exames?q=fosforo`))).json()
    expect(j.exames.map((e: { id: number }) => e.id)).toEqual([1])
  })

  it('sem incluir_inativos, exame de lab inativo não aparece (não entra em pedido novo)', async () => {
    // o banco filtra lab ativo; aqui a lista de labs volta vazia (lab inativo)
    fake.tabelas.lab_laboratorios = []
    fake.tabelas.lab_exames = [exame({ id: 1 })]
    const j = await (await GET_EXAMES(req(`${URL_BASE}/exames`))).json()
    expect(j.exames).toHaveLength(0)
  })

  it('laboratorio_id inválido → 400', async () => {
    const r = await GET_EXAMES(req(`${URL_BASE}/exames?laboratorio_id=abc`))
    expect(r.status).toBe(400)
  })
})

describe('PATCH /api/labs/laboratorios/[id]', () => {
  const casosInvalidos: [string, Record<string, unknown>][] = [
    ['margem cliente acima de 500', { margem_cliente_pct: 501 }],
    ['margem parceiro negativa', { margem_parceiro_pct: -1 }],
    ['margem texto', { margem_cliente_pct: 'abc' }],
    ['modo desconhecido', { pagamento_modo: 'semanal' }],
    ['dia 0', { pagamento_dia_vencimento: 0 }],
    ['dia 29', { pagamento_dia_vencimento: 29 }],
    ['dia quebrado', { pagamento_dia_vencimento: 10.5 }],
    ['prazo negativo', { pagamento_prazo_dias: -1 }],
    ['prazo nulo', { pagamento_prazo_dias: null }],
    ['ativo não booleano', { ativo: 'sim' }],
    ['contato não texto', { contato: 123 }],
    ['corpo vazio', {}],
  ]
  for (const [nome, body] of casosInvalidos) {
    it(`rejeita ${nome}`, async () => {
      const r = await PATCH_LAB(req(`${URL_BASE}/laboratorios/1`, 'PATCH', body), params(1))
      expect(r.status).toBe(400)
      expect(fake.updates).toHaveLength(0)
    })
  }

  it('id inválido → 400', async () => {
    const r = await PATCH_LAB(req(`${URL_BASE}/laboratorios/x`, 'PATCH', { ativo: true }), params('x'))
    expect(r.status).toBe(400)
  })

  it('grava valores válidos (margem com vírgula, dia nulo, prazo, textos limpos)', async () => {
    fake.tabelas.lab_laboratorios = [LABOCANI]
    const r = await PATCH_LAB(req(`${URL_BASE}/laboratorios/1`, 'PATCH', {
      margem_cliente_pct: '45,5', margem_parceiro_pct: 0, pagamento_modo: 'por_pedido',
      pagamento_dia_vencimento: null, pagamento_prazo_dias: 15, contato: '  ', observacoes: ' NF por e-mail ',
      ativo: true, campo_estranho: 'x',
    }), params(1))
    expect(r.status).toBe(200)
    expect(fake.updatesDe('lab_laboratorios')[0]).toEqual({
      margem_cliente_pct: 45.5, margem_parceiro_pct: 0, pagamento_modo: 'por_pedido',
      pagamento_dia_vencimento: null, pagamento_prazo_dias: 15, contato: null, observacoes: 'NF por e-mail',
      ativo: true,
    })
  })

  it('lab inexistente → 404', async () => {
    fake.tabelas.lab_laboratorios = []
    const r = await PATCH_LAB(req(`${URL_BASE}/laboratorios/9`, 'PATCH', { ativo: false }), params(9))
    expect(r.status).toBe(404)
  })
})

describe('PATCH /api/labs/exames/[id]', () => {
  it('preco_cliente null volta à margem (grava null e atualizado_em)', async () => {
    fake.tabelas.lab_exames = [exame({ id: 7, preco_cliente: '99.00' })]
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { preco_cliente: null }), params(7))
    expect(r.status).toBe(200)
    const upd = fake.updatesDe('lab_exames')[0]
    expect(upd.preco_cliente).toBeNull()
    expect(typeof upd.atualizado_em).toBe('string')

    // E na leitura o preço final volta a ser custo + margem
    fake.tabelas.lab_laboratorios = [LABOCANI]
    fake.tabelas.lab_exames = [exame({ id: 7, preco_cliente: null })]
    const j = await (await GET_EXAMES(req(`${URL_BASE}/exames`))).json()
    expect(j.exames[0]).toMatchObject({ preco_cliente_final: 30, preco_cliente_ajustado: false })
  })

  it('ajuste manual aceita texto em reais e arredonda', async () => {
    fake.tabelas.lab_exames = [exame({ id: 7 })]
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { preco_parceiro: '1.234,5' }), params(7))
    expect(r.status).toBe(200)
    expect(fake.updatesDe('lab_exames')[0].preco_parceiro).toBe(1234.5)
  })

  it('rejeita valor negativo e não grava', async () => {
    fake.tabelas.lab_exames = [exame({ id: 7 })]
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { custo: -5 }), params(7))
    expect(r.status).toBe(400)
    expect(fake.updates).toHaveLength(0)
  })

  it('tirar o custo de exame com preço → 400 (só sob consulta fica sem custo)', async () => {
    fake.tabelas.lab_exames = [exame({ id: 7 })]
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { custo: null }), params(7))
    expect(r.status).toBe(400)
    expect(fake.updates).toHaveLength(0)
  })

  it('não troca o exame de laboratório (campo ignorado)', async () => {
    fake.tabelas.lab_exames = [exame({ id: 7 })]
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { laboratorio_id: 2, ativo: false }), params(7))
    expect(r.status).toBe(200)
    const upd = fake.updatesDe('lab_exames')[0]
    expect(upd).not.toHaveProperty('laboratorio_id')
    expect(upd.ativo).toBe(false)
  })

  it('exame inexistente → 404', async () => {
    fake.tabelas.lab_exames = []
    const r = await PATCH_EXAME(req(`${URL_BASE}/exames/7`, 'PATCH', { ativo: false }), params(7))
    expect(r.status).toBe(404)
  })
})

describe('POST /api/labs/exames', () => {
  it('cria exame manual com custo', async () => {
    fake.tabelas.lab_laboratorios = [{ id: 1 }]
    fake.tabelas.lab_exames = []
    const r = await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', {
      laboratorio_id: 1, nome: '  Novo   exame ', categoria: 'DIVERSOS', custo: '12,30',
    }))
    expect(r.status).toBe(201)
    expect(fake.insertsEm('lab_exames')[0]).toMatchObject({
      laboratorio_id: 1, nome: 'Novo exame', categoria: 'DIVERSOS', custo: 12.3, sob_consulta: false, ativo: true,
    })
  })

  it('exige custo quando não é sob consulta', async () => {
    const r = await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', { laboratorio_id: 1, nome: 'X' }))
    expect(r.status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
  })

  it('sob consulta pode ficar sem custo', async () => {
    fake.tabelas.lab_laboratorios = [{ id: 1 }]
    fake.tabelas.lab_exames = []
    const r = await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', { laboratorio_id: 1, nome: 'X', sob_consulta: true }))
    expect(r.status).toBe(201)
  })

  it('duplicado (mesmo lab, categoria e nome) → 409', async () => {
    fake.tabelas.lab_laboratorios = [{ id: 1 }]
    fake.tabelas.lab_exames = [{ id: 3 }]
    const r = await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', { laboratorio_id: 1, nome: 'X', custo: 1 }))
    expect(r.status).toBe(409)
    expect(fake.inserts).toHaveLength(0)
  })

  it('laboratório inexistente → 404', async () => {
    fake.tabelas.lab_laboratorios = []
    const r = await POST_EXAME(req(`${URL_BASE}/exames`, 'POST', { laboratorio_id: 9, nome: 'X', custo: 1 }))
    expect(r.status).toBe(404)
  })
})

describe('regras puras do catálogo', () => {
  it('validarPatchLaboratorio aceita limites (0, 500, dia 1 e 28, prazo 0)', () => {
    expect('valores' in validarPatchLaboratorio({ margem_cliente_pct: 0, margem_parceiro_pct: 500 })).toBe(true)
    expect('valores' in validarPatchLaboratorio({ pagamento_dia_vencimento: 1 })).toBe(true)
    expect('valores' in validarPatchLaboratorio({ pagamento_dia_vencimento: 28 })).toBe(true)
    expect('valores' in validarPatchLaboratorio({ pagamento_prazo_dias: 0 })).toBe(true)
  })

  it('validarCamposExame exige nome e laboratório no novo', () => {
    expect('erro' in validarCamposExame({ laboratorio_id: 1 }, true)).toBe(true)
    expect('erro' in validarCamposExame({ nome: 'X' }, true)).toBe(true)
    expect('erro' in validarCamposExame({ prazo_dias_uteis: -1 }, false)).toBe(true)
  })

  it('enriquecerExame sem lab não inventa preço', () => {
    const e = enriquecerExame(exame({}) as never, undefined)
    expect(e.preco_cliente_final).toBeNull()
  })

  it('casaBusca exige todas as palavras, sem acento', () => {
    expect(casaBusca({ nome: 'Cortisol Basal e Pós ACTH' }, 'pos cortisol')).toBe(true)
    expect(casaBusca({ nome: 'Cortisol Basal' }, 'cortisol acth')).toBe(false)
  })
})

describe('seed_labs_v58.sql (gerado das tabelas em PDF)', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'seed_labs_v58.sql'), 'utf-8')
  const bloco = (lab: string) => {
    const ini = sql.indexOf(`-- ${lab}:`)
    const fim = sql.indexOf(`JOIN lab_laboratorios l ON l.nome = '${lab}'`)
    return sql.slice(ini, fim)
  }
  const linha = (lab: string, inicioNome: string) =>
    bloco(lab).split('\n').find(l => l.startsWith(`  ('${inicioNome}`)) ?? ''

  it('Labocani: Hemograma 20,00 em HEMATOLOGIA e Coombs direto 348,00', () => {
    expect(linha('Labocani', 'Hemograma (com proteinas')).toContain("'HEMATOLOGIA', NULL::text, NULL::int, 20.00, FALSE")
    expect(linha('Labocani', 'Coombs direto')).toContain('348.00, FALSE')
  })

  it('Labocani: limpa duplicação do PDF e pega o material da linha seguinte', () => {
    expect(linha('Labocani', 'ALT (TGP)')).toContain("('ALT (TGP)', 'BIOQUÍMICAS'")
    expect(linha('Labocani', 'Hemograma de Silvestres')).toContain("'sangue total e lamina'")
    expect(bloco('Labocani')).toContain("'PARASITOLOGIA'")
    expect(bloco('Labocani')).not.toContain('PARASITOLOGIAPARASITOLOGIA')
    expect(linha('Labocani', 'Fotodocumentação de Biópsia')).toContain('NULL::numeric, TRUE')
  })

  it('Hormonalle: ACTH 154,00 prazo 3, TLI felino 1.190,00 prazo 25, aldosterona+renina sob consulta', () => {
    expect(linha('Hormonalle', 'ACTH ENDÓGENO (CANINO/FELINO - CLIA)')).toContain(', 3, 154.00, FALSE')
    expect(linha('Hormonalle', 'TLI (FELINO)')).toContain(', 25, 1190.00, FALSE')
    expect(linha('Hormonalle', 'ALDOSTERONA + RENINA')).toContain('NULL::int, NULL::numeric, TRUE')
  })

  it('Hormonalle: exames de equinos em categoria própria', () => {
    expect(linha('Hormonalle', 'LINFOMA EQUINOS (TK1)')).toContain("'Equinos'")
  })

  it('é idempotente e só desativa o que saiu da tabela (nunca apaga)', () => {
    expect(sql).not.toMatch(/ON CONFLICT/i)
    expect(sql.match(/^WHERE NOT EXISTS \(/gm)).toHaveLength(2)
    expect(sql).not.toMatch(/DELETE\s+FROM/i)
    expect(sql.match(/UPDATE lab_exames SET ativo = FALSE/g)).toHaveLength(2)
  })
})
