// Anexos extras de um pagamento (puro; regra 16.18, migration v63): prints e
// documentos além do comprovante, ex.: a mensagem em que a conta foi combinada.
// Nascem internos: só vão para a clínica se quem anexou marcar para_clinica.

export interface AnexoExtra {
  /** Nome do arquivo no disco (também identifica o anexo). */
  arquivo:       string
  mime:          string
  descricao:     string
  /** Vai junto no fechamento com comprovantes que a clínica recebe. */
  para_clinica:  boolean
  criado_em:     string
  criado_por:    number | null
  removido_em?:  string
  removido_por?: number | null
}

export const MAX_ANEXOS_EXTRAS = 10

/** Anexos não removidos (a coluna pode vir vazia ou nula). */
export function anexosAtivos(anexos: AnexoExtra[] | null | undefined): AnexoExtra[] {
  return Array.isArray(anexos) ? anexos.filter(a => !a.removido_em) : []
}

/** Motivo para não aceitar mais um anexo, ou null se pode. */
export function validarNovoAnexo(
  l: { cancelado_em: string | null; anexos?: AnexoExtra[] | null }, descricao: string | null,
): string | null {
  if (l.cancelado_em) return 'Esse pagamento foi cancelado.'
  if (!descricao) return 'Diga o que é o anexo.'
  if (anexosAtivos(l.anexos).length >= MAX_ANEXOS_EXTRAS) return `Limite de ${MAX_ANEXOS_EXTRAS} anexos extras por pagamento.`
  return null
}
