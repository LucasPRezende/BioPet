import { NextRequest, NextResponse } from 'next/server'
import { exigirAdmin, idDoParametro } from '../../_auth'
import { carregarFinanceiroClinica, hojeBrasilia, periodoDoMes, sincronizarBaixas } from '@/lib/financeiro-clinicas/dados'
import { dataValida } from '@/lib/financeiro-clinicas/regras'

export const dynamic = 'force-dynamic'

// GET — financeiro completo de uma clínica: saldo e extrato de cada conta no
// período (?inicio=YYYY-MM-DD&fim=YYYY-MM-DD; padrão: mês corrente),
// lançamentos e fechamentos.
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const clinicaId = idDoParametro(params.id)
  if (!clinicaId) return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })

  const hoje = hojeBrasilia()
  const sp = request.nextUrl.searchParams
  const padrao = periodoDoMes(hoje.slice(0, 7))
  const inicio = sp.get('inicio') || padrao.inicio
  const fim    = sp.get('fim')    || padrao.fim
  if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) {
    return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  }

  // Refaz a baixa dos exames antes de montar a resposta. A fila muda sem
  // nenhum lançamento novo quando entra um exame novo, um exame é cancelado
  // ou uma comissão passa a ser devida (BioPet recebeu do tutor); sem isto, as
  // flags repasse_confirmado/comissao_clinica_confirmada ficam defasadas e os
  // indicadores do Dashboard e do relatório de clínicas divergem do extrato.
  // Falha aqui não derruba a tela: loga e segue com o que está gravado.
  for (const conta of ['repasse', 'comissao'] as const) {
    try {
      await sincronizarBaixas(clinicaId, conta)
    } catch (e) {
      console.error(`[financeiro-clinicas] falha ao refazer a baixa (${conta}) da clínica ${clinicaId}:`, e)
    }
  }

  try {
    const dados = await carregarFinanceiroClinica(clinicaId, hoje, { inicio, fim })
    if (!dados) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })
    return NextResponse.json(dados)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao carregar.' }, { status: 500 })
  }
}
