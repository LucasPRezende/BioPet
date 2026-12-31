import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { sendWhatsAppText } from '@/lib/evolution'
import { podeCancelar, STATUS_CANCELAVEIS } from '@/lib/agente/pode-alterar'
import { agoraLocalISO, encerrarLinkPagamento } from '@/lib/agendamento-helpers'
import { normalizeTelefone } from '@/lib/telefone'
import {
  deveAvisarTutor,
  mensagemCancelamentoEquipe,
  mensagemCancelamentoTutor,
  statusPagamentoAoCancelar,
} from '@/lib/cancelamento-clinica'

const um = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] : x) ?? null

export async function PATCH(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const token = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!token) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  const session = await parseClinicaSession(token)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })

  const { id } = await params
  const agId = parseInt(id)
  if (isNaN(agId)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  // Verifica se o agendamento pertence a esta clínica
  const { data: ag } = await supabase
    .from('agendamentos')
    .select('id, status, clinica_id, tipo_exame, data_hora, status_pagamento, forma_pagamento, tutores(nome, telefone), pets(nome), clinicas!agendamentos_clinica_id_fkey(nome)')
    .eq('id', agId)
    .eq('clinica_id', session.clinicaId)
    .single()

  if (!ag) return NextResponse.json({ error: 'Agendamento não encontrado.' }, { status: 404 })
  if (!STATUS_CANCELAVEIS.includes(ag.status)) {
    return NextResponse.json({ error: 'Apenas agendamentos pendentes ou confirmados podem ser cancelados.' }, { status: 400 })
  }
  // Depois da hora do exame, cancelar apagaria uma cobrança que pode já ser devida.
  if (!podeCancelar(ag.status, ag.data_hora, agoraLocalISO())) {
    return NextResponse.json(
      { error: 'O horário deste exame já passou, então ele não pode mais ser cancelado pelo portal. Fale com a BioPet.' },
      { status: 400 },
    )
  }

  // O filtro pelo status e pagamento lidos evita avisar duas vezes (duplo clique) e cancelar
  // por cima de uma mudança feita pela equipe no meio do caminho.
  const statusPagamento = statusPagamentoAoCancelar(ag.status_pagamento, ag.forma_pagamento)
  const atualizacao = supabase
    .from('agendamentos')
    .update({ status: 'cancelado', status_pagamento: statusPagamento })
    .eq('id', agId)
    .eq('status', ag.status)
  const { data: atualizado, error } = await (
    ag.status_pagamento == null
      ? atualizacao.is('status_pagamento', null)
      : atualizacao.eq('status_pagamento', ag.status_pagamento)
  )
    .select('id')
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!atualizado) {
    return NextResponse.json({ error: 'O agendamento acabou de mudar. Atualize a página e tente de novo.' }, { status: 409 })
  }

  await encerrarLinkPagamento(agId)

  const tutor = um<{ nome: string | null; telefone: string | null }>(ag.tutores)
  const pet   = um<{ nome: string }>(ag.pets)
  const dados = {
    clinica:  um<{ nome: string }>(ag.clinicas)?.nome ?? 'parceira',
    pet:      pet?.nome ?? '—',
    exames:   ag.tipo_exame ?? '—',
    dataHora: ag.data_hora,
    estorno:  statusPagamento === 'estorno_pendente',
  }

  await supabase.from('notificacoes').insert({
    telefone:       tutor?.telefone ?? 'desconhecido',
    nome_tutor:     tutor?.nome ?? null,
    motivo:         'cancelamento',
    tipo_evento:    'cancelamento',
    agendamento_id: agId,
  })

  // O tutor vai primeiro para a mensagem da equipe dizer se ele foi mesmo avisado.
  const tutorAvisado = tutor?.telefone && deveAvisarTutor(ag.status, ag.data_hora)
    ? await sendWhatsAppText(normalizeTelefone(tutor.telefone.replace(/\D/g, '')), mensagemCancelamentoTutor(dados))
    : false

  const msgEquipe = mensagemCancelamentoEquipe({
    ...dados,
    tutorNome:      tutor?.nome ?? null,
    tutorTelefone:  tutor?.telefone ?? null,
    statusAnterior: ag.status,
    tutorAvisado,
  })
  const admins = [process.env.ADMIN_WHATSAPP_1, process.env.ADMIN_WHATSAPP_2].filter(Boolean) as string[]
  await Promise.all(admins.map(num => sendWhatsAppText(num, msgEquipe)))

  return NextResponse.json({ sucesso: true, tutor_avisado: tutorAvisado })
}
