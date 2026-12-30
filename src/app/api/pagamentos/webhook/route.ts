import { NextRequest, NextResponse } from 'next/server'
import { lerJsonLimitado } from '@/lib/corpo-limitado'
import { MercadoPagoConfig, Payment } from 'mercadopago'
import { supabase } from '@/lib/supabase'
import { sendWhatsAppText } from '@/lib/evolution'
import { normalizeTelefone } from '@/lib/telefone'

function getMpClient() {
  return new MercadoPagoConfig({ accessToken: (process.env.MP_ACCESS_TOKEN ?? '').trim() })
}

async function verifySignature(request: NextRequest): Promise<boolean> {
  const secret = process.env.MP_WEBHOOK_SECRET
  if (!secret) {
    console.error('[webhook/mp] MP_WEBHOOK_SECRET não configurado — rejeitando todas as requisições.')
    return false
  }

  const xSignature  = request.headers.get('x-signature')   ?? ''
  const xRequestId  = request.headers.get('x-request-id')  ?? ''
  const dataId      = new URL(request.url).searchParams.get('data.id') ?? ''

  // formato: "ts=<ts>,v1=<hmac>"
  const parts = Object.fromEntries(xSignature.split(',').map(p => p.split('=')))
  const ts    = parts['ts']
  const v1    = parts['v1']
  if (!ts || !v1) return false

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`
  const keyBytes  = new TextEncoder().encode(secret)
  const msgBytes  = new TextEncoder().encode(manifest)

  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig  = await crypto.subtle.sign('HMAC', key, msgBytes)
  const hex  = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')

  return hex === v1
}

export async function POST(request: NextRequest) {
  // Assinatura ANTES do corpo (ela só usa cabeçalhos e a URL): quem não é o
  // Mercado Pago é recusado sem o servidor ler nada do que mandou.
  const valid = await verifySignature(request)
  if (!valid) {
    console.warn('[webhook/mp] assinatura inválida — requisição rejeitada')
    return NextResponse.json({ error: 'Assinatura inválida.' }, { status: 401 })
  }

  let body: Record<string, unknown> | null = null
  try { body = await lerJsonLimitado(request) } catch { /* ignorado */ }

  // Responde 200 imediatamente — MP pode retentar se demorar
  const response = NextResponse.json({ ok: true })

  try {
    if (body?.type === 'payment' && body?.data && typeof body.data === 'object') {
      const dataId = (body.data as Record<string, unknown>).id
      if (!dataId) return response

      const payment = await new Payment(getMpClient()).get({ id: String(dataId) })

      if (payment.status === 'approved' && payment.external_reference) {
        const agendamentoId = Number(
          payment.external_reference.replace('biopet-agendamento-', '')
        )
        if (isNaN(agendamentoId)) return response

        // Idempotência: ignora se payment_id já foi registrado
        const { data: existing } = await supabase
          .from('agendamentos')
          .select('mp_payment_id')
          .eq('id', agendamentoId)
          .single()

        if (existing?.mp_payment_id) {
          console.info(`[webhook/mp] pagamento ${payment.id} já processado para agendamento ${agendamentoId}`)
          return response
        }

        // Busca dados do agendamento para notificação e WhatsApp
        const { data: ag } = await supabase
          .from('agendamentos')
          .select('status, tipo_exame, valor, tutores(nome, telefone), pets(nome), agendamento_exames(valor)')
          .eq('id', agendamentoId)
          .single()

        // Defesa em profundidade: confere se o valor pago bate com o esperado.
        // Não bloqueia (o valor já é fixado server-side e o agendamento pode ter
        // sido reprecificado após a geração do link) — apenas alerta para conferência.
        const examesRows   = ag?.agendamento_exames as { valor: number }[] | null
        const examesSum    = (examesRows ?? []).reduce((s, e) => s + Number(e.valor), 0)
        const valorEsperado = examesSum > 0 ? examesSum : Number(ag?.valor) || 0
        const valorPago     = Number(payment.transaction_amount) || 0
        const divergente    = valorEsperado > 0 && valorPago + 0.01 < valorEsperado
        if (divergente) {
          console.warn(
            `[webhook/mp] DIVERGÊNCIA DE VALOR no agendamento ${agendamentoId}: ` +
            `pago R$${valorPago.toFixed(2)} < esperado R$${valorEsperado.toFixed(2)} ` +
            `(payment ${payment.id})`
          )
        }

        const tutoresRaw = ag?.tutores as unknown
        const tutor = (Array.isArray(tutoresRaw)
          ? (tutoresRaw[0] as { nome: string; telefone: string } | null)
          : (tutoresRaw as { nome: string; telefone: string } | null))
        const nomeTutor = tutor?.nome ?? null
        const petNome = Array.isArray(ag?.pets)
          ? (ag.pets[0] as { nome: string })?.nome
          : ((ag?.pets ?? null) as { nome: string } | null)?.nome

        // Rede de segurança: pagou um exame que já tinha sido cancelado (link aberto
        // no celular, corrida). O dinheiro entrou, então vira estorno pendente.
        const encerrado = ag?.status === 'cancelado' || ag?.status === 'faltou'

        const { data: claimed, error: updateError } = await supabase
          .from('agendamentos')
          .update({
            status_pagamento:  encerrado ? 'estorno_pendente' : 'pago',
            mp_payment_id:     String(payment.id),
            pago_em:           new Date().toISOString(),
            // O MP só confirma pagamento feito pelo link — reflete isso mesmo que o
            // agendamento tenha sido criado como "presencial" e o link enviado depois.
            entrega_pagamento: 'link',
          })
          .eq('id', agendamentoId)
          .is('mp_payment_id', null)
          .select('id')

        if (updateError) {
          console.error(`[webhook/mp] erro ao atualizar agendamento ${agendamentoId}:`, updateError.message)
          return response
        }

        if (!claimed || claimed.length === 0) {
          console.info(`[webhook/mp] pagamento ${payment.id} já processado concorrentemente para agendamento ${agendamentoId}`)
          return response
        }

        const ehPix = (payment.payment_method_id ?? '').toLowerCase() === 'pix'
        const labelMeio = ehPix ? 'Pagamento PIX confirmado' : 'Pagamento confirmado'

        const mensagemNotif = encerrado
          ? `${labelMeio} via Mercado Pago em agendamento ${ag?.status === 'faltou' ? 'com falta' : 'cancelado'} — devolver R$${valorPago.toFixed(2)} ao tutor.`
          : divergente
          ? `${labelMeio} via Mercado Pago — ATENÇÃO: valor pago (R$${valorPago.toFixed(2)}) menor que o esperado (R$${valorEsperado.toFixed(2)}). Conferir.`
          : `${labelMeio} via Mercado Pago`

        const { error: notifError } = await supabase.from('notificacoes').insert({
          tipo_evento:      'pagamento_confirmado',
          agendamento_id:   agendamentoId,
          nome_tutor:       nomeTutor,
          mensagem_cliente: mensagemNotif,
          visualizado:      false,
          motivo:           encerrado ? 'pagamento_cancelado' : divergente ? 'pagamento_divergente' : 'pagamento_confirmado',
          telefone:         '',
        })

        if (notifError) {
          console.error(`[webhook/mp] erro ao inserir notificação:`, notifError.message)
        }

        if (encerrado) {
          const admins = [process.env.ADMIN_WHATSAPP_1, process.env.ADMIN_WHATSAPP_2].filter(Boolean) as string[]
          await Promise.all(admins.map(num => sendWhatsAppText(num, [
            `⚠️ Pagamento recebido em agendamento encerrado`,
            `Agendamento #${agendamentoId} (${ag?.status === 'faltou' ? 'falta' : 'cancelado'})`,
            `Tutor: ${nomeTutor ?? 'Desconhecido'}`,
            `Pet: ${petNome ?? '—'}`,
            `Valor: R$${valorPago.toFixed(2)}`,
            `Ficou como estorno pendente na Agenda.`,
          ].join('\n')).catch(e => console.error('[webhook/mp] erro ao avisar equipe:', e))))
        }

        if (tutor?.telefone) {
          const digits = tutor.telefone.replace(/\D/g, '')
          const tel    = normalizeTelefone(digits)
          const msg = encerrado ? [
            `Recebemos seu pagamento, mas este agendamento não está mais ativo:`,
            ``,
            `🐾 Pet: ${petNome ?? '—'}`,
            `💉 ${ag?.tipo_exame ?? '—'}`,
            ``,
            `Nossa equipe vai falar com você sobre a devolução. 🐾`,
          ].join('\n') : [
            `✅ ${labelMeio}!`,
            ``,
            `🐾 Pet: ${petNome ?? '—'}`,
            `💉 ${ag?.tipo_exame ?? '—'}`,
            ``,
            `Seu agendamento está garantido. Até logo! 🐾`,
          ].join('\n')
          await sendWhatsAppText(tel, msg).catch(e =>
            console.error('[webhook/mp] erro ao enviar WhatsApp:', e)
          )
        }
      }
    }
  } catch (err) {
    console.error('[webhook/mp] erro inesperado:', err)
  }

  return response
}
