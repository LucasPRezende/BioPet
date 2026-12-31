/**
 * Validação dos parâmetros das rotas de horários livres (painel, portal da
 * clínica e agente).
 *
 * As três rotas geram os horários num laço que avança `intervalo` minutos por
 * vez. Com intervalo 0 ou negativo o laço nunca terminava e travava o processo
 * inteiro (todos os usuários); com `fim` enorme acontecia quase o mesmo.
 */

export const INTERVALO_MIN = 5
export const INTERVALO_MAX = 240
export const DURACAO_MAX   = 24 * 60

export interface GradeHorarios {
  data:      string  // YYYY-MM-DD
  inicio:    string  // HH:MM
  fim:       string  // HH:MM
  duracao:   number  // minutos
  intervalo: number  // minutos
}

export type ResultadoGrade = { ok: true; grade: GradeHorarios } | { ok: false; erro: string }

function dataValida(data: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false
  const [ano, mes, dia] = data.split('-').map(Number)
  const d = new Date(Date.UTC(ano, mes - 1, dia))
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * "YYYY-MM-DDTHH:MM" (segundos opcionais), sem fuso. Outro formato (com fuso, por
 * exemplo) era lido de um jeito na checagem de conflito e gravado de outro.
 */
export function dataHoraValida(valor: unknown): valor is string {
  if (typeof valor !== 'string') return false
  const m = valor.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::[0-5]\d)?$/)
  return !!m && dataValida(m[1]) && HORA.test(m[2])
}

/** Inteiro sem sinal dentro da faixa, ou null. */
function inteiro(texto: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(texto)) return null
  const n = Number(texto)
  return n >= min && n <= max ? n : null
}

export function lerGradeHorarios(params: URLSearchParams, fimPadrao: string): ResultadoGrade {
  const data = params.get('data')
  if (!data) return { ok: false, erro: 'Parâmetro "data" é obrigatório (formato: YYYY-MM-DD).' }
  if (!dataValida(data)) return { ok: false, erro: 'Data inválida (formato: YYYY-MM-DD).' }

  const inicio = params.get('inicio') ?? '08:00'
  const fim    = params.get('fim')    ?? fimPadrao
  if (!HORA.test(inicio) || !HORA.test(fim)) {
    return { ok: false, erro: 'Horário de início ou fim inválido (formato: HH:MM).' }
  }

  const duracao = inteiro(params.get('duracao') ?? '30', 0, DURACAO_MAX)
  if (duracao === null) return { ok: false, erro: `Duração inválida (0 a ${DURACAO_MAX} minutos).` }

  const intervalo = inteiro(params.get('intervalo') ?? '30', INTERVALO_MIN, INTERVALO_MAX)
  if (intervalo === null) {
    return { ok: false, erro: `Intervalo inválido (${INTERVALO_MIN} a ${INTERVALO_MAX} minutos).` }
  }

  return { ok: true, grade: { data, inicio, fim, duracao, intervalo } }
}
