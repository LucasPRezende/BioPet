import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { clinicaQueRecebeComissao } from '@/lib/comissao-exame'
import { carregarComissoes } from '@/lib/comissao-exame-db'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { sendWhatsAppText } from '@/lib/evolution'
import {
  normalizeTelefone,
  verificarConflito,
  upsertTutor,
  insertExames,
  insertBioquimica,
  insertTestesRapidos,
  insertPcrs,
  precificarExames,
  resolverComissoes,
  type ExameInput,
  type BioquimicaInput,
  type TesteRapidoInput,
  type PcrInput,
} from '@/lib/agendamento-helpers'
import { formaEfetiva } from '@/lib/pricing'
import { ehGratuito, ERRO_GRATUIDADE } from '@/lib/gratuidade'

const DIAS_PT = ['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado']

function formatDataHora(isoStr: string): string {
  const [datePart, timePart = '00:00'] = isoStr.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute]     = timePart.split(':').map(Number)
  const d = new Date(year, month - 1, day, hour, minute)
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const minStr = minute > 0 ? `:${String(minute).padStart(2, '0')}` : ''
  return `${DIAS_PT[d.getDay()]}, ${dd}/${mm} às ${hh}h${minStr}`
}

async function getClinicaSession() {
  const token = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!token) return null
  return parseClinicaSession(token)
}

// ── GET ───────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const session = await getClinicaSession()
  if (!session) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const status = request.nextUrl.searchParams.get('status')

  let query = supabase
    .from('agendamentos')
    .select('id, tipo_exame, data_hora, status, observacoes, criado_em, veterinario_id, tutores(id, nome, telefone), pets(id, nome, especie, raca)')
    .eq('clinica_id', session.clinicaId)
    .order('data_hora', { ascending: false })

  if (status) query = query.eq('status', status)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ agendamentos: data ?? [] })
}

