import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin } from '../_auth'
import { CONTAS, dataValida, type Conta } from '@/lib/financeiro-clinicas/regras'
import { SELECT_LANCAMENTO, lancamentoView, nomesUsuarios, todas, type LancamentoRow } from '@/lib/financeiro-clinicas/dados'

export const dynamic = 'force-dynamic'

const SITUACOES = ['aguardando', 'confirmado', 'cancelado'] as const
type Situacao = typeof SITUACOES[number]
// O Supabase devolve no máximo 1000 linhas por consulta: pagina até 2000.
const LIMITE = 2000

function situacaoDe(l: Pick<LancamentoRow, 'status' | 'cancelado_em'>): Situacao {
  if (l.cancelado_em) return 'cancelado'
  return l.status === 'aguardando_assinatura' ? 'aguardando' : 'confirmado'
}

// GET — lançamentos de todas as clínicas (aba Comprovantes), mais novos
// primeiro. Filtros: ?clinica_id&conta&inicio&fim&situacao=aguardando|confirmado|cancelado
export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const sp = request.nextUrl.searchParams
  const clinicaTxt = sp.get('clinica_id')
  const clinicaId = clinicaTxt ? Number(clinicaTxt) : null
  const conta = sp.get('conta') || null
  const inicio = sp.get('inicio') || null
  const fim = sp.get('fim') || null
  const situacao = sp.get('situacao') || null

  if (clinicaId !== null && (!Number.isInteger(clinicaId) || clinicaId <= 0)) {
    return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })
  }
  if (conta && !CONTAS.includes(conta as Conta)) return NextResponse.json({ error: 'Conta inválida.' }, { status: 400 })
  if ((inicio && !dataValida(inicio)) || (fim && !dataValida(fim))) {
    return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  }
  if (situacao && !SITUACOES.includes(situacao as Situacao)) {
    return NextResponse.json({ error: 'Situação inválida.' }, { status: 400 })
  }

  let data: LancamentoRow[]
  try {
    data = await todas<LancamentoRow>((de, ate) => {
      let q = supabase.from('clinica_lancamentos').select(SELECT_LANCAMENTO)
      if (clinicaId) q = q.eq('clinica_id', clinicaId)
      if (conta)     q = q.eq('conta', conta)
      if (inicio)    q = q.gte('data', inicio)
      if (fim)       q = q.lte('data', fim)
      if (situacao === 'cancelado')  q = q.not('cancelado_em', 'is', null)
      if (situacao === 'aguardando') q = q.is('cancelado_em', null).eq('status', 'aguardando_assinatura')
      if (situacao === 'confirmado') q = q.is('cancelado_em', null).eq('status', 'confirmado')
      return q.order('data', { ascending: false }).order('id', { ascending: false }).range(de, ate)
    }, LIMITE)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao carregar.' }, { status: 500 })
  }

  // Mesmo filtro em JS (defensivo; o banco já filtrou)
  const linhas = data.filter(l =>
    (!clinicaId || l.clinica_id === clinicaId) &&
    (!conta || l.conta === conta) &&
    (!inicio || l.data >= inicio) &&
    (!fim || l.data <= fim) &&
    (!situacao || situacaoDe(l) === situacao))

  const clinicaIds = Array.from(new Set(linhas.map(l => l.clinica_id)))
  const { data: clinicas } = clinicaIds.length
    ? await supabase.from('clinicas').select('id, nome').in('id', clinicaIds)
    : { data: [] as { id: number; nome: string }[] }
  const nomeClinica = new Map(((clinicas ?? []) as { id: number; nome: string }[]).map(c => [c.id, c.nome]))
  const nomes = await nomesUsuarios(linhas.flatMap(l => [l.criado_por, l.cancelado_por, l.confirmado_por]))

  const itens = linhas.map(l => ({
    ...lancamentoView(l, nomes),
    clinica_nome: nomeClinica.get(l.clinica_id) ?? 'Clínica',
  }))
  return NextResponse.json({ itens, limitado: data.length >= LIMITE })
}
