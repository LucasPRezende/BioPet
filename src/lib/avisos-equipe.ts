// Avisos da equipe: post-its que as administradoras deixam umas para as outras
// na tela da Agenda. Só admin vê e mexe (a rota barra o resto).
//
// Regras:
// - Texto obrigatório, até 500 caracteres.
// - Data opcional (YYYY-MM-DD). Com data, o aviso aparece desde já e some
//   sozinho depois desse dia. Não aceita data que já passou.
// - Sem data, fica até alguém tirar.
// - Ordem: os de hoje primeiro, depois os datados pela data mais próxima, por
//   último os sem data (mais recentes primeiro).

export const AVISO_MAX_CHARS = 500

export interface AvisoEquipe {
  id: number
  texto: string
  data_aviso: string | null
  criado_por: number
  criado_em: string
  removido_em?: string | null
  autor_nome?: string | null
}

export type ValidacaoAviso =
  | { ok: true; texto: string; data_aviso: string | null }
  | { ok: false; erro: string }

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/

function dataValida(s: string): boolean {
  if (!RE_DATA.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** Valida o corpo de um aviso novo. `hoje` é YYYY-MM-DD no fuso de Brasília. */
export function validarNovoAviso(body: unknown, hoje: string): ValidacaoAviso {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const texto = typeof b.texto === 'string' ? b.texto.trim() : ''
  if (!texto) return { ok: false, erro: 'Escreva o aviso.' }
  if (texto.length > AVISO_MAX_CHARS) return { ok: false, erro: `O aviso pode ter até ${AVISO_MAX_CHARS} caracteres.` }

  const bruto = typeof b.data_aviso === 'string' ? b.data_aviso.trim() : ''
  if (!bruto) return { ok: true, texto, data_aviso: null }
  if (!dataValida(bruto)) return { ok: false, erro: 'Data inválida.' }
  if (bruto < hoje) return { ok: false, erro: 'Essa data já passou.' }
  return { ok: true, texto, data_aviso: bruto }
}

/** Aviso continua na tela? Tirado nunca; datado só até o fim do próprio dia. */
export function avisoAtivo(a: Pick<AvisoEquipe, 'data_aviso' | 'removido_em'>, hoje: string): boolean {
  if (a.removido_em) return false
  if (!a.data_aviso) return true
  return a.data_aviso >= hoje
}

/** Filtra os ativos e ordena: hoje → datados (mais próximo antes) → sem data (mais novo antes). */
export function avisosParaMostrar<T extends AvisoEquipe>(avisos: T[], hoje: string): T[] {
  const grupo = (a: T) => (a.data_aviso === hoje ? 0 : a.data_aviso ? 1 : 2)
  return avisos
    .filter(a => avisoAtivo(a, hoje))
    .sort((a, b) => {
      const g = grupo(a) - grupo(b)
      if (g !== 0) return g
      if (a.data_aviso && b.data_aviso && a.data_aviso !== b.data_aviso) return a.data_aviso.localeCompare(b.data_aviso)
      return b.criado_em.localeCompare(a.criado_em)
    })
}
