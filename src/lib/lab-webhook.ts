/**
 * lab-webhook.ts — baixa automática do pedido de Labs Parceiros quando o
 * Mercado Pago aprova o pagamento do link enviado pelo WhatsApp.
 *
 * Idempotente: a baixa só grava se o pedido ainda está pendente, na hora, não
 * cancelado e sem mp_payment_id (o MP reenvia o aviso várias vezes).
 */

import { supabase } from '@/lib/supabase'
import { sendWhatsAppText } from '@/lib/evolution'
import { formaPagamentoMp, valorDivergente } from '@/lib/lab-cobranca'

export interface PagamentoMp {
  id?:                 number | string | null
  transaction_amount?: number | null
  payment_method_id?:  string | null
  payment_type_id?:    string | null
}

export type ResultadoBaixa = 'baixado' | 'ja_processado' | 'sem_baixa' | 'erro'

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

async function notificar(motivo: string, mensagem: string, telefone: string | null) {
  const { error } = await supabase.from('notificacoes').insert({
    tipo_evento:      'pagamento_confirmado',
    motivo,
    mensagem_cliente: mensagem,
    telefone:         telefone ?? '',
    visualizado:      false,
  })
  if (error) console.error('[webhook/mp pedido_lab] erro ao notificar:', error.message)
}

export async function baixarPedidoLabPeloMp(pedidoId: number, pagamento: PagamentoMp): Promise<ResultadoBaixa> {
  const paymentId = String(pagamento.id ?? '')
  if (!paymentId) return 'erro'

  const { data: claimed, error } = await supabase
    .from('pedido_lab')
    .update({
      status_pagamento: 'pago',
      forma_pagamento:  formaPagamentoMp(pagamento),
      pago_em:          new Date().toISOString(),
      mp_payment_id:    paymentId,
      recebido_por:     null,
    })
    .eq('id', pedidoId)
    .eq('status_pagamento', 'pendente')
    .eq('forma_cobranca', 'na_hora')
    .neq('status', 'cancelado')
    .is('mp_payment_id', null)
    .select('id, valor_total, cobranca_telefone')

  if (error) {
    console.error(`[webhook/mp pedido_lab] erro ao dar baixa no pedido ${pedidoId}:`, error.message)
    return 'erro'
  }

  const valorPago = Number(pagamento.transaction_amount) || 0

  if (!claimed || claimed.length === 0) {
    const { data: atual } = await supabase
      .from('pedido_lab')
      .select('id, status, status_pagamento, mp_payment_id, cobranca_telefone')
      .eq('id', pedidoId)
      .maybeSingle()
    if (atual?.mp_payment_id === paymentId) return 'ja_processado'
    // Pagou pelo link, mas o pedido já estava pago (à mão), cancelado ou não existe:
    // alguém precisa conferir e, se for o caso, estornar pelo painel do MP.
    console.warn(`[webhook/mp pedido_lab] pagamento ${paymentId} sem baixa no pedido ${pedidoId} (status=${atual?.status}, pagamento=${atual?.status_pagamento})`)
    await notificar(
      'pagamento_pedido_lab_sem_baixa',
      `Pagamento de ${brl(valorPago)} pelo Mercado Pago no pedido de lab #${pedidoId}, mas o pedido ` +
      `${atual ? `está ${atual.status === 'cancelado' ? 'cancelado' : `com pagamento "${atual.status_pagamento}"`}` : 'não foi encontrado'}. Conferir e estornar se preciso.`,
      atual?.cobranca_telefone ?? null,
    )
    return 'sem_baixa'
  }

  const pedido = claimed[0] as { id: number; valor_total: number | string; cobranca_telefone: string | null }
  const esperado = Number(pedido.valor_total)
  const divergente = valorDivergente(valorPago, esperado)

  await notificar(
    divergente ? 'pagamento_divergente' : 'pagamento_confirmado',
    divergente
      ? `Pedido de lab #${pedidoId} pago pelo Mercado Pago — ATENÇÃO: pago ${brl(valorPago)}, esperado ${brl(esperado)}. Conferir.`
      : `Pedido de lab #${pedidoId} pago pelo Mercado Pago (${brl(valorPago)}).`,
    pedido.cobranca_telefone,
  )

  if (pedido.cobranca_telefone) {
    await sendWhatsAppText(
      pedido.cobranca_telefone,
      `✅ Pagamento confirmado! Recebemos ${brl(valorPago)} referente ao pedido #${pedidoId}. Obrigado! 🐾`,
    ).catch(e => console.error('[webhook/mp pedido_lab] erro ao confirmar no WhatsApp:', e))
  }

  return 'baixado'
}
