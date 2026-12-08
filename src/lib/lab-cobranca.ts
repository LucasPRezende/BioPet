/**
 * lab-cobranca.ts — cobrança pelo WhatsApp de pedido de Labs Parceiros que é
 * pago na hora (tutor, ou vet/clínica sem fatura). Regras puras.
 *
 * O sistema gera um link do Mercado Pago (PIX ou cartão) e manda pelo WhatsApp
 * da BioPet. Quando o pagamento é aprovado, o webhook do MP dá baixa sozinho
 * (external_reference = biopet-pedidolab-<id>).
 */

import { round2 } from '@/lib/lab-financeiro'

export const PREFIXO_REF_PEDIDO_LAB = 'biopet-pedidolab-'

export function referenciaPedidoLab(pedidoId: number): string {
  return `${PREFIXO_REF_PEDIDO_LAB}${pedidoId}`
}

/** Id do pedido a partir do external_reference do MP; null se não for de pedido de lab. */
export function pedidoIdDaReferencia(ref: string | null | undefined): number | null {
  if (!ref || !ref.startsWith(PREFIXO_REF_PEDIDO_LAB)) return null
  const id = Number(ref.slice(PREFIXO_REF_PEDIDO_LAB.length))
  return Number.isInteger(id) && id > 0 ? id : null
}

export interface PedidoParaCobrar {
  status:           string
  forma_cobranca:   string
  status_pagamento: string
  valor_total:      number | string
}

/** Só pedido na hora, pendente, não cancelado e com valor. */
export function podeCobrar(p: PedidoParaCobrar): { ok: true } | { ok: false; motivo: string } {
  if (p.status === 'cancelado') return { ok: false, motivo: 'Pedido cancelado.' }
  if (p.forma_cobranca !== 'na_hora') return { ok: false, motivo: 'Pedido de fatura: a cobrança vai pela fatura.' }
  if (p.status_pagamento !== 'pendente') return { ok: false, motivo: 'Pedido não está pendente de pagamento.' }
  if (!(Number(p.valor_total) > 0)) return { ok: false, motivo: 'Pedido sem valor a cobrar.' }
  return { ok: true }
}

export type TipoDestinatario = 'tutor' | 'clinica' | 'vet'

export interface Destinatario {
  tipo:     TipoDestinatario
  nome:     string
  telefone: string
}

/**
 * Para quem vai a cobrança: preço de cliente → o tutor; preço de parceiro →
 * a clínica, se houver, senão o vet. Sem telefone → erro para a tela.
 */
export function destinatarioCobranca(
  p: { tipo_cobranca: string; clinica_id: number | null; vet_id: number | null },
  quem: {
    tutor?:   { nome: string | null; telefone: string | null } | null
    clinica?: { nome: string | null; telefone: string | null } | null
    vet?:     { nome: string | null; whatsapp: string | null } | null
  },
): { ok: true; destinatario: Destinatario } | { ok: false; motivo: string } {
  const limpo = (t: string | null | undefined) => (t ?? '').replace(/\D/g, '')
  if (p.tipo_cobranca !== 'parceiro') {
    const tel = limpo(quem.tutor?.telefone)
    if (tel.length < 10) return { ok: false, motivo: 'Tutor sem telefone cadastrado.' }
    return { ok: true, destinatario: { tipo: 'tutor', nome: quem.tutor?.nome ?? 'Tutor', telefone: tel } }
  }
  if (p.clinica_id !== null && p.clinica_id !== undefined) {
    const tel = limpo(quem.clinica?.telefone)
    if (tel.length < 10) return { ok: false, motivo: 'Clínica sem telefone cadastrado.' }
    return { ok: true, destinatario: { tipo: 'clinica', nome: quem.clinica?.nome ?? 'Clínica', telefone: tel } }
  }
  if (p.vet_id !== null && p.vet_id !== undefined) {
    const tel = limpo(quem.vet?.whatsapp)
    if (tel.length < 10) return { ok: false, motivo: 'Veterinário sem WhatsApp cadastrado.' }
    return { ok: true, destinatario: { tipo: 'vet', nome: quem.vet?.nome ?? 'Veterinário', telefone: tel } }
  }
  return { ok: false, motivo: 'Pedido de parceiro sem clínica nem veterinário.' }
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Primeiro nome, para a saudação. */
function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? nome
}

export function mensagemCobranca(d: {
  destinatario: Destinatario
  pedidoId:     number
  pet:          string | null
  exames:       string[]
  valor:        number
  link:         string
}): string {
  const linhas = [
    `Olá, ${primeiroNome(d.destinatario.nome)}! Aqui é da BioPet. 🐾`,
    '',
    `Segue o pagamento dos exames${d.pet ? ` do(a) ${d.pet}` : ''} (pedido #${d.pedidoId}):`,
    ...d.exames.map(e => `• ${e}`),
    '',
    `*Total: ${brl(round2(d.valor))}*`,
    '',
    'Para pagar por PIX ou cartão, é só acessar o link:',
    d.link,
    '',
    'Assim que o pagamento for aprovado, a baixa é automática. Qualquer dúvida, é só responder aqui.',
  ]
  return linhas.join('\n')
}

/** Forma de pagamento do pedido a partir do que o MP informa. */
export function formaPagamentoMp(pagamento: { payment_method_id?: string | null; payment_type_id?: string | null }): string {
  const metodo = (pagamento.payment_method_id ?? '').toLowerCase()
  const tipo   = (pagamento.payment_type_id ?? '').toLowerCase()
  if (metodo === 'pix' || tipo === 'bank_transfer') return 'pix'
  if (tipo === 'debit_card') return 'cartao_debito'
  if (tipo === 'credit_card') return 'cartao_credito'
  if (tipo === 'ticket') return 'boleto'
  return 'pix'
}

/** Pagou menos que o pedido (tolerância de 1 centavo). */
export function valorDivergente(pago: number, esperado: number): boolean {
  return esperado > 0 && pago + 0.01 < esperado
}
