import { MercadoPagoConfig, Preference } from 'mercadopago'
import { supabase } from './supabase'

const client = new MercadoPagoConfig({ accessToken: (process.env.MP_ACCESS_TOKEN ?? '').trim() })

/**
 * Encerra uma cobrança em aberto no Mercado Pago (o tutor não consegue mais pagar).
 * `agendamentos.mp_preference_id` guarda duas coisas: a preferência do link de
 * cartão ou, no PIX, o id numérico do pagamento gerado — cada uma encerra de um
 * jeito. Nunca lança erro; devolve se o MP confirmou.
 */
export async function expirarPreferenciaMp(preferenceId: string): Promise<boolean> {
  const ehPix = /^\d+$/.test(preferenceId)
  try {
    const res = await fetch(
      ehPix
        ? `https://api.mercadopago.com/v1/payments/${preferenceId}`
        : `https://api.mercadopago.com/checkout/preferences/${preferenceId}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${(process.env.MP_ACCESS_TOKEN ?? '').trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ehPix
          ? { status: 'cancelled' }
          : { expires: true, expiration_date_to: new Date(Date.now() - 1000).toISOString() }),
        signal: AbortSignal.timeout(8000),
      },
    )
    if (!res.ok) console.warn(`[mp] cobrança ${preferenceId} não foi encerrada: HTTP ${res.status}`)
    return res.ok
  } catch (err) {
    console.warn('[mp] falha ao encerrar cobrança:', err instanceof Error ? err.message : err)
    return false
  }
}

export async function gerarPreferenciaMp(agendamentoId: number): Promise<{
  init_point: string
  preference_id: string
}> {
  const { data: ag } = await supabase
    .from('agendamentos')
    .select('id, status, tipo_exame, valor, forma_pagamento, status_pagamento, pets(nome)')
    .eq('id', agendamentoId)
    .single()

  if (!ag) throw new Error('Agendamento não encontrado')
  if (ag.status === 'cancelado' || ag.status === 'faltou') {
    throw new Error('Agendamento cancelado ou com falta — não é possível gerar link de pagamento.')
  }
  if (ag.status_pagamento === 'pago') {
    throw new Error('Agendamento já está pago — não é possível gerar link de pagamento.')
  }
  if ((ag.forma_pagamento ?? '').toLowerCase() === 'gratuito' || Number(ag.valor) === 0) {
    throw new Error('Exame gratuito — link de pagamento não aplicável.')
  }

  const { data: examesRows } = await supabase
    .from('agendamento_exames')
    .select('id, tipo_exame, valor')
    .eq('agendamento_id', agendamentoId)

  const petNome: string =
    (Array.isArray(ag.pets) ? ag.pets[0]?.nome : (ag.pets as { nome: string } | null)?.nome) ?? '—'

  const agValor = Number(ag.valor) || 0
  // Invariante (Fase 2): soma de agendamento_exames.valor == ag.valor. Itemiza por
  // exame quando há partes; senão cai para um item único com o total.
  const items = examesRows && examesRows.length > 0
    ? examesRows.map(e => ({
        id:          `exame-${e.id}`,
        title:       `BioPet — ${e.tipo_exame} — ${petNome}`,
        quantity:    1,
        unit_price:  Number(e.valor),
        currency_id: 'BRL',
      }))
    : [{
        id:          `ag-${ag.id}`,
        title:       `BioPet — ${ag.tipo_exame} — ${petNome}`,
        quantity:    1,
        unit_price:  agValor,
        currency_id: 'BRL',
      }]

  const formaPag = (ag.forma_pagamento ?? '').toLowerCase()
  let paymentMethods: Record<string, unknown> | undefined

  // Parcelamento sem juros controlado pela configuração da conta no painel MP
  // Não forçamos installments via API para não sobrescrever o "parcelado vendedor"
  void formaPag

  const preference = await new Preference(client).create({
    body: {
      items,
      external_reference: `biopet-agendamento-${agendamentoId}`,
      notification_url:   `${process.env.NEXT_PUBLIC_URL}/api/pagamentos/webhook`,
      back_urls: {
        success: `${process.env.NEXT_PUBLIC_URL}/pagamento/sucesso`,
        failure: `${process.env.NEXT_PUBLIC_URL}/pagamento/falha`,
        pending: `${process.env.NEXT_PUBLIC_URL}/pagamento/pendente`,
      },
      auto_return:          'approved',
      statement_descriptor: 'BIOPET VET',
      ...(paymentMethods ? { payment_methods: paymentMethods } : {}),
    },
  })

  await supabase
    .from('agendamentos')
    .update({
      mp_preference_id: preference.id,
      mp_init_point:    preference.init_point,
      status_pagamento: 'a_receber',
    })
    .eq('id', agendamentoId)

  return {
    init_point:    preference.init_point ?? '',
    preference_id: preference.id         ?? '',
  }
}
