import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { carregarFinanceiroClinica, hojeBrasilia, periodoDoMes } from '@/lib/financeiro-clinicas/dados'
import { dataValida } from '@/lib/financeiro-clinicas/regras'
import { financeiroParaPortal } from '@/lib/financeiro-clinicas/portal'

export const dynamic = 'force-dynamic'

// GET — financeiro da própria clínica (portal), somente leitura:
// saldo e extrato de cada conta no período (?inicio&fim; padrão: mês corrente),
// pagamentos e fechamentos. Sem leitura da IA nem dados das usuárias da BioPet.
export async function GET(request: NextRequest) {
  const token = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!token) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  const sessao = await parseClinicaSession(token)
  if (!sessao) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const hoje = hojeBrasilia()
  const sp = request.nextUrl.searchParams
  const padrao = periodoDoMes(hoje.slice(0, 7))
  const inicio = sp.get('inicio') || padrao.inicio
  const fim    = sp.get('fim')    || padrao.fim
  if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) {
    return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  }

  try {
    const dados = await carregarFinanceiroClinica(sessao.clinicaId, hoje, { inicio, fim })
    if (!dados) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })
    return NextResponse.json(financeiroParaPortal(dados), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    console.error('[clinica/financeiro]', e)
    return NextResponse.json({ error: 'Erro ao carregar o financeiro.' }, { status: 500 })
  }
}
