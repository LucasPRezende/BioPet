import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * A rota validava a sessão da clínica e depois ignorava o clinicaId na consulta:
 * duas letras em ?q= devolviam 8 tutores com CPF, e varrendo o alfabeto dava
 * para paginar a carteira inteira de clientes da BioPet — inclusive a das
 * clínicas concorrentes na mesma plataforma.
 *
 * Estes testes usam duas clínicas e cobrem os dois ramos: o de NOME (escopado
 * na clínica) e o de TELEFONE (global de propósito, para a dedup entre
 * clínicas, mas só com o número completo e por igualdade). Nos dois o CPF não
 * sai (só `tem_cpf`), pet falecido não aparece e há rate limit por clínica.
 */

// ── Banco falso ───────────────────────────────────────────────────────────────
const TUTORES = [
  { id: 10, nome: 'Ana Paula Souza', telefone: '5531999990000', cpf: '11122233344' },
  { id: 11, nome: 'Alberto Andrade', telefone: '5531988880000', cpf: '55566677788' },
  { id: 20, nome: 'Bruno Anacleto',  telefone: '5531977770000', cpf: '99988877766' },
  { id: 30, nome: 'Carla Antunes',   telefone: '5531966660000', cpf: '12312312312' },
  { id: 40, nome: 'Dora Anselmo',    telefone: '5531955550000', cpf: '45645645645' },
  { id: 50, nome: 'Edu Santana',     telefone: '5531944440000', cpf: '78978978978' },
]

const PETS = [
  { id: 100, tutor_id: 10, nome: 'Mel',  especie: 'Cão',  raca: 'SRD' },
  { id: 104, tutor_id: 10, nome: 'Rex',  especie: 'Cão',  raca: 'SRD', falecido: true },
  { id: 101, tutor_id: 11, nome: 'Thor', especie: 'Cão',  raca: 'Pug' },
  { id: 102, tutor_id: 20, nome: 'Nina', especie: 'Gato', raca: 'SRD' },
  { id: 103, tutor_id: 30, nome: 'Bidu', especie: 'Cão',  raca: 'SRD' },
]

// Vet 7 é da clínica 1; vet 8 é da clínica 2; vet 9 é da própria BioPet.
const VETERINARIOS = [
  { id: 7, clinica_id: 1 },
  { id: 8, clinica_id: 2 },
  { id: 9, clinica_id: null },
]

// Clínica 1 atende Ana, Alberto e Dora; clínica 2 atende Bruno e Carla.
// Os três caminhos de vínculo aparecem aqui:
//   Ana/Alberto/Bruno — clinica_id direto
//   Carla  — v43: BioPet recebeu direto, vínculo só em comissao_clinica_id
//   Dora   — procurou a BioPet direto (clinica_id nulo), mas o vet do
//            encaminhamento é da clínica 1
//   Edu    — veio pela BioPet com vet da própria BioPet: de ninguém
const AGENDAMENTOS = [
  { id: 1, clinica_id: 1,    tutor_id: 10, comissao_clinica_id: null, veterinario_id: null },
  { id: 2, clinica_id: 1,    tutor_id: 11, comissao_clinica_id: null, veterinario_id: null },
  { id: 3, clinica_id: 2,    tutor_id: 20, comissao_clinica_id: null, veterinario_id: null },
  { id: 4, clinica_id: null, tutor_id: 30, comissao_clinica_id: 2,    veterinario_id: null },
  { id: 5, clinica_id: null, tutor_id: 40, comissao_clinica_id: null, veterinario_id: 7    },
  { id: 6, clinica_id: null, tutor_id: 50, comissao_clinica_id: null, veterinario_id: 9    },
  // Vet 7 (hoje da clínica 1) atendeu Bruno e Carla pela clínica 2: seguem só dela.
  { id: 7, clinica_id: 2,    tutor_id: 20, comissao_clinica_id: null, veterinario_id: 7    },
  { id: 8, clinica_id: null, tutor_id: 30, comissao_clinica_id: 2,    veterinario_id: 7    },
]

const TABELAS: Record<string, Record<string, unknown>[]> = {
  tutores:       TUTORES,
  pets:          PETS,
  agendamentos:  AGENDAMENTOS,
  veterinarios:  VETERINARIOS,
}

