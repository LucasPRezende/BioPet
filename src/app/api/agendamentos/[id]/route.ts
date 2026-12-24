import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { ehAgrupador, num } from '@/lib/comissao-exame'
import { carregarComissoes } from '@/lib/comissao-exame-db'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { sendWhatsAppText } from '@/lib/evolution'
import { recalcularTotal, reprecificarAgendamento, reconciliarLinkPagamento, encerrarLinkPagamento, mesmaDataHoraAgendamento, type EstadoPagamento } from '@/lib/agendamento-helpers'
import { normalizeTelefone } from '@/lib/telefone'

const DIAS_PT = ['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado']
function formatDT(isoStr: string): string {
  const [datePart, timePart = '00:00'] = isoStr.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute]     = timePart.split(':').map(Number)
  const d  = new Date(year, month - 1, day, hour, minute)
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const mn = minute > 0 ? `:${String(minute).padStart(2, '0')}` : ''
  return `${DIAS_PT[d.getDay()]}, ${dd}/${mm} às ${hh}h${mn}`
}

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })

  const { data, error } = await supabase
    .from('agendamentos')
    .select('*, tutores(id, nome, telefone), pets(id, nome, especie, raca, sexo, data_nascimento), laudos(id, token, tipo_exame), agendamento_exames(tipo_exame, valor, desconto, duracao_minutos, descricao), agendamento_testes_rapidos(id, teste_rapido_id, testes_rapidos(nome)), agendamento_pcr(id, pcr_id, exames_pcr(nome))')
    .eq('id', Number(params.id))
    .single()

  if (error || !data) return NextResponse.json({ error: 'Não encontrado.' }, { status: 404 })

  // Isolamento para operador comum (mesma regra de GET /api/agendamentos):
  // só pode ler agendamentos criados por ele ou dos tipos de exame liberados em `permissoes.laudos_exames`.
  if (session.role !== 'admin' && Number(data.system_user_id) !== Number(session.userId)) {
    const { data: userRow } = await supabase
      .from('system_users')
      .select('permissoes')
      .eq('id', session.userId)
      .maybeSingle()

    const laudosExames = ((userRow?.permissoes as { laudos_exames?: string[] } | null)?.laudos_exames ?? [])
      .filter(Boolean)

    const agExames = (data.agendamento_exames as { tipo_exame: string }[] | null) ?? []
    const temExamePermitido = laudosExames.length > 0 && (
      agExames.some(e => laudosExames.includes(e.tipo_exame)) ||
      laudosExames.some(t => String(data.tipo_exame ?? '').toLowerCase().includes(t.toLowerCase()))
    )

    if (!temExamePermitido) {
      return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })
    }
  }

  return NextResponse.json(data)
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })
  if (session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const body = await request.json().catch(() => null)
  const {
    status, observacoes, valor, forma_pagamento,
    data_hora, entrega_pagamento, pagamento_responsavel,
    sedacao_necessaria, pet_internado, veterinario_id,
    status_pagamento, agendamento_exames_update,
    exames_remover, exames_adicionar, laudo_dispensado,
    notificar, comissao_clinica_id,
  } = body ?? {}

  const STATUSES = ['pendente', 'agendado', 'em atendimento', 'concluído', 'cancelado', 'faltou']

  const update: Record<string, unknown> = {}
  if (status !== undefined) {
    if (!STATUSES.includes(status)) return NextResponse.json({ error: 'Status inválido.' }, { status: 400 })
    update.status = status
  }
  if (observacoes          !== undefined) update.observacoes          = observacoes
  if (valor                !== undefined) update.valor                = valor
  if (forma_pagamento      !== undefined) update.forma_pagamento      = forma_pagamento
  if (data_hora            !== undefined) update.data_hora            = data_hora
  if (entrega_pagamento    !== undefined) update.entrega_pagamento    = entrega_pagamento
  if (pagamento_responsavel !== undefined) update.pagamento_responsavel = pagamento_responsavel
  if (sedacao_necessaria   !== undefined) update.sedacao_necessaria   = sedacao_necessaria
  if (pet_internado        !== undefined) update.pet_internado        = pet_internado
  if (veterinario_id       !== undefined) update.veterinario_id       = veterinario_id === '' ? null : Number(veterinario_id)
  if (status_pagamento     !== undefined) update.status_pagamento     = status_pagamento
  if (laudo_dispensado     !== undefined) update.laudo_dispensado     = laudo_dispensado
  if (comissao_clinica_id  !== undefined) update.comissao_clinica_id  = comissao_clinica_id ? Number(comissao_clinica_id) : null

  // Estado ANTES da edição — usado tanto para reconciliar o link de pagamento quanto
  // para só disparar WhatsApp de remarcação se `data_hora` realmente mudou.
  const { data: antesPag } = await supabase
    .from('agendamentos')
    .select('data_hora, forma_pagamento, entrega_pagamento, pagamento_responsavel, valor, status_pagamento, mp_preference_id, mp_init_point, pix_token')
    .eq('id', Number(params.id))
    .single()

  const hasExameChanges =
    (Array.isArray(exames_remover)  && exames_remover.length  > 0) ||
    (Array.isArray(exames_adicionar) && exames_adicionar.length > 0)

  if (Object.keys(update).length === 0 && !agendamento_exames_update && !hasExameChanges) {
    return NextResponse.json({ error: 'Nenhum campo para atualizar.' }, { status: 400 })
  }

  if (Object.keys(update).length > 0) {
    const { data, error } = await supabase
      .from('agendamentos')
      .update(update)
      .eq('id', Number(params.id))
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  if (Array.isArray(agendamento_exames_update) && agendamento_exames_update.length > 0) {
    for (const ex of agendamento_exames_update as { tipo_exame: string; valor: number | null; desconto?: number }[]) {
      await supabase
        .from('agendamento_exames')
        .update({ valor: ex.valor, desconto: Number(ex.desconto ?? 0) })
        .eq('agendamento_id', Number(params.id))
        .eq('tipo_exame', ex.tipo_exame)
    }
  }

  if (Array.isArray(exames_remover) && exames_remover.length > 0) {
    await supabase
      .from('agendamento_exames')
      .delete()
      .eq('agendamento_id', Number(params.id))
      .in('tipo_exame', exames_remover as string[])
  }

  if (Array.isArray(exames_adicionar) && exames_adicionar.length > 0) {
    const novos = exames_adicionar as { tipo_exame: string; duracao_minutos: number; valor: number | null; desconto?: number }[]
    // Comissão da clínica vem da tabela de Preços, nunca do cliente.
    const tabela = await carregarComissoes()
    const gratuito = String(forma_pagamento ?? antesPag?.forma_pagamento ?? '').toLowerCase() === 'gratuito'
    await supabase
      .from('agendamento_exames')
      .insert(novos.map(e => ({
        agendamento_id:   Number(params.id),
        tipo_exame:       e.tipo_exame,
        duracao_minutos:  e.duracao_minutos,
        valor:            e.valor,
        desconto:         Number(e.desconto ?? 0),
        horario_especial: false,
        comissao_clinica: gratuito || ehAgrupador(e.tipo_exame)
          ? 0
          : num(tabela.find(c => c.tipo_exame === e.tipo_exame)?.comissao_clinica),
      })))
  }

  if (hasExameChanges) {
    const { data: restantes } = await supabase
      .from('agendamento_exames')
      .select('tipo_exame, duracao_minutos')
      .eq('agendamento_id', Number(params.id))

    const novaDuracao   = (restantes ?? []).reduce((s, e) => s + (e.duracao_minutos ?? 0), 0)
    const novoTipoExame = (restantes ?? []).map(e => e.tipo_exame).join(', ')

    await supabase
      .from('agendamentos')
      .update({ duracao_minutos: novaDuracao, tipo_exame: novoTipoExame })
      .eq('id', Number(params.id))
  }

  // Backend é a fonte de verdade do total: re-deriva agendamentos.valor das partes
  // sempre que os exames mudaram nesta requisição (respeita gratuidade). Sobrepõe o
  // `valor` que o cliente possa ter enviado.
  const examesMudaram =
    (Array.isArray(agendamento_exames_update) && agendamento_exames_update.length > 0) || hasExameChanges
  // Preço também depende da data (horário especial), da forma e de quem paga:
  // qualquer uma dessas mudanças recalcula os exames pela tabela, ignorando o
  // valor que a tela mandou (só o desconto vale). Revisão mantém o valor gravado.
  const precoPodeMudar =
    examesMudaram || data_hora !== undefined || forma_pagamento !== undefined || pagamento_responsavel !== undefined
  if (precoPodeMudar) {
    const total = await reprecificarAgendamento(Number(params.id))
    if (total === null && examesMudaram) await recalcularTotal(Number(params.id))
  }

  // Reconcilia o link de pagamento com o estado final, quando algo de pagamento
  // mudou (forma, entrega, responsável ou valor). Respeita "já pago" e é best-effort.
  if (antesPag) {
    const { data: depoisPag } = await supabase
      .from('agendamentos')
      .select('forma_pagamento, entrega_pagamento, pagamento_responsavel, valor, status_pagamento, mp_preference_id, mp_init_point, pix_token')
      .eq('id', Number(params.id))
      .single()

    const a = antesPag as EstadoPagamento
    const d = (depoisPag ?? antesPag) as EstadoPagamento
    const mudouPagamento =
      (a.forma_pagamento ?? '')       !== (d.forma_pagamento ?? '') ||
      (a.entrega_pagamento ?? '')     !== (d.entrega_pagamento ?? '') ||
      (a.pagamento_responsavel ?? '') !== (d.pagamento_responsavel ?? '') ||
      Math.abs(Number(a.valor ?? 0) - Number(d.valor ?? 0)) > 0.01

    if (mudouPagamento) await reconciliarLinkPagamento(Number(params.id), a, d)
  }

  if (status === 'cancelado' || status === 'faltou') await encerrarLinkPagamento(Number(params.id))

  // Notifica tutor SOMENTE quando data/hora realmente mudou — a menos que o admin peça silêncio
  const dataHoraMudou =
    data_hora !== undefined &&
    !mesmaDataHoraAgendamento((antesPag as { data_hora?: string | null } | null)?.data_hora, data_hora)
  if (dataHoraMudou && notificar !== false) {
    const { data: ag } = await supabase
      .from('agendamentos')
      .select('tipo_exame, data_hora, valor, tutores(nome, telefone), pets(nome)')
      .eq('id', Number(params.id))
      .single()

    const tutor = ag ? (Array.isArray(ag.tutores) ? ag.tutores[0] : ag.tutores as { nome: string | null; telefone: string } | null) : null
    const pet   = ag ? (Array.isArray(ag.pets)    ? ag.pets[0]    : ag.pets    as { nome: string } | null) : null
    const valorFmt = ag?.valor != null && Number(ag.valor) > 0
      ? Number(ag.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
      : null

    if (tutor?.telefone) {
      const digits = tutor.telefone.replace(/\D/g, '')
      const tel    = normalizeTelefone(digits)
      await sendWhatsAppText(tel, [
        `📅 *Seu agendamento foi remarcado!*`,
        ``,
        `🐾 Pet: ${pet?.nome ?? '—'}`,
        `  💉 ${ag!.tipo_exame}`,
        `📅 Nova data: ${formatDT(ag!.data_hora)}`,
        ...(valorFmt ? [`💰 Total: ${valorFmt}`] : []),
        `📍 BioPet - Volta Redonda`,
        ``,
        `Dúvidas? É só chamar! 🐾`,
      ].join('\n'))
    }
  }

  return NextResponse.json({ ok: true })
}
