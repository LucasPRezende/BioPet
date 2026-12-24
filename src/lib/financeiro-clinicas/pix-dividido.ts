// PIX dividido (puro): um PIX que paga mais de uma conta da clínica e/ou tem
// descontos combinados. Vira um grupo de lançamentos, gravado de uma vez:
//   - um 'pagamento' por conta, com a parte do PIX que foi para ela
//     (o que a conta quitou menos os descontos daquela conta);
//   - um 'desconto' por abatimento, com o motivo.
// Soma dos pagamentos do grupo = valor do PIX. Tudo em centavos.

import {
  CONTAS, NOME_CONTA, SENTIDO_CONTA, VALOR_MAXIMO_LANCAMENTO, centavos, dataValida, reais, type Conta,
} from './regras'

/** Quanto está sendo acertado de uma conta (antes dos descontos). */
export interface PartePix {
  conta: Conta
  valor: number
}

export interface DescontoPix {
  conta:  Conta
  valor:  number
  motivo: string
}

export interface PixDivididoInput {
  partes:     PartePix[]
  descontos:  DescontoPix[]
  /** Valor do PIX, como está no comprovante. */
  valorPix:   number
  data:       unknown
  temArquivo: boolean
}

export interface LinhaPixDividido {
  conta:  Conta
  tipo:   'pagamento' | 'desconto'
  valor:  number
  /** Só no desconto. */
  motivo: string | null
}

export const MAX_DESCONTOS = 20

/** Contas que podem dividir um PIX com esta: as que são pagas no mesmo sentido. */
export function contasDoMesmoSentido(conta: Conta): Conta[] {
  return CONTAS.filter(c => SENTIDO_CONTA[c] === SENTIDO_CONTA[conta])
}

const soma = (l: { valor: number }[]) => l.reduce((s, x) => s + centavos(x.valor), 0)

/** Contas − descontos = PIX esperado; diferenca = PIX informado − esperado. */
export function conferirPixDividido(p: Pick<PixDivididoInput, 'partes' | 'descontos' | 'valorPix'>): {
  contas: number; descontos: number; esperado: number; diferenca: number
} {
  const contas = soma(p.partes)
  const descontos = soma(p.descontos)
  return {
    contas: reais(contas), descontos: reais(descontos), esperado: reais(contas - descontos),
    diferenca: reais(centavos(p.valorPix) - (contas - descontos)),
  }
}

function brl(v: number): string {
  const [int, dec] = Math.abs(v).toFixed(2).split('.')
  return `${v < 0 ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`
}

const valorOk = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && centavos(v) > 0

/** Mensagem de erro para a usuária, ou null se o PIX dividido está certo. */
export function validarPixDividido(p: PixDivididoInput, hoje: string): string | null {
  if (!p.partes.length) return 'Informe quanto foi para cada conta.'
  const vistas = new Set<Conta>()
  for (const parte of p.partes) {
    if (!CONTAS.includes(parte.conta)) return 'Conta inválida.'
    if (vistas.has(parte.conta)) return `A conta "${NOME_CONTA[parte.conta]}" aparece duas vezes.`
    vistas.add(parte.conta)
    if (!valorOk(parte.valor)) return `Informe um valor maior que zero em "${NOME_CONTA[parte.conta]}".`
    if (parte.valor > VALOR_MAXIMO_LANCAMENTO) return 'Valor acima do limite de R$ 100.000,00.'
  }
  const sentidos = new Set(p.partes.map(x => SENTIDO_CONTA[x.conta]))
  if (sentidos.size > 1) return 'Um PIX não pode juntar contas que a clínica paga com contas que a BioPet paga.'

  if (p.descontos.length > MAX_DESCONTOS) return `São no máximo ${MAX_DESCONTOS} descontos por PIX.`
  for (const d of p.descontos) {
    if (!vistas.has(d.conta)) return 'O desconto precisa ser de uma das contas deste PIX.'
    if (!valorOk(d.valor)) return 'Informe um valor maior que zero em cada desconto.'
    if (typeof d.motivo !== 'string' || !d.motivo.trim()) return 'Informe o motivo de cada desconto.'
  }
  if (p.partes.length < 2 && p.descontos.length === 0) {
    return 'Para dividir o PIX, informe mais de uma conta ou um desconto.'
  }
  for (const parte of p.partes) {
    if (soma(p.descontos.filter(d => d.conta === parte.conta)) > centavos(parte.valor)) {
      return `Os descontos de "${NOME_CONTA[parte.conta]}" passam do valor dessa conta.`
    }
  }

  if (!valorOk(p.valorPix)) return 'Informe o valor do PIX.'
  if (p.valorPix > VALOR_MAXIMO_LANCAMENTO) return 'Valor acima do limite de R$ 100.000,00.'
  const c = conferirPixDividido(p)
  if (centavos(c.diferenca) !== 0) {
    return `A conta não fecha: contas ${brl(c.contas)} − descontos ${brl(c.descontos)} = ${brl(c.esperado)}, mas o PIX é de ${brl(p.valorPix)}.`
  }

  if (!dataValida(p.data)) return 'Data inválida.'
  if (p.data > hoje) return 'A data não pode ser no futuro.'
  if (!p.temArquivo) return 'Anexe o comprovante do PIX.'
  return null
}

/**
 * Lançamentos do grupo, pagamentos primeiro. Conta toda coberta por desconto
 * não ganha linha de pagamento (nada do PIX foi para ela).
 */
export function linhasDoPixDividido(p: Pick<PixDivididoInput, 'partes' | 'descontos'>): LinhaPixDividido[] {
  const pagamentos = p.partes
    .map(parte => ({
      conta: parte.conta, tipo: 'pagamento' as const, motivo: null,
      valor: reais(centavos(parte.valor) - soma(p.descontos.filter(d => d.conta === parte.conta))),
    }))
    .filter(l => l.valor > 0)
  const descontos = p.descontos.map(d => ({
    conta: d.conta, tipo: 'desconto' as const, valor: reais(centavos(d.valor)), motivo: d.motivo.trim(),
  }))
  return [...pagamentos, ...descontos]
}