/** Tabelas consultadas na requisição atual — prova que o ramo curto nem vai ao banco. */
let tabelasConsultadas: string[] = []

type Filtro =
  | { tipo: 'eq';    col: string; val: unknown }
  | { tipo: 'in';    col: string; val: unknown[] }
  | { tipo: 'ilike'; col: string; val: string }
  | { tipo: 'or';    expr: string }

/** Divide "a, b(c, d), e" em ["a", "b(c, d)", "e"]. */
function dividirCampos(campos: string): string[] {
  const partes: string[] = []
  let atual = ''
  let nivel = 0
  for (const ch of campos) {
    if (ch === '(') nivel++
    if (ch === ')') nivel--
    if (ch === ',' && nivel === 0) {
      partes.push(atual.trim())
      atual = ''
    } else {
      atual += ch
    }
  }
  if (atual.trim()) partes.push(atual.trim())
  return partes
}

const tutorDe = (row: Record<string, unknown>) => TUTORES.find(t => t.id === row.tutor_id)

function valorDoCampo(row: Record<string, unknown>, col: string): unknown {
  if (col.startsWith('tutores.')) {
    const t = tutorDe(row)
    return t ? (t as Record<string, unknown>)[col.slice('tutores.'.length)] : undefined
  }
  return row[col]
}

function casaIlike(valor: unknown, padrao: string): boolean {
  return String(valor ?? '').toLowerCase().includes(padrao.replace(/%/g, '').toLowerCase())
}

function aplicarFiltro(row: Record<string, unknown>, f: Filtro): boolean {
  if (f.tipo === 'eq')    return valorDoCampo(row, f.col) === f.val
  if (f.tipo === 'in')    return f.val.includes(valorDoCampo(row, f.col))
  if (f.tipo === 'ilike') return casaIlike(valorDoCampo(row, f.col), f.val)
  // or: "clinica_id.eq.2,comissao_clinica_id.eq.2,veterinario_id.in.(7,8)"
  // Divide respeitando os parênteses do operador `in`.
  const casa = (parte: string): boolean => {
    const e = parte.match(/^and\((.*)\)$/)
    if (e) return dividirCampos(e[1]).every(casa)
    const [col, op, ...resto] = parte.split('.')
    const valor = resto.join('.')
    if (op === 'eq')    return String(row[col] ?? '') === valor
    if (op === 'is')    return valor === 'null' && row[col] == null
    if (op === 'ilike') return casaIlike(row[col], valor)
    if (op === 'in') {
      const lista = valor.replace(/^\(|\)$/g, '').split(',').map(s => s.trim())
      return row[col] != null && lista.includes(String(row[col]))
    }
    throw new Error(`operador não suportado no fake: ${op}`)
  }
  return dividirCampos(f.expr).some(casa)
}

function projetar(row: Record<string, unknown>, campos: string): Record<string, unknown> {
  const saida: Record<string, unknown> = {}
  for (const parte of dividirCampos(campos)) {
    const m = parte.match(/^([a-z_]+)(?:!inner)?\((.*)\)$/)
    if (!m) {
      saida[parte] = row[parte]
      continue
    }
    const [, rel, internos] = m
    if (rel === 'pets') {
      saida.pets = PETS.filter(p => p.tutor_id === row.id).map(p => projetar(p, internos))
    } else if (rel === 'tutores') {
      const t = tutorDe(row)
      saida.tutores = t ? projetar(t, internos) : null
    } else {
      throw new Error(`relação não suportada no fake: ${rel}`)
    }
  }
  return saida
}

function criarQuery(tabela: string) {
  tabelasConsultadas.push(tabela)
  const filtros: Filtro[] = []
  let campos = '*'

  const executar = () => {
    const linhas = (TABELAS[tabela] ?? []).filter(row => filtros.every(f => aplicarFiltro(row, f)))
    return { data: linhas.map(row => projetar(row, campos)) }
  }

  const q = {
    select(c: string) { campos = c; return q },
    eq(col: string, val: unknown)   { filtros.push({ tipo: 'eq', col, val }); return q },
    in(col: string, val: unknown[]) { filtros.push({ tipo: 'in', col, val }); return q },
    ilike(col: string, val: string) { filtros.push({ tipo: 'ilike', col, val }); return q },
    or(expr: string)                { filtros.push({ tipo: 'or', expr }); return q },
    order() { return q },
    limit() { return q },
    maybeSingle: async () => ({ data: executar().data[0] ?? null }),
    // supabase-js resolve o próprio builder no await
    then: (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
      Promise.resolve(executar()).then(ok, falha),
  }
  return q
}

vi.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => criarQuery(t) } }))

