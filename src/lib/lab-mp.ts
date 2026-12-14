/**
 * lab-mp.ts — link de pagamento do Mercado Pago para pedido de Labs Parceiros.
 * Mesmo checkout dos agendamentos (PIX ou cartão); o webhook reconhece o
 * pedido pelo external_reference biopet-pedidolab-<id>.
 */

import { MercadoPagoConfig, Preference } from 'mercadopago'
import { referenciaPedidoLab } from '@/lib/lab-cobranca'
import { round2 } from '@/lib/lab-financeiro'
import { supabase } from '@/lib/supabase'
import { expirarPreferenciaMp } from '@/lib/mp-preference'

export interface ItemLinkLab { id: number; nome: string; preco_snapshot: number | string }

export async function gerarPreferenciaPedidoLab(p: {
  pedidoId: number
  pet:      string | null
  itens:    ItemLinkLab[]
}): Promise<{ preference_id: string; init_point: string }> {
  const token = (process.env.MP_ACCESS_TOKEN ?? '').trim()
  if (!token) throw new Error('Mercado Pago não configurado (MP_ACCESS_TOKEN).')
  if (p.itens.length === 0) throw new Error('Pedido sem exames.')

  const base = process.env.NEXT_PUBLIC_URL
  const preference = await new Preference(new MercadoPagoConfig({ accessToken: token })).create({
    body: {
      items: p.itens.map(i => ({
        id:          `pedidolab-item-${i.id}`,
        title:       `BioPet — ${i.nome}${p.pet ? ` — ${p.pet}` : ''}`.slice(0, 250),
        quantity:    1,
        unit_price:  round2(Number(i.preco_snapshot)),
        currency_id: 'BRL',
      })),
      external_reference:   referenciaPedidoLab(p.pedidoId),
      notification_url:     `${base}/api/pagamentos/webhook`,
      back_urls: {
        success: `${base}/pagamento/sucesso`,
        failure: `${base}/pagamento/falha`,
        pending: `${base}/pagamento/pendente`,
      },
      auto_return:          'approved',
      statement_descriptor: 'BIOPET VET',
    },
  })

  if (!preference.id || !preference.init_point) throw new Error('Mercado Pago não devolveu o link de pagamento.')
  return { preference_id: preference.id, init_point: preference.init_point }
}

/**
 * Dados do link do pedido. Tolerante à v60 ainda não rodada (devolve null:
 * sem coluna, não existe link nenhum).
 */
export async function linkMpDoPedido(pedidoId: number): Promise<{ mp_preference_id: string | null; mp_payment_id: string | null } | null> {
  const { data, error } = await supabase
    .from('pedido_lab')
    .select('mp_preference_id, mp_payment_id')
    .eq('id', pedidoId)
    .maybeSingle()
  if (error || !data) return null
  return data as { mp_preference_id: string | null; mp_payment_id: string | null }
}

/**
 * Pedido pago à mão ou cancelado: o link mandado pelo WhatsApp para de
 * funcionar (evita a pessoa pagar duas vezes). Best-effort, não derruba a ação.
 */
export async function expirarLinkDoPedido(pedidoId: number): Promise<void> {
  try {
    const link = await linkMpDoPedido(pedidoId)
    if (!link?.mp_preference_id) return
    await expirarPreferenciaMp(link.mp_preference_id)
    await supabase.from('pedido_lab').update({ mp_init_point: null, mp_preference_id: null }).eq('id', pedidoId)
  } catch (e) {
    console.warn('[lab-mp] falha ao expirar link do pedido', pedidoId, e instanceof Error ? e.message : e)
  }
}
