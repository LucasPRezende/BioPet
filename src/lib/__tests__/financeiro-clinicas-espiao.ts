// Espião sobre o banco falso (fake-supabase.ts): além do que o fake já guarda,
// registra cada consulta com os filtros usados (.eq, .in, .is…), para conferir
// por exemplo QUAIS ids um update atingiu ou que um update é condicional.
//
// Uso:
//   vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)
//   import { consultas } from './financeiro-clinicas-espiao'
//   import { fake } from './fake-supabase'

import { modulo } from './fake-supabase'

export interface Consulta {
  tabela:   string
  chamadas: [string, ...unknown[]][]
}

export const consultas: Consulta[] = []

/** Erro devolvido por insert(...).single() numa tabela (o fake não simula
 *  erro de insert; ex.: { code: '23505', message: 'duplicate key ...' }). */
export const errosInsert: Record<string, { code?: string; message: string }> = {}

export function limparConsultas() {
  consultas.length = 0
  for (const k of Object.keys(errosInsert)) delete errosInsert[k]
}

/** Consultas numa tabela que chamaram um método (ex.: 'update'). */
export function consultasCom(tabela: string, metodo: string): Consulta[] {
  return consultas.filter(c => c.tabela === tabela && c.chamadas.some(ch => ch[0] === metodo))
}

/** Argumentos da primeira chamada de um método numa consulta. */
export function argsDe(c: Consulta, metodo: string): unknown[] | undefined {
  return c.chamadas.find(ch => ch[0] === metodo)?.slice(1)
}

export const moduloEspiao = {
  supabase: {
    from(tabela: string) {
      const original = modulo.supabase.from(tabela) as Record<string, unknown>
      const registro: Consulta = { tabela, chamadas: [] }
      consultas.push(registro)
      const proxy: Record<string, unknown> = new Proxy(original, {
        get(alvo, chave) {
          const v = alvo[chave as string]
          if (typeof v !== 'function' || chave === 'then') return v
          return (...args: unknown[]) => {
            registro.chamadas.push([String(chave), ...args])
            const erroInsert = errosInsert[tabela]
            if (erroInsert && (chave === 'single' || chave === 'maybeSingle') && registro.chamadas.some(c => c[0] === 'insert')) {
              return Promise.resolve({ data: null, error: erroInsert })
            }
            const r = (v as (...a: unknown[]) => unknown)(...args)
            return r === alvo ? proxy : r
          }
        },
      })
      return proxy
    },
    rpc: modulo.supabase.rpc,
  },
}
