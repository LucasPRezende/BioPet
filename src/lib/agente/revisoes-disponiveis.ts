/**
 * Revisões gratuitas disponíveis para os pets de um tutor — usada tanto pela
 * tool identificar_tutor (/api/agente/contexto) quanto pelo webhook, que injeta
 * essas informações no prompt logo na PRIMEIRA mensagem da conversa para a IA
 * oferecer proativamente (sem depender dela decidir chamar identificar_tutor).
 */
import { supabase } from '@/lib/supabase'
import { normalizeTelefone } from '@/lib/telefone'
import { nomeParaIA } from './nome-seguro'
import { calcularElegibilidadeRevisao, dentroJanelaComercial } from '@/lib/revisao-elegibilidade'
import { gerarFeriadosPorAno } from '@/lib/feriados'
import { agoraLocalISO } from '@/lib/agendamento-helpers'
import { STATUS_MEUS_AGENDAMENTOS } from '@/lib/agente/janela-agendamentos'
import { configsElegiveis, contarRevisoesDoTipo } from '@/lib/revisao-tipos'

export interface RevisaoDisponivel {
  agendamento_original_id: number
  pet_nome: string | null
  tipo_exame: string
  data_original: string
  prazo_limite: string
  /** Quantos dias de validade a revisão tem a partir do exame original (ex.: 30). */
  prazo_dias: number
  pode_agendar: boolean
  /**
   * true quando o exame original foi em horário comercial: a revisão SÓ pode
   * ser agendada em horário comercial (mesma regra do /api/revisoes). Campo
   * booleano explícito (em vez de só a string) pra IA não precisar inferir
   * "null = sem restrição" — mesmo padrão do "especial" de horarios_livres.
   */
  horario_restrito: boolean
  /** Texto pronto pra avisar o cliente — só preenchido quando horario_restrito=true. */
  restricao_horario: string | null
}

/**
 * True se o exame já aconteceu. `data_hora` é NAIVE (horário de Brasília, sem
 * fuso) e o servidor roda em UTC: comparar com `new Date()` tratava um exame
 * das 9h30 como "passado" às 8h18 (Brasília = UTC-3), e a IA oferecia a revisão
 * grátis de um exame que ainda nem tinha acontecido (caso Ronan/Nina, 09/10).
 * Compara os dois no MESMO referencial (agoraLocalISO).
 */
export function exameJaAconteceu(dataHora: string, agoraISO: string = agoraLocalISO()): boolean {
  return new Date(dataHora) <= new Date(agoraISO)
}

