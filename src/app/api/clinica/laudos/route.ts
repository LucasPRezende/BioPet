import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { ilikeOrFilter } from '@/lib/search-utils'
import { laudoEDaClinica, VINCULO_LAUDO } from '@/lib/escopo-clinica'

type LinhaLaudo = Parameters<typeof laudoEDaClinica>[0] & { id: number; criado_em: string }

/** Só o que os filtros usam (o tipo completo do supabase-js estoura o TypeScript aqui). */
interface ConsultaLaudos extends PromiseLike<{ data: LinhaLaudo[] | null; error: { message: string } | null }> {
  or(filtro: string): ConsultaLaudos
  eq(coluna: string, valor: string | number): ConsultaLaudos
  gte(coluna: string, valor: string): ConsultaLaudos
  lte(coluna: string, valor: string): ConsultaLaudos
  order(coluna: string, opcoes: { ascending: boolean }): ConsultaLaudos
}

export async function GET(request: NextRequest) {
  const session = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!session) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const data = await parseClinicaSession(session)
  if (!data) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const { clinicaId } = data
  const { searchParams } = new URL(request.url)
  const busca    = searchParams.get('busca')?.trim()
  const vetId    = searchParams.get('vet_id')
  const tipo     = searchParams.get('tipo')
  const dataIni  = searchParams.get('data_ini')
  const dataFim  = searchParams.get('data_fim')

  // Vet IDs vinculados à clínica
  const { data: vets, error: vetsError } = await supabase
    .from('veterinarios')
    .select('id')
    .eq('clinica_id', clinicaId)
  if (vetsError) return NextResponse.json({ error: vetsError.message }, { status: 500 })
  const vetIds = (vets ?? []).map(v => v.id)

  // A clínica do agendamento decide; o vet só vale para atendimento sem clínica
  // (ver escopo-clinica.ts). Duas buscas: pelos agendamentos dela e pelos vets dela.
  const COLUNAS = 'id, nome_pet, especie, tutor, tipo, original_name, token, criado_em'
  const comFiltros = (base: unknown): ConsultaLaudos => {
    let query = base as ConsultaLaudos
    if (busca) {
      const filtroBusca = ilikeOrFilter(['nome_pet', 'tutor'], busca)
      if (filtroBusca) query = query.or(filtroBusca)
    }
    if (vetId)   query = query.eq('veterinario_id', parseInt(vetId))
    if (tipo)    query = query.eq('tipo', tipo)
    if (dataIni) query = query.gte('criado_em', dataIni)
    if (dataFim) query = query.lte('criado_em', dataFim + 'T23:59:59')
    return query.order('criado_em', { ascending: false })
  }

  const [porAgendamento, porVet] = await Promise.all([
    comFiltros(
      supabase
        .from('laudos')
        .select(`${COLUNAS}, ${VINCULO_LAUDO.replace('agendamentos(', 'agendamentos!inner(')}`)
        .or(`clinica_id.eq.${clinicaId},comissao_clinica_id.eq.${clinicaId}`, { referencedTable: 'agendamentos' }),
    ),
    vetIds.length > 0
      ? comFiltros(
          supabase.from('laudos').select(`${COLUNAS}, ${VINCULO_LAUDO}`).in('veterinario_id', vetIds),
        )
      : { data: [], error: null },
  ])
  const erro = porAgendamento.error ?? porVet.error
  if (erro) return NextResponse.json({ error: erro.message }, { status: 500 })

  const linhas = [...(porAgendamento.data ?? []), ...(porVet.data ?? [])]
  const daClinica = new Map(
    linhas.filter(l => laudoEDaClinica(l, clinicaId, vetIds)).map(l => [l.id, l]),
  )
  const laudos = Array.from(daClinica.values())
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
    .map(({ agendamentos: _vinculo, ...laudo }) => laudo)

  return NextResponse.json(laudos)
}
