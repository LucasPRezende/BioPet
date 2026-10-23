/**
 * Gratuidade é exclusiva de admin (regra 4.8 de docs/REGRAS_DE_NEGOCIO.md).
 *
 * A tela só mostra a opção para admin, mas a regra tem que valer no backend:
 * usuário comum, clínica e agente de IA não podem mandar forma_pagamento
 * 'gratuito'. A revisão gratuita automática (valor 0 pela revisao_config) não
 * passa por aqui — quem decide ali é a configuração, não quem chama.
 */

export function ehGratuito(formaPagamento: unknown): boolean {
  return typeof formaPagamento === 'string' && formaPagamento.trim().toLowerCase() === 'gratuito'
}

export const ERRO_GRATUIDADE = 'Exame gratuito só pode ser registrado por um administrador.'

/** True quando o pedido de gratuidade deve ser recusado (pediu gratuito e não é admin). */
export function gratuidadeNegada(formaPagamento: unknown, role: string | null | undefined): boolean {
  return ehGratuito(formaPagamento) && role !== 'admin'
}