// ── POST ──────────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const session = await getClinicaSession()
  if (!session) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const {
    telefone, tutor_nome, cpf,
    pet_id, pet_nome, pet_especie, pet_raca,
    exames,                     // [{ tipo_exame, duracao_minutos, valor, horario_especial }]
    tipo_exame,                 // fallback single-exam
    data_hora, duracao_minutos,
    veterinario_id, observacoes,
    sedacao_necessaria, pet_internado,
    pagamento_responsavel, forma_pagamento, entrega_pagamento,
    valor,
    bioquimica_selecionados,    // [{ bioquimica_exame_id, valor_pix, valor_cartao }]
    testes_rapidos_selecionados, // [{ teste_rapido_id, valor_pix, valor_cartao }]
    pcr_selecionados,            // [{ pcr_id, valor_pix, valor_cartao }]
  } = body ?? {}

  // Suporte a multi-exame (exames[]) e single (tipo_exame)
  const examesArr: ExameInput[] =
    Array.isArray(exames) && exames.length > 0
      ? exames
      : tipo_exame
      ? [{ tipo_exame, duracao_minutos: duracao_minutos ?? 30, valor: valor ?? 0, horario_especial: false }]
      : []

  if (!telefone || examesArr.length === 0 || !data_hora) {
    return NextResponse.json({ error: 'Campos obrigatórios: telefone, exames, data_hora.' }, { status: 400 })
  }
  if (!pet_id && !pet_nome) {
    return NextResponse.json({ error: 'Informe o pet (pet_id ou pet_nome).' }, { status: 400 })
  }
  // Clínica nunca é admin: gratuidade só pela equipe BioPet.
  if (ehGratuito(forma_pagamento)) {
    return NextResponse.json({ error: ERRO_GRATUIDADE }, { status: 403 })
  }

  // Verifica permissão de cada exame
  for (const ex of examesArr) {
    const { data: permCheck } = await supabase
      .from('clinica_exames_permitidos')
      .select('id')
      .eq('clinica_id', session.clinicaId)
      .eq('tipo_exame', ex.tipo_exame)
      .maybeSingle()
    if (!permCheck) {
      return NextResponse.json({ error: `Exame "${ex.tipo_exame}" não disponível para sua clínica.` }, { status: 403 })
    }
  }

  const { data: clinica } = await supabase
    .from('clinicas')
    .select('nome, telefone')
    .eq('id', session.clinicaId)
    .single()

  const telNorm = normalizeTelefone(telefone)

  // 1. Busca ou cria tutor
  let tutorId: number
  try {
    tutorId = await upsertTutor(telNorm, tutor_nome, cpf ?? undefined)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao processar tutor.' }, { status: 500 })
  }

  // 2. Busca ou cria pet
  let petIdFinal: number
  let petNomeFinal: string

  if (pet_id) {
    const { data: petExist } = await supabase
      .from('pets')
      .select('id, nome')
      .eq('id', pet_id)
      .eq('tutor_id', tutorId)
      .single()
    if (!petExist) return NextResponse.json({ error: 'Pet não encontrado.' }, { status: 404 })
    petIdFinal   = petExist.id
    petNomeFinal = petExist.nome
  } else {
    const { data: novoPet, error: errPet } = await supabase
      .from('pets')
      .insert({ tutor_id: tutorId, nome: pet_nome, especie: pet_especie ?? null, raca: pet_raca ?? null })
      .select('id, nome')
      .single()
    if (errPet) return NextResponse.json({ error: errPet.message }, { status: 500 })
    petIdFinal   = novoPet.id
    petNomeFinal = novoPet.nome
  }

  // 3. Verifica conflito de horário
  const totalDuracao = examesArr.reduce((sum, e) => sum + e.duracao_minutos, 0)
  const conflito = await verificarConflito(data_hora, totalDuracao)
  if (conflito) {
    return NextResponse.json({ error: 'Já existe um agendamento neste horário.' }, { status: 409 })
  }

  // 4. Recalcula os preços no backend (fonte de verdade) e cria o agendamento
  // A comissão de cada item vem do catálogo no banco, nunca do corpo da requisição.
  const { bio: bioPayload, testes: testePayload, pcrs: pcrPayload } = await resolverComissoes(
    Array.isArray(bioquimica_selecionados) ? bioquimica_selecionados as BioquimicaInput[] : [],
    Array.isArray(testes_rapidos_selecionados) ? testes_rapidos_selecionados as TesteRapidoInput[] : [],
    { gratuito: (forma_pagamento ?? '').toLowerCase() === 'gratuito',
      pcrs: Array.isArray(pcr_selecionados) ? pcr_selecionados as PcrInput[] : [] },
  )
  const examesPrecificados = await precificarExames(examesArr, {
    forma:           formaEfetiva(pagamento_responsavel, forma_pagamento),
    gratuito:        (forma_pagamento ?? '').toLowerCase() === 'gratuito',
    bio:             bioPayload,
    testesRapidos:   testePayload,
    pcrs:            pcrPayload,
    dataHora:        data_hora,
    encaixe:         false,
    pagamentoClinica: pagamento_responsavel === 'clinica',
  })
  const tipoExameLabel = examesPrecificados.map(e => e.tipo_exame).join(', ')
  const valorTotal     = examesPrecificados.reduce((sum, e) => sum + (e.valor ?? 0), 0)

  // Exame que gera comissão para a clínica (Teste Rápido, Bioquímica,
  // Hemograma...): se a BioPet recebe direto do tutor, a comissão ainda é
  // devida a esta clínica (automático, sem precisar escolher — é a mesma
  // clínica que está logada).
  const comissaoClinicaId = clinicaQueRecebeComissao({
    tipos:                examesArr.map(e => e.tipo_exame),
    pagamentoResponsavel: pagamento_responsavel,
    clinicaId:            session.clinicaId,
    tabela:               await carregarComissoes(),
  })

  const { data: agendamento, error: errAg } = await supabase
    .from('agendamentos')
    .insert({
      tutor_id:              tutorId,
      pet_id:                petIdFinal,
      tipo_exame:            tipoExameLabel,
      data_hora,
      duracao_minutos:       totalDuracao,
      valor:                 valorTotal > 0 ? valorTotal : null,
      forma_pagamento:       forma_pagamento ?? 'a confirmar',
      entrega_pagamento:     entrega_pagamento ?? 'link',
      veterinario_id:        veterinario_id ? Number(veterinario_id) : null,
      observacoes:           observacoes ?? null,
      sedacao_necessaria:    sedacao_necessaria ?? false,
      pet_internado:         pet_internado ?? false,
      pagamento_responsavel: pagamento_responsavel ?? 'tutor',
      status:                'pendente',
      origem:                'clinica',
      clinica_id:            session.clinicaId,
      comissao_clinica_id:   comissaoClinicaId,
      status_pagamento:      'pendente',
    })
    .select('id')
    .single()

  if (errAg) return NextResponse.json({ error: errAg.message }, { status: 500 })

  // 5. Insere exames (já precificados pelo backend) e sub-exames de bioquímica
  await insertExames(agendamento.id, examesPrecificados)
  await insertBioquimica(agendamento.id, bioPayload)
  await insertTestesRapidos(agendamento.id, testePayload)
  await insertPcrs(agendamento.id, pcrPayload)

  // 6. Nome do vet
  let vetNome = 'Não informado'
  if (veterinario_id) {
    const { data: vet } = await supabase.from('veterinarios').select('nome').eq('id', veterinario_id).single()
    if (vet) vetNome = vet.nome
  }

  // 7. Notificação
  const mensagem = [
    `📋 Nova solicitação de agendamento`,
    `Clínica: ${clinica?.nome ?? 'Clínica parceira'}`,
    `Pet: ${petNomeFinal}`,
    `Resp. Legal: ${tutor_nome ?? 'Desconhecido'} — ${telNorm}`,
    `Exame(s): ${tipoExameLabel}`,
    `Data/Hora: ${formatDataHora(data_hora)}`,
    `Vet responsável: ${vetNome}`,
    sedacao_necessaria ? '⚠️ Sedação necessária' : null,
    pet_internado      ? '🏥 Pet internado na clínica' : null,
    `Pag. responsável: ${pagamento_responsavel === 'clinica' ? 'Clínica' : 'Tutor (link MP)'}`,
    `Acesse o painel para confirmar.`,
  ].filter(Boolean).join('\n')

  await supabase.from('notificacoes').insert({
    telefone:       telNorm,
    nome_tutor:     tutor_nome ?? null,
    motivo:         'agendamento_clinica',
    tipo_evento:    'agendamento_clinica',
    agendamento_id: agendamento.id,
  })

  const admins = [process.env.ADMIN_WHATSAPP_1, process.env.ADMIN_WHATSAPP_2].filter(Boolean) as string[]
  await Promise.all(admins.map(num => sendWhatsAppText(num, mensagem)))

  return NextResponse.json({ sucesso: true, agendamento_id: agendamento.id }, { status: 201 })
}
