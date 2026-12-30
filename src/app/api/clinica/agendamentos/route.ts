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
  resolverDuracoesExames,
  CatalogoInvalidoError,
  type ExameInput,
  type BioquimicaInput,
  type TesteRapidoInput,
  type PcrInput,
} from '@/lib/agendamento-helpers'
import { formaEfetiva } from '@/lib/pricing'
import { ehGratuito, ERRO_GRATUIDADE } from '@/lib/gratuidade'
import { formatDataHoraMsg } from '@/lib/cancelamento-clinica'
import { dataHoraValida } from '@/lib/grade-horarios'

// O que o formulário do portal envia. Texto livre aqui mudava o preço ou tirava
// o agendamento do extrato da clínica.
const FORMAS       = ['pix', 'cartao', 'a confirmar']
const RESPONSAVEIS = ['tutor', 'clinica']
const ENTREGAS     = ['link', 'presencial']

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
    pet_pelagem, pet_nascimento, pet_sexo, pet_castrado, pet_temperamento,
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
  if (!dataHoraValida(data_hora)) {
    return NextResponse.json({ error: 'Data ou horário inválido.' }, { status: 400 })
  }
  // Clínica nunca é admin: gratuidade e desconto são exclusivos da equipe BioPet.
  if (ehGratuito(forma_pagamento)) {
    return NextResponse.json({ error: ERRO_GRATUIDADE }, { status: 403 })
  }
  if (examesArr.some(e => Number(e.desconto ?? 0) !== 0)) {
    return NextResponse.json({ error: 'Clínicas parceiras não podem aplicar desconto.' }, { status: 403 })
  }

  if (
    (forma_pagamento != null && !FORMAS.includes(forma_pagamento)) ||
    (pagamento_responsavel != null && !RESPONSAVEIS.includes(pagamento_responsavel)) ||
    (entrega_pagamento != null && !ENTREGAS.includes(entrega_pagamento))
  ) {
    return NextResponse.json({ error: 'Forma de pagamento inválida.' }, { status: 400 })
  }

  // Sub-exame só entra com a linha do seu grupo: sozinho ficava gravado sem
  // cobrança e sem checar permissão, mas gerando comissão para a clínica.
  const pediu     = (tipo: string) => examesArr.some(e => e.tipo_exame === tipo)
  const bioRaw    = pediu('Bioquímica') && Array.isArray(bioquimica_selecionados) ? bioquimica_selecionados as BioquimicaInput[] : []
  const testesRaw = pediu('Teste Rápido') && Array.isArray(testes_rapidos_selecionados) ? testes_rapidos_selecionados as TesteRapidoInput[] : []
  const pcrsRaw   = pediu('PCR') && Array.isArray(pcr_selecionados) ? pcr_selecionados as PcrInput[] : []

  if (pediu('Bioquímica') && bioRaw.length === 0) {
    return NextResponse.json({ error: 'Selecione ao menos um sub-exame de Bioquímica.' }, { status: 400 })
  }
  if (pediu('Teste Rápido') && testesRaw.length === 0) {
    return NextResponse.json({ error: 'Selecione ao menos um Teste Rápido.' }, { status: 400 })
  }
  if (pediu('PCR') && pcrsRaw.length === 0) {
    return NextResponse.json({ error: 'Selecione ao menos um PCR.' }, { status: 400 })
  }

  // Verifica permissão de todos os exames solicitados em uma única consulta
  const tiposUnicos = Array.from(new Set(examesArr.map(e => e.tipo_exame)))
  const { data: permRows, error: errPerm } = await supabase
    .from('clinica_exames_permitidos')
    .select('tipo_exame, clinica_id')
    .eq('clinica_id', session.clinicaId)
    .in('tipo_exame', tiposUnicos)
  if (errPerm) return NextResponse.json({ error: errPerm.message }, { status: 500 })

  const permitidos = new Set(
    (permRows ?? [])
      .filter((r: { tipo_exame: string; clinica_id?: number }) => r.clinica_id == null || Number(r.clinica_id) === Number(session.clinicaId))
      .map((r: { tipo_exame: string }) => r.tipo_exame),
  )
  for (const ex of examesArr) {
    if (!permitidos.has(ex.tipo_exame)) {
      return NextResponse.json({ error: `Exame "${ex.tipo_exame}" não disponível para sua clínica.` }, { status: 403 })
    }
  }

  // Permissão pode sobrar de um exame desativado ou apagado, e sem cadastro o
  // preço cairia no valor enviado pela clínica.
  const { data: ativosRows, error: errAtivos } = await supabase
    .from('comissoes_exame')
    .select('tipo_exame')
    .in('tipo_exame', tiposUnicos)
    .eq('ativo', true)
  if (errAtivos) return NextResponse.json({ error: errAtivos.message }, { status: 500 })
  const ativos  = new Set((ativosRows ?? []).map(r => r.tipo_exame as string))
  const inativo = tiposUnicos.find(t => !ativos.has(t))
  if (inativo) {
    return NextResponse.json({ error: `Exame "${inativo}" não está disponível no momento.` }, { status: 400 })
  }

  // Valida posse do veterinário antes de gravar qualquer registro (fecha IDOR de referência)
  let vetIdFinal: number | null = null
  let vetNome = 'Não informado'
  if (veterinario_id !== undefined && veterinario_id !== null && veterinario_id !== '') {
    const vetNum = Number(veterinario_id)
    if (!Number.isInteger(vetNum) || vetNum <= 0) {
      return NextResponse.json({ error: 'Veterinário inválido.' }, { status: 400 })
    }
    const { data: vet, error: errVet } = await supabase
      .from('veterinarios')
      .select('id, nome, clinica_id')
      .eq('id', vetNum)
      .eq('clinica_id', session.clinicaId)
      .maybeSingle()
    if (errVet) return NextResponse.json({ error: errVet.message }, { status: 500 })
    if (!vet || Number(vet.clinica_id) !== Number(session.clinicaId)) {
      return NextResponse.json({ error: 'Veterinário não pertence à sua clínica.' }, { status: 403 })
    }
    vetIdFinal = vet.id
    vetNome    = vet.nome
  }

  // Resolve catálogo de sub-exames e durações oficiais ANTES de criar tutor/pet ou checar conflito.
  // Preço e comissão de cada item vêm do catálogo no banco, nunca do corpo da requisição.
  let bioPayload: BioquimicaInput[]
  let testePayload: TesteRapidoInput[]
  let pcrPayload: PcrInput[]
  let examesComDuracao: ExameInput[]
  try {
    const resolvidos = await resolverComissoes(bioRaw, testesRaw, {
      pcrs: pcrsRaw, validarExistencia: true, exigirAtivo: true,
    })
    bioPayload       = resolvidos.bio
    testePayload     = resolvidos.testes
    pcrPayload       = resolvidos.pcrs
    examesComDuracao = await resolverDuracoesExames(examesArr.map(e => ({ ...e, desconto: 0 })))
  } catch (e) {
    if (e instanceof CatalogoInvalidoError) {
      return NextResponse.json({ error: e.message }, { status: 400 })
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao validar exames.' }, { status: 500 })
  }

  // Verifica conflito de horário usando a duração oficial da tabela (nunca a do cliente)
  const totalDuracao = examesComDuracao.reduce((sum, e) => sum + e.duracao_minutos, 0)
  let conflito: number | null
  try {
    conflito = await verificarConflito(data_hora, totalDuracao)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao verificar disponibilidade.' }, { status: 500 })
  }
  if (conflito) {
    return NextResponse.json({ error: 'Já existe um agendamento neste horário.' }, { status: 409 })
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
      .insert({
        tutor_id:        tutorId,
        nome:            pet_nome,
        especie:         pet_especie      || null,
        raca:            pet_raca         || null,
        pelagem:         pet_pelagem      || null,
        data_nascimento: pet_nascimento   || null,
        sexo:            pet_sexo         || null,
        castrado:        pet_castrado === true,
        temperamento:    pet_temperamento || null,
      })
      .select('id, nome')
      .single()
    if (errPet) return NextResponse.json({ error: errPet.message }, { status: 500 })
    petIdFinal   = novoPet.id
    petNomeFinal = novoPet.nome
  }

  // 3. Recalcula os preços no backend (fonte de verdade) e cria o agendamento
  let examesPrecificados: ExameInput[]
  try {
    examesPrecificados = await precificarExames(examesComDuracao, {
      forma:            formaEfetiva(pagamento_responsavel, forma_pagamento),
      gratuito:         false,
      bio:              bioPayload,
      testesRapidos:    testePayload,
      pcrs:             pcrPayload,
      dataHora:         data_hora,
      encaixe:          false,
      pagamentoClinica: pagamento_responsavel === 'clinica',
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao precificar exames.' }, { status: 500 })
  }
  const tipoExameLabel = examesPrecificados.map(e => e.tipo_exame).join(', ')
  const valorTotal     = examesPrecificados.reduce((sum, e) => sum + (e.valor ?? 0), 0)

  // Exame que gera comissão para a clínica (Teste Rápido, Bioquímica,
  // Hemograma...): se a BioPet recebe direto do tutor, a comissão ainda é
  // devida a esta clínica (automático, sem precisar escolher — é a mesma
  // clínica que está logada).
  const comissaoClinicaId = clinicaQueRecebeComissao({
    tipos:                examesComDuracao.map(e => e.tipo_exame),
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
      veterinario_id:        vetIdFinal,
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

  // 4. Insere exames (já precificados pelo backend) e sub-exames (bioquímica/testes rápidos/PCR).
  // O nome do vet já foi resolvido na validação de posse, lá em cima.
  try {
    await insertExames(agendamento.id, examesPrecificados)
    await insertBioquimica(agendamento.id, bioPayload)
    await insertTestesRapidos(agendamento.id, testePayload)
    await insertPcrs(agendamento.id, pcrPayload)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao gravar itens do agendamento.' }, { status: 500 })
  }

  // 7. Notificação
  const mensagem = [
    `📋 Nova solicitação de agendamento`,
    `Clínica: ${clinica?.nome ?? 'Clínica parceira'}`,
    `Pet: ${petNomeFinal}`,
    `Resp. Legal: ${tutor_nome ?? 'Desconhecido'} — ${telNorm}`,
    `Exame(s): ${tipoExameLabel}`,
    `Data/Hora: ${formatDataHoraMsg(data_hora)}`,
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
