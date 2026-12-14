import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../_auth'
import {
  carregarLancamentos, hojeBrasilia, lancamentoView, nomesUsuarios, periodoDoMes,
} from '@/lib/financeiro-clinicas/dados'
import { dataValida } from '@/lib/financeiro-clinicas/regras'
import { lancamentosDoPeriodo, montarCsvLancamentos, nomeArquivoExportacao } from '@/lib/financeiro-clinicas/csv'

export const dynamic = 'force-dynamic'

// GET — CSV dos lançamentos do período (inclusive cancelados e aguardando
// assinatura), de todas as clínicas ou de uma (?clinica_id=).
// ?inicio=YYYY-MM-DD&fim=YYYY-MM-DD (padrão: mês corrente).
export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const sp = request.nextUrl.searchParams
  const padrao = periodoDoMes(hojeBrasilia().slice(0, 7))
  const inicio = sp.get('inicio') || padrao.inicio
  const fim    = sp.get('fim')    || padrao.fim
  if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) {
    return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  }

  const clinicaParam = sp.get('clinica_id')
  const clinicaId = clinicaParam ? idDoParametro(clinicaParam) : null
  if (clinicaParam && !clinicaId) return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })

  try {
    let qClinicas = supabase.from('clinicas').select('id, nome')
    if (clinicaId) qClinicas = qClinicas.eq('id', clinicaId)
    const [lancamentos, { data: clinicas, error: errClinicas }] = await Promise.all([
      carregarLancamentos(clinicaId ?? undefined),
      qClinicas,
    ])
    if (errClinicas) throw new Error(errClinicas.message)

    const nomeClinica = new Map(((clinicas ?? []) as { id: number; nome: string }[]).map(c => [c.id, c.nome]))
    const doPeriodo = lancamentos.filter(l => l.data >= inicio && l.data <= fim)
    const nomes = await nomesUsuarios(doPeriodo.flatMap(l => [l.criado_por, l.cancelado_por, l.confirmado_por]))
    const itens = lancamentosDoPeriodo(
      doPeriodo.map(l => ({
        ...lancamentoView(l, nomes),
        clinica_nome: nomeClinica.get(l.clinica_id) ?? `Clínica #${l.clinica_id}`,
      })),
      inicio,
      fim,
    )

    return new NextResponse(montarCsvLancamentos(itens), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${nomeArquivoExportacao(inicio, fim)}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (e) {
    console.error('[financeiro-clinicas/exportar]', e)
    return NextResponse.json({ error: 'Erro ao gerar o arquivo.' }, { status: 500 })
  }
}
