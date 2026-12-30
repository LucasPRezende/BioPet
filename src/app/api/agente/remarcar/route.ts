import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { verifyAgentKey } from '@/lib/agent-auth'
import { normalizeTelefone } from '@/lib/telefone'
import { descreverAlteracao } from '@/lib/agente/alteracao-agendamento'
import { isHorarioEspecial } from '@/lib/feriados'
import { podeTrocarData } from '@/lib/agente/pode-alterar'
import { agoraLocalISO, reprecificarAgendamento, reconciliarLinkPagamento, type EstadoPagamento } from '@/lib/agendamento-helpers'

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
  const { nova_data_hora, nova_forma_pagamento, telefone, veterinario_id, observacao_adicional } = body ?? {}

  if (!nova_data_hora && !nova_forma_pagamento && !veterinario_id && !observacao_adicional) {
    return NextResponse.json(
      { error: 'Informe "nova_data_hora", "nova_forma_pagamento", "veterinario_id" e/ou "observacao_adicional".' },
      { status: 400 },
    )
  }
  if (nova_forma_pagamento && !['pix', 'cartao'].includes(nova_forma_pagamento)) {
    return NextResponse.json({ error: '"nova_forma_pagamento" deve ser "pix" ou "cartao".' }, { status: 400 })
  }
  if (!telefone) {
    return NextResponse.json({ error: '"telefone" é obrigatório.' }, { status: 400 })
  }

  // Busca agendamento atual + dados do tutor
  const { data: atual, error: fetchError } = await supabase
    .from('agendamentos')
    .select('id, data_hora, duracao_minutos, status, forma_pagamento, encaixe, valor, entrega_pagamento, pagamento_responsavel, status_pagamento, mp_preference_id, mp_init_point, pix_token, observacoes, tutores(telefone, nome)')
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

  // Posse: só remarca agendamento do tutor desta conversa (telefone injetado
  // pelo servidor). Impede remarcar o agendamento de outro cliente por id chutado.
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
    return NextResponse.json({ error: 'Não é possível remarcar um agendamento cancelado.' }, { status: 400 })
  }

  if (nova_data_hora && !podeTrocarData(atual.status, atual.data_hora, agoraLocalISO())) {
    return NextResponse.json(
      {
        error: 'precisa_atendente',
        mensagem: 'Este exame já está em andamento, já foi realizado ou está marcado como falta, então a data não pode ser trocada por aqui. NÃO diga que remarcou: use transferir_humano.',
      },
      { status: 422 },
    )
  }

  const dataHoraEfetiva: string = nova_data_hora ?? atual.data_hora

  // Mesma trava do agendar: horário especial (fim de semana, feriado ou fora do
  // comercial) não é fechado pela IA — a equipe nem sempre está disponível.
  // Usa a duração gravada no agendamento (veio da tabela), nunca a da IA.
  if (nova_data_hora) {
    const [dataParte, horaParteRaw] = String(nova_data_hora).split('T')
    const [{ data: feriadosRows }, { data: horarioCfgRows }] = await Promise.all([
      supabase.from('feriados').select('data'),
      supabase.from('system_config').select('key, value').in('key', ['horario_especial_inicio', 'horario_especial_fim']),
    ])
    const feriadosData = (feriadosRows ?? []).map(f => f.data as string)
    const cfgMap = Object.fromEntries((horarioCfgRows ?? []).map(r => [r.key as string, r.value as string]))
    const especial = isHorarioEspecial(
      (horaParteRaw ?? '').slice(0, 5),
      atual.duracao_minutos ?? 30,
      dataParte,
      feriadosData,
      cfgMap['horario_especial_fim'] ?? '17:00',
      cfgMap['horario_especial_inicio'] ?? '08:00',
    )
    if (especial) {
      return NextResponse.json(
        {
          error: 'precisa_atendente',
          mensagem: 'Horário especial (fim de semana, feriado ou fora do horário comercial) precisa ser confirmado por um atendente — a equipe nem sempre está disponível nesses horários. Use transferir_humano.',
        },
        { status: 422 },
      )
    }
  }

  // Verifica conflito de horário só quando a data/hora está de fato mudando
  // (excluindo o próprio agendamento).
  if (nova_data_hora) {
    const novaInicio = new Date(nova_data_hora)
    const novaFim    = new Date(novaInicio.getTime() + (atual.duracao_minutos ?? 30) * 60_000)
    const diaStr     = (nova_data_hora as string).split('T')[0]

    const { data: existentes, error: conflitoError } = await supabase
      .from('agendamentos')
      .select('id, data_hora, duracao_minutos')
      .gte('data_hora', `${diaStr}T00:00:00`)
      .lte('data_hora', `${diaStr}T23:59:59`)
      .neq('status', 'cancelado')
      .neq('id', id)

    // Não pode seguir sem essa checagem — poderia dar dois agendamentos no
    // mesmo horário se a consulta falhar silenciosamente e "achar" que está livre.
    if (conflitoError) {
      return NextResponse.json(
        { erro: true, mensagem: 'Falha ao checar conflito de horário. Tente novamente em instantes.' },
        { status: 500 },
      )
    }

    const conflito = (existentes ?? []).find(ag => {
      const agInicio = new Date(ag.data_hora)
      const agFim    = new Date(agInicio.getTime() + (ag.duracao_minutos ?? 30) * 60_000)
      return novaInicio < agFim && novaFim > agInicio
    })

    if (conflito) {
      return NextResponse.json(
        { error: 'Já existe um agendamento neste horário.', conflito_id: conflito.id },
        { status: 409 },
      )
    }
  }

  // Atualiza data_hora, forma_pagamento, veterinário e/ou observações. Pensado
  // pro caso em que o cliente só quer corrigir um desses dados de um
  // agendamento que já existe, sem precisar cancelar e recriar (o fluxo de
  // cancelar+recriar foi o que levou a IA a inventar um "veterinário
  // encontrado" que não existia — caso Sandra/Bella, 29/09/2026).
  const updateFields: Record<string, string | number | null> = {}
  if (nova_data_hora) updateFields.data_hora = nova_data_hora
  if (nova_forma_pagamento) updateFields.forma_pagamento = nova_forma_pagamento

  if (veterinario_id) {
    // Mesma blindagem do /api/agente/agendar: nunca confiar cegamente no
    // veterinario_id vindo da IA — só grava se existir de verdade.
    const { data: vetRow } = await supabase
      .from('veterinarios')
      .select('id')
      .eq('id', Number(veterinario_id))
      .maybeSingle()
    if (vetRow) {
      updateFields.veterinario_id = Number(veterinario_id)
    } else {
      return NextResponse.json({ error: 'veterinario_id inexistente.' }, { status: 400 })
    }
  }

  if (observacao_adicional) {
    const observacoesAtuais = (atual.observacoes as string | null) ?? ''
    updateFields.observacoes = observacoesAtuais
      ? `${observacoesAtuais}\n${observacao_adicional}`
      : String(observacao_adicional)
  }

  const { error: updateError } = await supabase
    .from('agendamentos')
    .update(updateFields)
    .eq('id', id)

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })

  // Recalcula o valor: mudar de horário pode cruzar a fronteira comercial/
  // especial (ex.: remarcar de 8h pra 9h muda o preço de R$240 pra R$180),
  // e trocar cartão↔pix muda o preço em si. Mesma função da edição pela equipe:
  // usa os itens gravados de Bioquímica/Teste Rápido (antes zeravam, porque o
  // recálculo ia sem eles) e não mexe no preço de revisão (antes virava o preço
  // cheio do exame). null = revisão ou agendamento sem linhas de exame.
  const valorTotal: number | null = await reprecificarAgendamento(id)

  // Reconcilia o link de pagamento (MP/pix) se forma de pagamento ou valor
  // mudaram — sem isso o link ficava apontando pro preço/forma antigos.
  // Mesma função usada na edição pelo admin (api/agendamentos/[id]).
  const antesPag = atual as unknown as EstadoPagamento
  if (nova_forma_pagamento || valorTotal !== null) {
    const { data: depoisRow } = await supabase
      .from('agendamentos')
      .select('forma_pagamento, entrega_pagamento, pagamento_responsavel, valor, status_pagamento, mp_preference_id, mp_init_point, pix_token')
      .eq('id', id)
      .single()

    const depoisPag = (depoisRow ?? antesPag) as EstadoPagamento
    const mudouPagamento =
      (antesPag.forma_pagamento ?? '') !== (depoisPag.forma_pagamento ?? '') ||
      Math.abs(Number(antesPag.valor ?? 0) - Number(depoisPag.valor ?? 0)) > 0.01

    if (mudouPagamento) await reconciliarLinkPagamento(id, antesPag, depoisPag)
  }

  // Pega dados do tutor do agendamento
  const tutor = Array.isArray(atual.tutores) ? atual.tutores[0] : atual.tutores as { telefone: string; nome: string } | null

  // Log para a equipe (sem WhatsApp): só é "remarcação" se a data/hora mudou;
  // trocar veterinário/pagamento/observação é "alteração" e diz o que mudou.
  const alteracao = descreverAlteracao({
    dataHoraAntes:        atual.data_hora,
    dataHoraDepois:       dataHoraEfetiva,
    formaPagamentoAntes:  atual.forma_pagamento,
    formaPagamentoDepois: nova_forma_pagamento ?? atual.forma_pagamento,
    valorAntes:           atual.valor,
    valorDepois:          valorTotal,
    veterinarioMudou:     !!veterinario_id,
    observacaoAdicionada: !!observacao_adicional,
  })
  await supabase.from('notificacoes').insert({
    telefone:       tutor?.telefone ?? 'desconhecido',
    nome_tutor:     tutor?.nome ?? null,
    motivo:         alteracao.tipoEvento,
    tipo_evento:    alteracao.tipoEvento,
    mensagem_ia:    alteracao.descricao,
    agendamento_id: id,
  })

  return NextResponse.json({
    sucesso: true,
    data_formatada: formatDataHora(dataHoraEfetiva),
    ...(valorTotal !== null ? { valor_total: valorTotal } : {}),
  })
}