// ── Sessão ────────────────────────────────────────────────────────────────────
const COOKIE = 'clinica_session'
let clinicaLogada: number | null = 1

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) =>
      nome === COOKIE && clinicaLogada !== null ? { value: `sessao-${clinicaLogada}` } : undefined,
  }),
}))

// O factory roda junto com o import da rota, antes do corpo deste arquivo:
// nada de constante local aqui dentro (ver COOKIE acima).
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async (token: string) => {
    const id = parseInt(token.replace('sessao-', ''))
    return isNaN(id) ? null : { clinicaId: id, primeiraSenha: false }
  },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/clinica/buscar-tutor/route'
import { resetRateLimits } from '@/lib/rate-limit'

async function buscar(params: string) {
  tabelasConsultadas = []
  const res = await GET(new NextRequest(`http://localhost/api/clinica/buscar-tutor?${params}`))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => { clinicaLogada = 1; resetRateLimits() })

describe('GET /api/clinica/buscar-tutor', () => {
  it('exige sessão de clínica', async () => {
    clinicaLogada = null
    expect((await buscar('q=an')).status).toBe(401)
  })

  describe('ramo de nome (escopado na clínica)', () => {
    it('só devolve tutores que já têm agendamento com a clínica da sessão', async () => {
      clinicaLogada = 1
      const daClinica1 = (await buscar('q=an')).body as { id: number }[]
      // 10 e 11 por clinica_id; 40 pelo vet do encaminhamento.
      expect(daClinica1.map(t => t.id).sort()).toEqual([10, 11, 40])

      // "an" casa com todos os tutores, mas a clínica 2 só enxerga os dela.
      clinicaLogada = 2
      const daClinica2 = (await buscar('q=an')).body as { id: number }[]
      expect(daClinica2.map(t => t.id).sort()).toEqual([20, 30])
    })

    it('enxerga o tutor ligado só por comissao_clinica_id (v43)', async () => {
      // A BioPet recebeu direto do tutor: o agendamento da Carla não tem
      // clinica_id, só comissao_clinica_id. Ela é paciente da clínica 2.
      clinicaLogada = 2
      expect(((await buscar('q=carla')).body as { id: number }[]).map(t => t.id)).toEqual([30])

      // E continua invisível para a clínica 1.
      clinicaLogada = 1
      expect((await buscar('q=carla')).body).toEqual([])
    })

    it('enxerga o tutor que veio direto à BioPet quando o vet é da clínica', async () => {
      // Dora procurou a BioPet direto (clinica_id nulo), mas quem encaminhou
      // foi o vet 7, da clínica 1 — o paciente é dela.
      clinicaLogada = 1
      expect(((await buscar('q=dora')).body as { id: number }[]).map(t => t.id)).toEqual([40])

      clinicaLogada = 2
      expect((await buscar('q=dora')).body).toEqual([])
    })

    it('não entrega tutor que veio pela BioPet com vet sem clínica', async () => {
      // Edu é cliente direto da BioPet: nenhuma clínica o enxerga por nome.
      for (const clinica of [1, 2]) {
        clinicaLogada = clinica
        expect((await buscar('q=edu')).body).toEqual([])
      }
      // Mas o telefone completo continua achando — é a dedup entre clínicas.
      clinicaLogada = 1
      expect(((await buscar('q=31944440000')).body as { id: number }[]).map(t => t.id)).toEqual([50])
    })

    it('não vaza a carteira alheia numa varredura de duas letras', async () => {
      clinicaLogada = 2
      const dela = [20, 30]
      for (const termo of ['an', 'al', 'br', 'so', 'pa', 'ca']) {
        const achados = (await buscar(`q=${termo}`)).body as { id: number }[]
        expect(achados.every(t => dela.includes(t.id))).toBe(true)
      }
    })

    it('nunca devolve o campo cpf, só tem_cpf', async () => {
      const achados = (await buscar('q=ana')).body as Record<string, unknown>[]
      expect(achados.length).toBeGreaterThan(0)
      for (const t of achados) {
        expect(t).not.toHaveProperty('cpf')
        expect(t.tem_cpf).toBe(true)
      }
    })

    it('não oferece pet falecido', async () => {
      const [ana] = (await buscar('q=ana paula')).body as { pets: { id: number }[] }[]
      expect(ana.pets.map(p => p.id)).toEqual([100]) // Rex (104) é falecido
    })

    it('devolve lista vazia quando a clínica não tem tutor com esse nome', async () => {
      clinicaLogada = 2
      expect((await buscar('q=alberto')).body).toEqual([])
    })
  })

  describe('ramo de telefone (global, para dedup entre clínicas)', () => {
    it('acha o tutor de outra clínica pelo telefone completo e traz os pets', async () => {
      clinicaLogada = 2 // Ana é tutora da clínica 1
      const achados = (await buscar('q=31999990000')).body as {
        id: number
        tem_cpf: boolean
        pets: { id: number }[]
      }[]
      expect(achados).toHaveLength(1)
      expect(achados[0].id).toBe(10)
      // CPF de tutor de outra clínica não vaza: o formulário só trava o campo.
      expect(achados[0]).not.toHaveProperty('cpf')
      expect(achados[0].tem_cpf).toBe(true)
      expect(achados[0].pets.map(p => p.id)).toEqual([100]) // não duplica o pet, nem oferece o falecido
    })

    it('aceita o número já normalizado com DDI', async () => {
      const achados = (await buscar('q=5531999990000')).body as { id: number }[]
      expect(achados.map(t => t.id)).toEqual([10])
    })

    it('acha pelo CPF completo, inclusive tutor de outra clínica', async () => {
      clinicaLogada = 2 // Ana é tutora da clínica 1
      const achados = (await buscar('q=11122233344')).body as { id: number }[]
      expect(achados.map(t => t.id)).toEqual([10])
    })

    it('aceita o CPF formatado com pontos e traço', async () => {
      const achados = (await buscar('q=111.222.333-44')).body as { id: number }[]
      expect(achados.map(t => t.id)).toEqual([10])
    })

    it('não acha por CPF incompleto (nunca achou — não é busca por prefixo)', async () => {
      expect((await buscar('q=1112223334')).body).toEqual([]) // 10 dígitos
    })

    it('não retorna ninguém por prefixo de telefone (4 a 9 dígitos)', async () => {
      for (const parcial of ['3199', '319999', '99999000', '319999900']) {
        expect((await buscar(`q=${parcial}`)).body).toEqual([])
      }
    })

    it('telefone incompleto nem chega a consultar a tabela de tutores', async () => {
      await buscar('q=99999000') // 8 dígitos
      expect(tabelasConsultadas).toEqual([])
    })
  })

  describe('busca direta ?telefone= (compatibilidade)', () => {
    it('acha pelo número completo e devolve os pets', async () => {
      const body = (await buscar('telefone=31999990000')).body as {
        tutor: Record<string, unknown> | null
        pets: { id: number }[]
      }
      expect(body.tutor?.id).toBe(10)
      expect(body.tutor).not.toHaveProperty('cpf')
      expect(body.tutor?.tem_cpf).toBe(true)
      expect(body.pets.map(p => p.id)).toEqual([100])
    })

    it('ignora número incompleto', async () => {
      expect((await buscar('telefone=319999')).body).toEqual({ tutor: null, pets: [] })
      expect(tabelasConsultadas).toEqual([])
    })
  })

  describe('rate limit', () => {
    it('corta a 41ª busca da mesma clínica no minuto, sem afetar outra clínica', async () => {
      for (let i = 0; i < 40; i++) expect((await buscar('q=an')).status).toBe(200)
      expect((await buscar('q=an')).status).toBe(429)

      clinicaLogada = 2
      expect((await buscar('q=an')).status).toBe(200)
    })
  })
})
