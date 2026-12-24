// Numeração dos pagamentos de um mês no PDF de fechamento (puro): cada PIX vira
// "PIX nº 1, 2, 3..." e cada recibo de dinheiro "Recibo nº 1, 2...", por data.
// Um PIX dividido (16.16) é um pagamento só, com as partes e os descontos.
//
// O número vale para aquele PDF: se um pagamento anterior for lançado ou
// cancelado depois, um PDF novo do mesmo mês pode numerar diferente.

import { anexosAtivos, type AnexoExtra } from './anexos'
import { SENTIDO_CONTA, centavos, contaNoSaldo, reais, type Conta, type Lancamento } from './regras'

export interface PagamentoNumerado {
  /** Âncora dentro do PDF: 'pix-1', 'recibo-1'. */
  ancora:         string
  rotulo:         string
  forma:          'pix' | 'dinheiro'
  data:           string
  /** Valor que saiu do banco (ou do caixa). */
  total:          number
  quemPaga:       'clinica' | 'biopet'
  partes:         { conta: Conta; valor: number }[]
  descontos:      { conta: Conta; valor: number; motivo: string }[]
  dividido:       boolean
  arquivo:        string | null
  /** Só os anexos extras que podem ir para a clínica. */
  anexos:         AnexoExtra[]
  /** Lançamentos que formam este pagamento (partes e descontos). */
  lancamentoIds:  number[]
}

/** Pagamentos confirmados do período, numerados do mais antigo para o mais novo. */
export function numerarPagamentos(
  lancamentos: Lancamento[],
  periodo: { inicio: string; fim: string },
): PagamentoNumerado[] {
  const grupos = new Map<string, Lancamento[]>()
  const validos = lancamentos
    .filter(l => contaNoSaldo(l) && l.data >= periodo.inicio && l.data <= periodo.fim
      && (l.tipo === 'pagamento' || l.tipo === 'desconto'))
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.id - b.id))
  for (const l of validos) {
    const chave = l.grupo_id ? `g:${l.grupo_id}` : `l:${l.id}`
    grupos.set(chave, [...(grupos.get(chave) ?? []), l])
  }

  const contador = { pix: 0, dinheiro: 0 }
  const out: PagamentoNumerado[] = []
  for (const linhas of grupos.values()) {
    const pagamentos = linhas.filter(l => l.tipo === 'pagamento')
    if (!pagamentos.length) continue
    const forma = pagamentos[0].forma === 'dinheiro' ? 'dinheiro' : 'pix'
    const n = ++contador[forma]
    out.push({
      ancora:   `${forma === 'pix' ? 'pix' : 'recibo'}-${n}`,
      rotulo:   `${forma === 'pix' ? 'PIX' : 'Recibo'} nº ${n}`,
      forma,
      data:     pagamentos[0].data,
      total:    reais(pagamentos.reduce((s, l) => s + centavos(l.valor), 0)),
      quemPaga: SENTIDO_CONTA[pagamentos[0].conta] === 'clinica_para_biopet' ? 'clinica' : 'biopet',
      partes:   pagamentos.map(l => ({ conta: l.conta, valor: Number(l.valor) })),
      descontos: linhas.filter(l => l.tipo === 'desconto')
        .map(l => ({ conta: l.conta, valor: Number(l.valor), motivo: l.observacao?.trim() ?? '' })),
      dividido: !!pagamentos[0].grupo_id,
      arquivo:  pagamentos[0].comprovante_arquivo,
      anexos:   anexosAtivos(pagamentos[0].anexos).filter(a => a.para_clinica),
      lancamentoIds: linhas.map(l => l.id),
    })
  }
  return out
}
