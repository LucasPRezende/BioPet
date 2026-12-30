import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { verifyAgentKey } from '@/lib/agent-auth'
import { podeCancelar, STATUS_CANCELAVEIS } from '@/lib/agente/pode-alterar'
import { agoraLocalISO, encerrarLinkPagamento } from '@/lib/agendamento-helpers'
import { normalizeTelefone } from '@/lib/telefone'

export async function PATCH(request: NextRequest) {
  if (!verifyAgentKey(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  }

  const idParam = request.nextUrl.searchParams.get('id')
  const id      = Number(idParam)
  if (!id) {
    return NextResponse.json({ error: 'Parâmetro "id" é obrigatório.' }, { status: 400 })
  }

  const body = await request.json().catch(() => null)
  const { motivo, telefone } = body ?? {}

  if (!telefone) {
    return NextResponse.json({ error: '"telefone" é obrigatório.' }, { status: 400 })
  }

  // Verifica se agendamento existe e não está já cancelado (+ dados do tutor)
  const { data: atual, error: fetchError } = await supabase
    .from('agendamentos')
    .select('id, status, data_hora, status_pagamento, forma_pagamento, tutores(telefone, nome)')
    .eq('id', id)
    .single()

  if (fetchError) {
    return NextResponse.json(
      { erro: true, mensagem: 'Falha ao consultar agendamento. Tente novamente em instantes.' },
      { status: 500 },
    )
  }
  if (!atual) {
    return NextResponse.json({ error: 'Agendamento não encontrado.' }, { status: 404 })
  }

  // Posse: o agendamento tem que ser do tutor desta conversa. O telefone vem
  // injetado pelo servidor (nunca do modelo), então impede a IA cancelar o
  // agendamento de OUTRO cliente por ter chutado um id.
  const tutorDono = Array.isArray(atual.tutores) ? atual.tutores[0] : atual.tutores as { telefone: string; nome: string } | null
  const telConversa = normalizeTelefone(String(telefone).replace(/\D/g, ''))
  const telDono = normalizeTelefone((tutorDono?.telefone ?? '').replace(/\D/g, ''))
  if (!telDono || telDono !== telConversa) {
    return NextResponse.json(
      { error: 'Este agendamento não pertence ao tutor desta conversa.', precisa_atendente: true },
      { status: 403 },
    )
  }

  if (atual.status === 'cancelado') {
    return NextResponse.json({ error: 'Agendamento já está cancelado.' }, { status: 400 })
  }

  if (!podeCancelar(atual.status, atual.data_hora, agoraLocalISO())) {
    return NextResponse.json(
      {
        error: 'precisa_atendente',
        mensagem: 'Este exame já começou, já foi realizado ou o horário já passou, então não pode ser cancelado por aqui. NÃO diga que cancelou: use transferir_humano.',
      },
      { status: 422 },
    )
  }

  // Mesmo tratamento do painel admin: se já foi pago, vira estorno pendente em
  // vez de simplesmente fechar — alguém precisa devolver o dinheiro ao tutor.
  // Gratuito é confirmado com status_pagamento='pago' (nada foi cobrado), então
  // fica de fora mesmo quando "pago" — não há dinheiro a estornar.
  const novoStatusPagamento = atual.status_pagamento === 'pago' && atual.forma_pagamento !== 'gratuito'
    ? 'estorno_pendente'
    : 'cancelado'

  // Cancela só se nada mudou desde a leitura: a equipe pode ter iniciado o exame
  // ou o pagamento pode ter caído neste meio-tempo.
  const base = supabase
    .from('agendamentos')
    .update({ status: 'cancelado', status_pagamento: novoStatusPagamento })
    .eq('id', id)
    .in('status', STATUS_CANCELAVEIS)
  const { data: cancelados, error: updateError } = await (
    atual.status_pagamento === null || atual.status_pagamento === undefined
      ? base.is('status_pagamento', null)
      : base.eq('status_pagamento', atual.status_pagamento)
  ).select('id')

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })
  if (!cancelados || cancelados.length === 0) {
    return NextResponse.json(
      { erro: true, mensagem: 'O agendamento mudou enquanto era cancelado. Consulte meus_agendamentos e tente de novo.' },
      { status: 409 },
    )
  }

  await encerrarLinkPagamento(id)

  // Pega dados do tutor do agendamento
  const tutor = Array.isArray(atual.tutores) ? atual.tutores[0] : atual.tutores as { telefone: string; nome: string } | null

  // Salva log de cancelamento (sem WhatsApp)
  await supabase.from('notificacoes').insert({
    telefone:       tutor?.telefone ?? 'desconhecido',
    nome_tutor:     tutor?.nome ?? null,
    motivo:         motivo ?? 'cancelamento',
    tipo_evento:    'cancelamento',
    agendamento_id: id,
  })

  return NextResponse.json({ sucesso: true, status_pagamento: novoStatusPagamento })
}
