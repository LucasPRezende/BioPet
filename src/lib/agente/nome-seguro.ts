/**
 * Nomes de clínica, veterinário, tutor e pet são digitados por terceiros (a
 * clínica e o vet editam o próprio nome no portal) e chegam à IA na conversa de
 * outros clientes. Aqui eles viram só um nome: uma linha, curtos, sem links nem
 * marcações que pareçam instrução do sistema.
 */
export const TAMANHO_MAX_NOME = 80

export function nomeParaIA(nome: unknown): string | null {
  if (nome === null || nome === undefined) return null
  const limpo = String(nome)
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/[[\]{}<>"`*#|\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(limpo).slice(0, TAMANHO_MAX_NOME).join('').trim()
}

/** Limpa, em qualquer profundidade, os campos de nome do resultado de uma tool. */
export function limparNomes<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map(limparNomes) as T
  if (!valor || typeof valor !== 'object') return valor
  return Object.fromEntries(
    Object.entries(valor).map(([k, v]) => [
      k,
      typeof v === 'string' && /^(nome|clinica|\w+_nome|nome_\w+)$/.test(k) ? nomeParaIA(v) : limparNomes(v),
    ]),
  ) as T
}

/**
 * Mensagem do sistema/atendente que vira contexto. Convite e redefinição de senha
 * nunca entram: o link e a senha temporária ficariam ao alcance da IA.
 */
export function textoParaContexto(texto: string): string {
  if (/[?&]token=|senha tempor[áa]ria/i.test(texto)) return '(mensagem com dados de acesso ao portal, conteúdo omitido)'
  return texto.replace(/\s+/g, ' ').replace(/"/g, "'").trim()
}
