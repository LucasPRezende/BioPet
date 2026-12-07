import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { verifyAgentKey } from '@/lib/agent-auth'
import { gerarFeriadosPorAno, isHorarioEspecial } from '@/lib/feriados'
import { calcularElegibilidadeRevisao, dentroJanelaComercial } from '@/lib/revisao-elegibilidade'
import { normalizeTelefone } from '@/lib/telefone'
import { verificarConflito } from '@/lib/agendamento-helpers'
import { escolherConfigRevisao, contarRevisoesDoTipo, duracaoDoTipo } from '@/lib/revisao-tipos'
import { ehGratuito, ERRO_GRATUIDADE } from '@/lib/gratuidade'

/**
 * Cria uma REVISÃO (reavaliação de um exame já feito, pedida pelo veterinário)
 * vinculada ao agendamento original — espelha `/api/revisoes` (painel admin),
 * mas autenticado por AGENT_API_KEY em vez de sessão de login. Gratuita por
 * padrão; só cobra se o tipo de exame gera laudo obrigatório ou o cliente
 * pedir um laudo extra (`laudo_solicitado`).
 */
export async function POST(request: NextRequest) {
  if (!verifyAgentKey(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const {
    agendamento_original_id, data_hora, laudo_solicitado,
    forma_pagamento, veterinario_id, observacoes, telefone, tipo_exame_revisao,
  } = body ?? {}
  const laudoSolicitado = !!laudo_solicitado

  if (!agendamento_original_id || !data_hora || !telefone) {
    return NextResponse.json(
      { error: 'agendamento_original_id, data_hora e telefone são obrigatórios.' },
      { status: 400 },
    )
  }
  // A IA nunca concede gratuidade; a revisão sem custo já sai gratuita pela revisao_config.
  if (ehGratuito(forma_pagamento)) {
    return NextResponse.json({ error: 'precisa_atendente', mensagem: `${ERRO_GRATUIDADE} Use transferir_humano.` }, { status: 422 })
  }

  const { data: original, error: errOrig } = await supabase
    .from('agendamentos')
    .select('id, tipo_exame, data_hora, status, tutor_id, pet_id, veterinario_id, duracao_minutos, tutores(nome, telefone)')
    .eq('id', agendamento_original_id)
    .eq('is_revisao', false)
    .maybeSingle()

  if (errOrig || !original) {
    return NextResponse.json({ error: 'Agendamento original não encontrado.' }, { status: 404 })
  }

  // Só há direito a revisão se o exame de fato aconteceu: não vale para quem
  // faltou, teve o agendamento cancelado, ou ainda nem chegou na data.
  if (original.status === 'faltou' || original.status === 'cancelado') {
    return NextResponse.json({
      error: original.status === 'faltou'
        ? 'O tutor faltou ao exame original — o direito à revisão gratuita foi perdido.'
        : 'Agendamento original foi cancelado — não há direito a revisão.',
      precisa_atendente: true,
    }, { status: 422 })
  }
  if (new Date(original.data_hora) > new Date()) {
    return NextResponse.json({ error: 'O exame original ainda não aconteceu.', precisa_atendente: true }, { status: 422 })
  }

  // Posse: o agendamento original tem que ser do tutor desta conversa. O
  // telefone vem injetado pelo servidor (nunca do modelo), então isso impede
  // criar revisão em cima do exame de outro cliente.
  const tutorOriginal = Array.isArray(original.tutores)
    ? (original.tutores as { nome: string | null; telefone: string }[])[0]
    : (original.tutores as { nome: string | null; telefone: string } | null)
  const telConversa = normalizeTelefone(String(telefone).replace(/\D/g, ''))
  const telDono = normalizeTelefone((tutorOriginal?.telefone ?? '').replace(/\D/g, ''))
  if (!telDono || telDono !== telConversa) {
    return NextResponse.json(
      { error: 'Este agendamento não pertence ao tutor desta conversa.', precisa_atendente: true },
      { status: 403 },
    )
  }

  const tiposNoAgendamento = original.tipo_exame.split(',').map((t: string) => t.trim())
  const { data: configs, error: configsError } = await supabase
    .from('revisao_config')
    .select('*')
    .in('tipo_exame', tiposNoAgendamento)
    .eq('permite_revisao', true)
  if (configsError) {
    return NextResponse.json(
      { erro: true, mensagem: 'Falha ao consultar configuração de revisão. Tente novamente em instantes.' },
      { status: 500 },
    )
  }
  const escolha = escolherConfigRevisao(original.tipo_exame, configs ?? [], tipo_exame_revisao)
  if (!escolha.ok) {
    return NextResponse.json(
      { error: escolha.erro, precisa_atendente: true },
      { status: 422 },
    )
  }
  const config = escolha.config

  // Limite por exame revisado: revisar a ultra não consome a revisão do outro exame.
  const { data: revisoesExistentes, error: revisoesError } = await supabase
    .from('agendamentos')
    .select('tipo_exame')
    .eq('agendamento_original_id', agendamento_original_id)
    .eq('is_revisao', true)
    .in('status', ['agendado', 'em atendimento', 'concluído'])
  if (revisoesError) {
    return NextResponse.json(
      { erro: true, mensagem: 'Falha ao consultar revisões existentes. Tente novamente em instantes.' },
      { status: 500 },
    )
  }
  const revisoesAtivas = contarRevisoesDoTipo(revisoesExistentes ?? [], config.tipo_exame)

  const eleg = calcularElegibilidadeRevisao(original.data_hora, config, revisoesAtivas)
  if (!eleg.prazo_ok) {
    return NextResponse.json({
      error: `Prazo de revisão expirado em ${eleg.prazo_limite.toLocaleDateString('pt-BR')}.`,
      precisa_atendente: true,
    }, { status: 422 })
  }
  if (!eleg.limite_ok) {
    return NextResponse.json({
      error: `Limite de revisões já atingido para este agendamento (máx. ${config.max_revisoes}).`,
      precisa_atendente: true,
    }, { status: 422 })
  }

  // A revisão precisa ACONTECER dentro do prazo, não só ser pedida dentro dele.
  // Dia do prazo-limite conta por inteiro (até 23:59).
  const fimPrazo = new Date(eleg.prazo_limite)
  fimPrazo.setHours(23, 59, 59, 999)
  if (new Date(data_hora) > fimPrazo) {
    return NextResponse.json({
      error: `A revisão precisa ser realizada até ${eleg.prazo_limite.toLocaleDateString('pt-BR')} (${config.prazo_dias} dias após o exame original). Escolha uma data até lá.`,
    }, { status: 422 })
  }

  const [{ data: feriadosRows }, { data: horarioRows }] = await Promise.all([
    supabase.from('feriados').select('data'),
    supabase.from('system_config').select('key, value').in('key', ['horario_especial_inicio', 'horario_especial_fim']),
  ])
  const dbFeriados = (feriadosRows ?? []).map((f: { data: string }) => f.data)
  const y = new Date().getFullYear()
  const gerados = [y - 1, y, y + 1, y + 2].flatMap(gerarFeriadosPorAno).map(f => f.data)
  const feriados = Array.from(new Set([...dbFeriados, ...gerados]))
  const horarioMap = Object.fromEntries((horarioRows ?? []).map(r => [r.key, r.value]))
  const horarioInicio = horarioMap['horario_especial_inicio'] ?? '08:00'
  const horarioFim = horarioMap['horario_especial_fim'] ?? '17:00'
  // Duração só do exame revisado (o original pode somar vários exames).
  const duracao = await duracaoDoTipo(config.tipo_exame)

  // Horário especial (fim de semana, feriado ou fora do comercial) agora
  // exige atendente — a equipe nem sempre está disponível nesses horários,
  // então a IA não fecha a revisão sozinha (pedido da Andreza/Luciana,
  // 15/09/2026). Mesma fonte de verdade usada em horarios-livres/agendar.
  const [dataRevisao, horaRevisaoRaw] = String(data_hora).split('T')
  const horaRevisao = (horaRevisaoRaw ?? '').slice(0, 5)
  if (isHorarioEspecial(horaRevisao, duracao, dataRevisao, feriados, horarioFim, horarioInicio)) {
    return NextResponse.json({
      error: 'precisa_atendente',
      mensagem: 'Horário especial (fim de semana, feriado ou fora do horário comercial) precisa ser confirmado por um atendente — a equipe nem sempre está disponível nesses horários. Use transferir_humano.',
    }, { status: 422 })
  }

  // Mesma semântica do painel admin (/api/revisoes): conta o horário de INÍCIO.
  const originalComercial = dentroJanelaComercial(original.data_hora, horarioInicio, horarioFim, feriados)
  const revisaoComercial = dentroJanelaComercial(data_hora, horarioInicio, horarioFim, feriados)

  if (originalComercial && !revisaoComercial) {
    return NextResponse.json({
      error: `Revisões de exames feitos em horário comercial só podem ser agendadas em horário comercial (${horarioInicio}–${horarioFim}, seg–sex).`,
      precisa_atendente: true,
    }, { status: 422 })
  }

  // Horário ocupado: o `agendar` já recusava; a revisão não — a IA marcou em cima
  // de outro agendamento sem consultar horarios_livres (caso Ivanilza, 08/10/2026).
  const conflito = await verificarConflito(data_hora, duracao)
  if (conflito) {
    return NextResponse.json(
      { error: 'Já existe um agendamento neste horário.', conflito_id: conflito },
      { status: 409 },
    )
  }

  let valorTotal = 0
  if (config.gera_laudo) {
    valorTotal = revisaoComercial ? Number(config.valor_horario_comercial) : Number(config.valor_fora_comercial)
  } else if (laudoSolicitado) {
    valorTotal = Number(config.valor_laudo_extra)
  }

  // Blindagem contra veterinario_id alucinado pela IA (id inexistente → FK 500).
  // Se não existir, cai no vet do exame original.
  let vetIdValido: number | null = original.veterinario_id ?? null
  if (veterinario_id) {
    const { data: vetRow } = await supabase
      .from('veterinarios').select('id').eq('id', Number(veterinario_id)).maybeSingle()
    if (vetRow) vetIdValido = Number(veterinario_id)
    else console.warn(`[agente/agendar-revisao] veterinario_id ${veterinario_id} inexistente — usando o do exame original`)
  }

  const { data: revisao, error: errRev } = await supabase
    .from('agendamentos')
    .insert({
      tutor_id: original.tutor_id,
      pet_id: original.pet_id,
      tipo_exame: config.tipo_exame,
      data_hora,
      duracao_minutos: duracao,
      valor: valorTotal > 0 ? valorTotal : null,
      forma_pagamento: valorTotal > 0 ? (forma_pagamento || 'a confirmar') : 'gratuito',
      status: 'pendente',
      status_pagamento: valorTotal > 0 ? 'pendente' : 'gratuito',
      system_user_id: process.env.AGENT_USER_ID ? Number(process.env.AGENT_USER_ID) : null,
      veterinario_id: vetIdValido,
      observacoes: observacoes ?? null,
      is_revisao: true,
      agendamento_original_id,
      laudo_revisao_solicitado: config.gera_laudo || laudoSolicitado,
      origem: 'agente',
    })
    .select('id')
    .single()

  if (errRev) return NextResponse.json({ error: errRev.message }, { status: 500 })

  try {
    await supabase.from('notificacoes').insert({
      telefone: telDono,
      nome_tutor: tutorOriginal?.nome ?? null,
      motivo: 'agendamento',
      tipo_evento: 'agendamento',
      mensagem_cliente: `Revisão de ${config.tipo_exame}${valorTotal === 0 ? ' (gratuita)' : ''} • via assistente (WhatsApp)`,
      agendamento_id: revisao.id,
    })
  } catch {
    /* notificação é best-effort — não derruba a revisão criada */
  }

  const laudoIncluido = config.gera_laudo || laudoSolicitado

  return NextResponse.json({
    agendamento_id: revisao.id,
    valor_total: valorTotal,
    gratuito: valorTotal === 0,
    laudo_incluido: laudoIncluido,
    // Nudge lido pela IA na hora de confirmar: informa que a gratuita não gera
    // laudo e, se o cliente quiser o laudo, escala (preço/cobrança são do humano).
    ...(laudoIncluido ? {} : {
      aviso_cliente:
        'Ao confirmar, avise o cliente (sem oferecer ativamente): esta revisão gratuita NÃO inclui laudo escrito. Se ele quiser um laudo da revisão, há um custo à parte — nesse caso NÃO tente cobrar nem recriar você mesma, use transferir_humano (motivo pergunta_tecnica) para um atendente organizar o laudo e o pagamento.',
    }),
  }, { status: 201 })
}
