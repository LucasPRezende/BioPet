// Supabase falso para testar regras que leem/gravam no banco sem banco.
//
// Cada tabela devolve as linhas configuradas em `fake.tabelas[nome]`, ignorando
// os filtros (o teste monta exatamente as linhas que a consulta encontraria).
// `.single()`/`.maybeSingle()` devolvem a primeira linha (depois de um insert,
// a linha inserida com `id: fake.proximoId`). Inserts e updates
// ficam gravados em `fake.inserts` / `fake.updates` para conferir depois.
//
// Uso:
//   vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
//   import { fake } from './fake-supabase'

type Linha = Record<string, unknown>

export const fake = {
  tabelas: {} as Record<string, Linha[]>,
  erros:   {} as Record<string, string>,
  inserts: [] as { tabela: string; linhas: Linha[] }[],
  updates: [] as { tabela: string; valores: Linha }[],
  proximoId: 100,
  reset() {
    this.proximoId = 100
    this.tabelas = {}
    this.erros = {}
    this.inserts = []
    this.updates = []
  },
  /** Linhas inseridas numa tabela, em ordem. */
  insertsEm(tabela: string): Linha[] {
    return this.inserts.filter(i => i.tabela === tabela).flatMap(i => i.linhas)
  },
  /** Valores de todos os updates feitos numa tabela, em ordem. */
  updatesDe(tabela: string): Linha[] {
    return this.updates.filter(u => u.tabela === tabela).map(u => u.valores)
  },
}

function builder(tabela: string) {
  const resultado = () => {
    const erro = fake.erros[tabela]
    return erro
      ? { data: null, error: { message: erro } }
      : { data: fake.tabelas[tabela] ?? [], error: null }
  }
  const primeira = () => {
    const r = resultado()
    return { data: r.data ? (r.data[0] ?? null) : null, error: r.error }
  }

  let inserida: Linha | null = null
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'neq', 'is', 'in', 'not', 'gt', 'gte', 'lt', 'lte', 'ilike', 'or', 'order', 'limit', 'range']) {
    b[m] = () => b
  }
  b.single      = async () => (inserida ? { data: inserida, error: null } : primeira())
  b.maybeSingle = async () => (inserida ? { data: inserida, error: null } : primeira())
  b.then        = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => Promise.resolve(resultado()).then(ok, falha)
  b.insert = (linhas: Linha | Linha[]) => {
    const lista = Array.isArray(linhas) ? linhas : [linhas]
    fake.inserts.push({ tabela, linhas: lista })
    inserida = { id: fake.proximoId, ...lista[0] }
    return b
  }
  b.update = (valores: Linha) => {
    fake.updates.push({ tabela, valores })
    return b
  }
  b.upsert = (linhas: Linha | Linha[]) => {
    const lista = Array.isArray(linhas) ? linhas : [linhas]
    fake.inserts.push({ tabela, linhas: lista })
    return b
  }
  b.delete = () => b
  return b
}

export const modulo = {
  supabase: {
    from: (tabela: string) => builder(tabela),
    rpc:  async () => ({ data: 0, error: null }),
  },
}
