/**
 * Leitura de corpo HTTP com teto de tamanho.
 *
 * `request.json()`/`request.text()` leem o corpo inteiro para a memória, e o
 * nginx aceita até 50 MB (por causa dos laudos). Nas rotas públicas isso deixava
 * qualquer pessoa, sem login, encher a memória do processo que atende todo mundo.
 * Aqui a leitura para assim que passa do teto.
 */

/** Login, cadastro, PIX e avisos do Mercado Pago cabem com folga em 32 KB. */
export const LIMITE_CORPO_PUBLICO = 32 * 1024

export class CorpoGrandeDemaisError extends Error {
  constructor(limite: number) {
    super(`Corpo acima do limite de ${limite} bytes.`)
    this.name = 'CorpoGrandeDemaisError'
  }
}

type ComCorpo = { headers: Headers; body: ReadableStream<Uint8Array> | null }

/** Lê o corpo (de uma requisição ou resposta) como texto, ou lança CorpoGrandeDemaisError. */
export async function lerTextoLimitado(origem: ComCorpo, limite = LIMITE_CORPO_PUBLICO): Promise<string> {
  // Atalho para quem declara o tamanho; quem omite ou mente cai na contagem abaixo.
  if (Number(origem.headers.get('content-length') ?? 0) > limite) {
    await origem.body?.cancel().catch(() => {})
    throw new CorpoGrandeDemaisError(limite)
  }
  if (!origem.body) return ''

  const leitor = origem.body.getReader()
  const partes: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await leitor.read()
    if (done) break
    total += value.byteLength
    if (total > limite) {
      await leitor.cancel().catch(() => {})
      throw new CorpoGrandeDemaisError(limite)
    }
    partes.push(value)
  }
  return Buffer.concat(partes).toString('utf8')
}

/** Substitui `request.json()` nas rotas públicas: lança se passar do teto ou não for JSON. */
export async function lerJsonLimitado(origem: ComCorpo, limite = LIMITE_CORPO_PUBLICO) {
  return JSON.parse(await lerTextoLimitado(origem, limite))
}
