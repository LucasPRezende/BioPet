import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { ilikeOrFilter, sanitizeOrTerm } from '@/lib/search-utils'
import { configsElegiveis, contarRevisoesDoTipo } from '@/lib/revisao-tipos'

export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })

  const busca = request.nextUrl.searchParams.get('busca')?.trim()
  if (!busca) return NextResponse.json([])

  const filtroTutor = ilikeOrFilter(['nome', 'telefone'], busca)
  if (!filtroTutor) return NextResponse.json([])

  // Busca tutores e pets pelo termo
  const [{ data: tutores }, { data: pets }] = await Promise.all([
    supabase.from('tutores').select('id').or(filtroTutor).limit(20),
    supabase.from('pets').select('id').ilike('nome', `%${sanitizeOrTerm(busca)}%`).limit(20),
  ])

  const tutorIds = (tutores ?? []).map(t => t.id)
  const petIds   = (pets   ?? []).map(p => p.id)
  if (tutorIds.length === 0 && petIds.length === 0) return NextResponse.json([])

  // Tipos de exame que permitem revisão
  const { data: configs } = await supabase
    .from('revisao_config')
    .select('tipo_exame, permite_revisao, prazo_dias, max_revisoes')
    .eq('permite_revisao', true)

  const tiposPermitidos = (configs ?? []).map(c => c.tipo_exame)
  if (tiposPermitidos.length === 0) return NextResponse.json([])

  const orClauses = [
    tutorIds.length > 0 ? `tutor_id.in.(${tutorIds.join(',')})` : null,
    petIds.length   > 0 ? `pet_id.in.(${petIds.join(',')})` : null,
  ].filter(Boolean).join(',')

  // Agendamentos originais (não são revisões)
  // Limite maior para compensar a filtragem JS de multi-exames
  const { data: ags, error } = await supabase
    .from('agendamentos')
    .select('id, tipo_exame, data_hora, status, veterinario_id, duracao_minutos, tutores(nome, telefone), pets(nome, especie)')
    .or(orClauses)
    .eq('is_revisao', false)
    .order('data_hora', { ascending: false })
    .limit(40)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Suporta tipo_exame combinado (ex: "Raio-X, Ultrassom Abdominal"): cada tipo
  // com revisão permitida vira uma opção em `tipos_revisaveis`.
  const configsPermitidos = (configs ?? []).map(c => ({ ...c, permite_revisao: true as const }))
  const agsPermitidos = (ags ?? [])
    .filter(ag => configsElegiveis(ag.tipo_exame, configsPermitidos).length > 0)
    .slice(0, 20)

  const agIds = agsPermitidos.map(a => a.id)
  if (agIds.length === 0) return NextResponse.json([])

  // Revisões ativas (não canceladas) por agendamento original, em lote — contadas
  // por tipo de exame revisado.
  const { data: revisoesAtivas } = await supabase
    .from('agendamentos')
    .select('agendamento_original_id, tipo_exame')
    .in('agendamento_original_id', agIds)
    .eq('is_revisao', true)
    .in('status', ['agendado', 'em atendimento', 'concluído', 'faltou'])

  const revisoesPorOriginal: Record<number, { tipo_exame: string | null }[]> = {}
  for (const r of revisoesAtivas ?? []) {
    const id = r.agendamento_original_id
    if (id) (revisoesPorOriginal[id] ??= []).push({ tipo_exame: r.tipo_exame })
  }

  // Duração de cada tipo revisável (a revisão ocupa só o exame revisado).
  const tiposRevisaveis = Array.from(new Set(configsPermitidos.map(c => c.tipo_exame)))
  const { data: duracoesRows } = await supabase
    .from('comissoes_exame')
    .select('tipo_exame, duracao_minutos')
    .in('tipo_exame', tiposRevisaveis)
  const duracaoMap = new Map((duracoesRows ?? []).map(r => [r.tipo_exame, r.duracao_minutos ?? 30]))

  const agora = new Date()

  const resultado = agsPermitidos.map(ag => {
    const dataOriginal = new Date(ag.data_hora)
    // Não exige 'concluído' — o laudo costuma sair depois do exame, e o tutor
    // pode querer marcar a revisão nesse meio-tempo. Só bloqueia se o exame
    // não aconteceu de fato (faltou, foi cancelado, ou ainda é no futuro).
    const compareceu_ok = ag.status !== 'faltou' && ag.status !== 'cancelado' && dataOriginal <= agora

    const opcoes = configsElegiveis(ag.tipo_exame, configsPermitidos).map(cfg => {
      const prazoLimite     = new Date(dataOriginal.getTime() + cfg.prazo_dias * 86400000)
      const prazo_ok        = agora <= prazoLimite
      const revisoes_ativas = contarRevisoesDoTipo(revisoesPorOriginal[ag.id] ?? [], cfg.tipo_exame)
      const limite_ok       = revisoes_ativas < cfg.max_revisoes
      const pode_agendar    = prazo_ok && limite_ok && compareceu_ok

      let motivo_bloqueio: string | null = null
      if (!compareceu_ok) {
        motivo_bloqueio = ag.status === 'faltou'
          ? 'Tutor faltou ao exame original — perdeu o direito à revisão gratuita'
          : ag.status === 'cancelado'
          ? 'Agendamento original foi cancelado'
          : 'Exame original ainda não aconteceu'
      } else if (!prazo_ok) {
        motivo_bloqueio = `Prazo expirado em ${prazoLimite.toLocaleDateString('pt-BR')}`
      } else if (!limite_ok) {
        motivo_bloqueio = revisoes_ativas === 1
          ? 'Já possui uma revisão agendada ou concluída'
          : `Já possui ${revisoes_ativas} revisões (limite: ${cfg.max_revisoes})`
      }

      return {
        tipo_exame:      cfg.tipo_exame,
        duracao_minutos: duracaoMap.get(cfg.tipo_exame) ?? 30,
        prazo_ok,
        prazo_limite:    prazoLimite.toLocaleDateString('pt-BR'),
        revisoes_ativas,
        max_revisoes:    cfg.max_revisoes,
        pode_agendar,
        motivo_bloqueio,
      }
    })

    // Campos de topo = primeira opção agendável (ou a primeira, se nenhuma é),
    // mantendo o formato que o front já consome.
    const principal = opcoes.find(o => o.pode_agendar) ?? opcoes[0]
    return {
      ...ag,
      prazo_ok:         principal.prazo_ok,
      prazo_limite:     principal.prazo_limite,
      revisoes_ativas:  principal.revisoes_ativas,
      max_revisoes:     principal.max_revisoes,
      pode_agendar:     opcoes.some(o => o.pode_agendar),
      motivo_bloqueio:  principal.motivo_bloqueio,
      tipos_revisaveis: opcoes,
    }
  })

  return NextResponse.json(resultado)
}
