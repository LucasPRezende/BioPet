import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { verifyAgentKey } from '@/lib/agent-auth'
import { normalizeTelefone } from '@/lib/telefone'
import { agoraLocalISO } from '@/lib/agendamento-helpers'
import { limiteInferiorMeusAgendamentos, jaComecou, STATUS_MEUS_AGENDAMENTOS } from '@/lib/agente/janela-agendamentos'

const DIAS = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado',
]

function formatDataHora(isoStr: string): string {
  const [datePart, timePart = '00:00'] = isoStr.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute]     = timePart.split(':').map(Number)
  const d = new Date(year, month - 1, day, hour, minute)
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const minStr = minute > 0 ? `:${String(minute).padStart(2, '0')}` : ''
  return `${DIAS[d.getDay()]}, ${dd}/${mm} às ${hh}h${minStr}`
}

export async function GET(request: NextRequest) {
  if (!verifyAgentKey(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  }

  const telefone = request.nextUrl.searchParams.get('telefone')
  if (!telefone) {
    return NextResponse.json({ error: 'Parâmetro "telefone" é obrigatório.' }, { status: 400 })
  }

  // Normaliza telefone
  const digits  = telefone.replace(/\D/g, '')
  const telNorm = normalizeTelefone(digits)

  // Busca tutor pelo telefone. maybeSingle (não single): zero linhas é um caso
  // legítimo (tutor não cadastrado ainda), não deve virar erro.
  const { data: tutor, error: tutorError } = await supabase
    .from('tutores')
    .select('id')
    .or(`telefone.eq.${telNorm},telefone.eq.${digits}`)
    .maybeSingle()

  // Falha real na consulta (rede/banco) é diferente de "tutor não existe" —
  // sem essa distinção, uma falha pontual fazia a IA achar que o cliente não
  // tinha NENHUM agendamento, mesmo quando tinha um bem ativo (caso real:
  // Leonisia/Gringa, 21/09/2026, revisão que já estava marcada sumiu da
  // resposta e gerou uma conversa inteira de confusão).
  if (tutorError) {
    return NextResponse.json(
      { erro: true, mensagem: 'Falha ao consultar tutor. Tente novamente em instantes.' },
      { status: 500 },
    )
  }

  if (!tutor) {
    return NextResponse.json({ agendamentos: [], historico_recente: [] })
  }

  // Busca agendamentos futuros com status ativo. data_hora é naive (horário
  // de Brasília sem timezone) — comparar contra ISO em UTC faria agendamentos
  // dentro de ~3h somem da lista (ver agoraLocalISO).
  const agora = agoraLocalISO()
  // Folga de 2h depois do início: quem avisa "estou a caminho" no horário do
  // exame ainda precisa enxergar o agendamento (ver janela-agendamentos.ts).
  const limiteInferior = limiteInferiorMeusAgendamentos(agora)
  const quarentaECincoDiasAtras = new Date(Date.now() - 45 * 86_400_000).toISOString()

  const [{ data: rows, error }, { data: recentesRows, error: recentesError }] = await Promise.all([
    supabase
      .from('agendamentos')
      .select('id, tipo_exame, data_hora, status, valor, forma_pagamento, status_pagamento, pets(nome)')
      .eq('tutor_id', tutor.id)
      .in('status', STATUS_MEUS_AGENDAMENTOS)
      .gt('data_hora', limiteInferior)
      .order('data_hora'),
    // Faltou/cancelado recentes: sem isso, a IA só via "não achei nada" pra
    // um cliente que insiste ter um agendamento — sem saber dizer SE ele
    // existiu e o que aconteceu (caso real: Fabiana/Jade, 29/09/2026, faltou
    // numa revisão e perdeu o direito; a IA só escalou às cegas).
    supabase
      .from('agendamentos')
      .select('id, tipo_exame, data_hora, status, is_revisao, pets(nome)')
      .eq('tutor_id', tutor.id)
      .in('status', ['faltou', 'cancelado'])
      .gt('data_hora', quarentaECincoDiasAtras)
      .order('data_hora', { ascending: false })
      .limit(5),
  ])

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (recentesError) return NextResponse.json({ error: recentesError.message }, { status: 500 })

  const agendamentos = (rows ?? []).map((ag) => ({
    id:              ag.id,
    pet_nome:        Array.isArray(ag.pets) ? (ag.pets[0]?.nome ?? null) : (ag.pets as { nome: string } | null)?.nome ?? null,
    tipo_exame:      ag.tipo_exame,
    data_hora:       ag.data_hora,
    data_formatada:  formatDataHora(ag.data_hora),
    status:          ag.status,
    // "agendado" = a BioPet JÁ confirmou o horário; "pendente" = pedido ainda
    // aguardando confirmação. A IA dizia "ainda não confirmado" para agendamento
    // já confirmado e pago (caso real: Danielle, 17/11/2026).
    confirmado:      ag.status === 'agendado',
    valor:           ag.valor,
    forma_pagamento: ag.forma_pagamento,
    status_pagamento: ag.status_pagamento ?? null,
    pago:            ag.status_pagamento === 'pago',
    ja_comecou:      jaComecou(ag.data_hora, agora),
  }))

  const historico_recente = (recentesRows ?? []).map((ag) => ({
    id:             ag.id,
    pet_nome:       Array.isArray(ag.pets) ? (ag.pets[0]?.nome ?? null) : (ag.pets as { nome: string } | null)?.nome ?? null,
    tipo_exame:     ag.tipo_exame,
    data_formatada: formatDataHora(ag.data_hora),
    status:         ag.status,
    is_revisao:     !!ag.is_revisao,
  }))

  return NextResponse.json({ agendamentos, historico_recente })
}
