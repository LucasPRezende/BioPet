/**
 * Só o texto da ÚLTIMA rodada do modelo chega ao cliente. Quando a IA escreve o
 * valor e, em seguida, chama transferir_humano, o valor se perde e o cliente
 * recebe apenas "um atendente responde em breve" (visto nos testes de PCR,
 * 12/2026). O lembrete vai no resultado da própria tool, que o modelo lê logo
 * antes de redigir a resposta final.
 */
export const LEMBRETE_TRANSFERENCIA =
  'ATENÇÃO: o que você escreveu antes desta chamada NÃO foi enviado ao cliente. A sua próxima mensagem é a única ' +
  'que ele recebe: responda primeiro o que ele perguntou e você já sabe (ex.: o nome e o valor do exame) e só ' +
  'depois diga que um atendente continua.'

/** Anexa o lembrete a uma transferência que deu certo; erro passa como veio. */
export function comLembreteDeResposta(resultado: unknown): unknown {
  if (!resultado || typeof resultado !== 'object') return resultado
  const r = resultado as Record<string, unknown>
  if (r.erro || r.error || r.sucesso === false) return resultado
  return { ...r, lembrete: LEMBRETE_TRANSFERENCIA }
}

/**
 * Rede determinística, para quando o lembrete não bastar: se o texto escrito
 * junto com a transferência tinha um valor e a mensagem final saiu sem nenhum,
 * o trecho volta para a frente da resposta. Só age quando um preço se perderia.
 */
export function recuperarValorPerdido(textoAntesDaTransferencia: string, textoFinal: string): string {
  const temValor = (t: string) => /R\$\s?\d/.test(t)
  const antes = textoAntesDaTransferencia.trim()
  if (!antes || !temValor(antes) || temValor(textoFinal)) return textoFinal
  return `${antes}\n\n${textoFinal.trim()}`
}
