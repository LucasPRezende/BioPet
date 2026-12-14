/**
 * Texto que vai ao orquestrador quando o cliente manda uma foto/PDF. O Gemini
 * classifica o arquivo ("TIPO: X") e daqui sai a mensagem certa para cada tipo.
 *
 * Caso 13/11/2026 (Quezia/Anakin): a tutora perguntou o valor de um ultrassom e
 * anexou o hemograma e a bioquímica que o gato já tinha feito em outro
 * laboratório. O arquivo era tratado como ENCAMINHAMENTO, a IA entendeu "pedido
 * de bioquímica", disse que bioquímica é por atendente e escalou — sem responder
 * o ultrassom. Resultado de exame já feito é contexto, não pedido.
 */

export type TipoMidia = 'ENCAMINHAMENTO' | 'COMPROVANTE' | 'RESULTADO' | 'OUTRO'

/**
 * Separa a linha "TIPO: X" (classificação do Gemini) do corpo da descrição.
 * Sem a linha, assume ENCAMINHAMENTO (comportamento anterior).
 */
export function classificarMidia(desc: string): { tipo: TipoMidia; corpo: string } {
  const m = desc.match(/^\s*TIPO:\s*(ENCAMINHAMENTO|COMPROVANTE|RESULTADO|OUTRO)\b/i)
  const tipo = (m?.[1]?.toUpperCase() as TipoMidia) ?? 'ENCAMINHAMENTO'
  const corpo = desc.replace(/^\s*TIPO:.*(?:\r?\n)?/i, '').trim()
  return { tipo, corpo }
}

/**
 * Encaminhamento (PDF/imagem): deixa explícito que é um PEDIDO DE AGENDAMENTO —
 * os termos clínicos são a indicação do exame, NÃO uma emergência do cliente
 * (senão o bot aciona atendente à toa).
 */
export function montarTextoEncaminhamento(tipo: 'PDF' | 'imagem', desc: string, legenda?: string): string {
  return (
    `[O cliente enviou um encaminhamento veterinário por ${tipo} para AGENDAR o(s) exame(s) descrito(s). ` +
    `Termos clínicos abaixo são a indicação do exame, NÃO um sintoma relatado pelo cliente — prossiga com o agendamento normalmente. ` +
    `Conteúdo extraído pelo sistema:]\n${desc}` +
    (legenda ? `\n\n[Arquivo/legenda do cliente: ${legenda}]` : '')
  )
}

/**
 * Comprovante de pagamento: o sistema da BioPet confirma pagamentos sozinho
 * (webhook de pagamentos), então a IA só agradece. Não repassamos a análise do
 * Gemini para não arriscar a IA comentar "autenticidade" (o Gemini às vezes acha
 * que a data está no futuro e chama de falso — falso positivo).
 */
export function montarTextoComprovante(legenda?: string): string {
  return (
    '[O cliente enviou um COMPROVANTE de pagamento (Pix/transferência/cartão). ' +
    'O sistema da BioPet confirma os pagamentos automaticamente, então NÃO é preciso validar o comprovante, ' +
    'conferir valores nem pedir encaminhamento. Apenas AGRADEÇA o envio de forma breve e cordial e confirme que está tudo certo. ' +
    'NÃO trate como pedido de agendamento e NÃO comente sobre autenticidade/validade do comprovante.]' +
    (legenda ? `\n\n[Legenda do cliente: ${legenda}]` : '')
  )
}

/**
 * Resultado/laudo de exame que o pet JÁ FEZ (hemograma, bioquímica, laudo de
 * outro laboratório): é contexto, não pedido. A IA não interpreta resultado.
 */
export function montarTextoResultado(tipo: 'PDF' | 'imagem', desc: string, legenda?: string): string {
  return (
    `[O cliente enviou ${tipo === 'PDF' ? 'um PDF' : 'uma imagem'} com um RESULTADO de exame já realizado ` +
    `(de outro laboratório ou de um exame anterior). NÃO é um pedido de agendamento nem de bioquímica: é só contexto que o cliente anexou. ` +
    `Continue o que ele estava pedindo (ex.: valor ou agendamento de um exame) e NÃO interprete o resultado. ` +
    `Conteúdo extraído pelo sistema:]\n${desc}` +
    (legenda ? `\n\n[Arquivo/legenda do cliente: ${legenda}]` : '')
  )
}

/** Escolhe o texto certo pelo tipo que o Gemini classificou. */
export function montarTextoMidia(formato: 'PDF' | 'imagem', desc: string, legenda?: string): string {
  const { tipo, corpo } = classificarMidia(desc)
  if (tipo === 'COMPROVANTE') return montarTextoComprovante(legenda)
  if (tipo === 'RESULTADO') return montarTextoResultado(formato, corpo, legenda)
  // ENCAMINHAMENTO e OUTRO: segue como antes (o Gemini às vezes erra o tipo e,
  // na dúvida, tratar como encaminhamento é o comportamento seguro).
  return montarTextoEncaminhamento(formato, corpo, legenda)
}