export async function buscarRevisoesDisponiveis(petIds: number[]): Promise<RevisaoDisponivel[]> {
  if (petIds.length === 0) return []

  const { data: configs } = await supabase
    .from('revisao_config')
    .select('tipo_exame, prazo_dias, max_revisoes')
    .eq('permite_revisao', true)
  if ((configs ?? []).length === 0) return []
  const configsPermitidos = (configs ?? []).map(c => ({ ...c, permite_revisao: true as const }))

  const { data: ags } = await supabase
    .from('agendamentos')
    .select('id, tipo_exame, data_hora, duracao_minutos, status, pets(nome)')
    .in('pet_id', petIds)
    .eq('is_revisao', false)
    .order('data_hora', { ascending: false })
    .limit(20)

  // Não exige status 'concluído' — o laudo costuma sair depois do exame, e o
  // tutor pode querer marcar a revisão nesse meio-tempo. Só exclui o que não
  // aconteceu de fato (faltou/cancelado) ou ainda vai acontecer (data futura).
  const elegiveis = (ags ?? []).filter(ag =>
    configsElegiveis(ag.tipo_exame, configsPermitidos).length > 0 &&
    ag.status !== 'cancelado' && ag.status !== 'faltou' &&
    exameJaAconteceu(ag.data_hora),
  )
  if (elegiveis.length === 0) return []

  const agIds = elegiveis.map(a => a.id)
  const { data: revisoesAtivas } = await supabase
    .from('agendamentos')
    .select('agendamento_original_id, tipo_exame')
    .in('agendamento_original_id', agIds)
    .eq('is_revisao', true)
    .in('status', ['agendado', 'em atendimento', 'concluído', 'faltou'])

  // Revisões ativas por original, contadas por tipo de exame revisado.
  const revisoesPorOriginal: Record<number, { tipo_exame: string | null }[]> = {}
  for (const r of revisoesAtivas ?? []) {
    if (r.agendamento_original_id) (revisoesPorOriginal[r.agendamento_original_id] ??= []).push({ tipo_exame: r.tipo_exame })
  }

  // Janela comercial (feriados + expediente) para marcar a restrição de horário.
  const [{ data: feriadosRows }, { data: horarioRows }] = await Promise.all([
    supabase.from('feriados').select('data'),
    supabase.from('system_config').select('key, value').in('key', ['horario_especial_inicio', 'horario_especial_fim']),
  ])
  const y = new Date().getFullYear()
  const feriados = Array.from(new Set([
    ...(feriadosRows ?? []).map((f: { data: string }) => f.data),
    ...[y - 1, y, y + 1, y + 2].flatMap(gerarFeriadosPorAno).map(f => f.data),
  ]))
  const horarioMap = Object.fromEntries((horarioRows ?? []).map(r => [r.key, r.value]))
  const horarioInicio = horarioMap['horario_especial_inicio'] ?? '08:00'
  const horarioFim = horarioMap['horario_especial_fim'] ?? '17:00'

  // Um item por exame revisável: "Raio-X, Ultrassom" vira só o Ultrassom (e dois
  // exames revisáveis viram dois itens com o mesmo agendamento_original_id).
  return elegiveis
    .flatMap(ag => {
      const pet = Array.isArray(ag.pets) ? (ag.pets as { nome: string }[])[0] : (ag.pets as { nome: string } | null)
      // Mesma semântica do painel admin: conta só o horário de INÍCIO do original.
      const originalComercial = dentroJanelaComercial(ag.data_hora, horarioInicio, horarioFim, feriados)
      return configsElegiveis(ag.tipo_exame, configsPermitidos).map(config => {
        const eleg = calcularElegibilidadeRevisao(ag.data_hora, config, contarRevisoesDoTipo(revisoesPorOriginal[ag.id] ?? [], config.tipo_exame))
        return {
          agendamento_original_id: ag.id,
          pet_nome: pet?.nome ?? null,
          // Só o exame elegível, nunca o texto bruto do agendamento — senão a IA
          // oferecia revisão gratuita do Raio-X também (achado 09/09/2026,
          // confirmado de novo 01/10/2026 com Liliane/Akira).
          tipo_exame: config.tipo_exame,
          data_original: ag.data_hora,
          prazo_limite: eleg.prazo_limite.toISOString().slice(0, 10),
          prazo_dias: config.prazo_dias,
          pode_agendar: eleg.pode_agendar,
          horario_restrito: originalComercial,
          restricao_horario: originalComercial
            ? `exame original foi em horário comercial — a revisão SÓ pode ser agendada em horário comercial (seg–sex, começando entre ${horarioInicio} e ${horarioFim})`
            : null,
        }
      })
    })
    .filter(r => r.pode_agendar)
}

function formatBr(iso: string): string {
  const [data] = iso.split('T')
  const [, m, d] = data.split('-')
  return `${d}/${m}`
}

/**
 * Bloco de contexto sobre o cliente para injetar no prompt em TODA mensagem:
 * nome, pets, agendamentos ativos e revisões gratuitas disponíveis. A oferta
 * proativa da revisão é só na primeira mensagem (primeira=true).
 *
 * Antes o bloco só ia na primeira: na seguinte, a IA via no histórico que tinha
 * chamado a pessoa pelo nome sem ter mais de onde ele vinha, concluía que tinha
 * inventado e PEDIA DESCULPA por um nome que estava certo (casos 25/11 e 12/2026).
 *
 * undefined se o telefone não é de um tutor cadastrado.
 */
export async function montarInfoClienteNovo(
  telefone: string,
  opts: { primeira: boolean } = { primeira: true },
): Promise<string | undefined> {
  const telNorm = normalizeTelefone(telefone)
  const digits = telefone.replace(/\D/g, '')

  const { data: tutor } = await supabase
    .from('tutores')
    .select('id, nome')
    .or(`telefone.eq.${telNorm},telefone.eq.${digits}`)
    .maybeSingle()
  if (!tutor) return undefined

  const { data: pets } = await supabase
    .from('pets')
    .select('id, nome, falecido')
    .eq('tutor_id', tutor.id)
  const petsVivos = (pets ?? []).filter(p => !p.falecido)
  const petIds = petsVivos.map(p => p.id)

  const [revisoes, { data: ativos }] = await Promise.all([
    buscarRevisoesDisponiveis(petIds),
    supabase
      .from('agendamentos')
      .select('tipo_exame, data_hora, pets(nome)')
      .eq('tutor_id', tutor.id)
      .in('status', STATUS_MEUS_AGENDAMENTOS)
      .gt('data_hora', agoraLocalISO())
      .order('data_hora')
      .limit(5),
  ])

  const nomesPets = petsVivos.map(p => nomeParaIA(p.nome)).filter(Boolean)
  const linhas = [
    `CLIENTE JÁ CADASTRADO: ${nomeParaIA(tutor.nome) || 'sem nome'}` +
      (nomesPets.length > 0 ? `, pet(s): ${nomesPets.join(', ')}` : '') +
      (opts.primeira
        ? '. Cumprimente pelo nome.'
        : '. Identificado pelo telefone desta conversa: o nome e os pets que você já usou nas mensagens anteriores vieram daqui e estão CORRETOS — nunca peça desculpa por ter usado o nome nem diga que não sabe quem é.') +
      ' (Para ids de pets ou dados completos, chame identificar_tutor quando precisar.)',
  ]

  // Agendamento ativo já marcado: evita a IA tratar "preciso adiar"/"atrasou"/
  // "repetir o exame" como pedido de agendamento NOVO do zero quando na
  // verdade é sobre isso aqui (achado 30/09/2026, caso Elisângela/Billy —
  // ela tinha uma revisão marcada pra aquele mesmo dia e a IA nunca
  // conectou, só foi perguntando tipo de exame do zero).
  if (ativos && ativos.length > 0) {
    linhas.push('AGENDAMENTO(S) ATIVO(S) deste cliente (se ele mencionar atraso, remarcar, repetir ou "aquele exame", é provavelmente sobre um destes — confira com meus_agendamentos antes de tratar como exame novo):')
    for (const ag of ativos) {
      const pet = Array.isArray(ag.pets) ? (ag.pets as { nome: string }[])[0]?.nome : (ag.pets as { nome: string } | null)?.nome
      linhas.push(`- ${nomeParaIA(pet) || 'pet'}: ${ag.tipo_exame} em ${formatBr(ag.data_hora)}`)
    }
  }

  if (revisoes.length > 0) {
    linhas.push(
      !opts.primeira
        ? 'REVISÃO GRATUITA DISPONÍVEL para este cliente (já foi mencionada no começo da conversa: NÃO ofereça de novo por conta própria; use estes dados só se ele falar de revisão/retorno):'
        : 'REVISÃO GRATUITA DISPONÍVEL para este cliente — mencione na sua primeira resposta como LEMBRETE SECUNDÁRIO, nunca como assunto principal: primeiro apresente-se e pergunte como pode ajudar (ou responda o que ele pediu), e só então acrescente UMA linha leve no final (ex.: "Aliás, vi que a Cacau ainda não marcou a revisão gratuita da ultra — quer aproveitar e marcar?"). NÃO despeje prazo e restrição de horário nesse primeiro momento — esses detalhes só quando o cliente demonstrar interesse (a restrição de horário SEMPRE antes de perguntar a data):',
    )
    for (const r of revisoes) {
      linhas.push(
        `- ${nomeParaIA(r.pet_nome) || 'pet'}: ${r.tipo_exame} feito em ${formatBr(r.data_original)} ` +
          `(agendamento_original_id=${r.agendamento_original_id} e tipo_exame_revisao="${r.tipo_exame}" para agendar_revisao; válida por ${r.prazo_dias} dias do exame original, a revisão precisa SER REALIZADA até ${r.prazo_limite} — não ofereça datas depois disso, confira na tabela CALENDÁRIO se a data que o cliente pediu é antes ou depois dessa)` +
          (r.horario_restrito
            ? ` — horario_restrito=true: ${r.restricao_horario}. Avise ANTES de perguntar a data e não ofereça fim de semana/feriado/noite/horário especial.`
            : ' — horario_restrito=false: SEM restrição de horário, pode agendar em horário especial normalmente.'),
      )
    }
  }
  return linhas.join('\n')
}
