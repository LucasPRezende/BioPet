import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { agruparAFaturar, dataSP, faturaVencida, resumoLucro, round2 } from '@/lib/lab-financeiro'
import {
  STATUS_PEDIDO_VALIDOS, buscarPorIds, buscarTodos, carregarAPagar, carregarLabs, dataValida, intervaloSP,
  lucroPorLab, lucroPorOrigem, mesDe, num, pedidoConta, topExames, type ItemFinanceiro,
} from '@/lib/lab-pagar-db'

// GET — financeiro dos labs parceiros sem frete. Só admin.
//   ?de=YYYY-MM-DD&ate=YYYY-MM-DD  (padrão: mês atual, dias de Brasília)
// Período conta pela criação do pedido. `posicao_atual` não depende do período.
export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const hoje = dataSP(new Date())
  const sp = request.nextUrl.searchParams
  const padrao = mesDe(hoje)
  const de  = sp.get('de')  || padrao.de
  const ate = sp.get('ate') || padrao.ate
  if (!dataValida(de) || !dataValida(ate)) return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  if (de > ate) return NextResponse.json({ error: 'A data inicial é depois da final.' }, { status: 400 })

  try {
    const labs = await carregarLabs()
    const nomesLab = new Map(labs.map(l => [l.id, l.nome]))
    const { inicio, fim } = intervaloSP(de, ate)

    // ── Período ──
    // Só pedidos do fluxo novo e não cancelados (o DEV tem pedidos antigos
    // com status 'rascunho' etc., que não entram em receita nem custo).
    const todosDoPeriodo = await buscarTodos<{
      id: number; origem: string; status: string; status_pagamento: string
      valor_total: number | string | null; custo_total: number | string | null
    }>(() => supabase
      .from('pedido_lab')
      .select('id, origem, status, status_pagamento, valor_total, custo_total, criado_em')
      .gte('criado_em', inicio)
      .lt('criado_em', fim)
      .order('id'))

    const pedidos = todosDoPeriodo.filter(pedidoConta)

    const resumo = resumoLucro(pedidos.map(p => ({
      status: p.status, status_pagamento: p.status_pagamento,
      valor_total: num(p.valor_total), custo_total: num(p.custo_total),
    })))

    const validosIds = pedidos.map(p => Number(p.id))
    const itensBrutos = validosIds.length
      ? await buscarPorIds<{
          pedido_id: number; laboratorio_id: number; lab_exame_id: number | null; nome: string
          custo_snapshot: number | string | null; preco_snapshot: number | string | null
        }>(validosIds, l => supabase
          .from('pedido_lab_item')
          .select('id, pedido_id, laboratorio_id, lab_exame_id, nome, custo_snapshot, preco_snapshot')
          .in('pedido_id', l)
          .order('id'))
      : []
    const validos = new Set(validosIds)
    const itens: ItemFinanceiro[] = itensBrutos
      .filter(i => validos.has(Number(i.pedido_id)))
      .map(i => ({
        pedido_id:      Number(i.pedido_id),
        laboratorio_id: Number(i.laboratorio_id),
        lab_exame_id:   i.lab_exame_id === null || i.lab_exame_id === undefined ? null : Number(i.lab_exame_id),
        nome:           String(i.nome),
        custo_snapshot: num(i.custo_snapshot),   // nulo (dado antigo) conta 0
        preco_snapshot: num(i.preco_snapshot),
      }))

    // ── Posição atual (independe do período) ──
    const [naHora, faturas, aFaturar, aPagar] = await Promise.all([
      buscarTodos<{ id: number; origem: string; valor_total: number | string | null }>(() => supabase
        .from('pedido_lab')
        .select('id, origem, valor_total')
        .eq('forma_cobranca', 'na_hora')
        .eq('status_pagamento', 'pendente')
        .in('status', STATUS_PEDIDO_VALIDOS)
        .order('id')),
      buscarTodos<{ id: number; status: string; vencimento: string; valor_total: number | string | null }>(() => supabase
        .from('lab_fatura')
        .select('id, status, vencimento, valor_total')
        .eq('status', 'aberta')
        .order('id')),
      buscarTodos<{ id: number; clinica_id: number | null; vet_id: number | null; valor_total: number | string | null }>(() => supabase
        .from('pedido_lab')
        .select('id, clinica_id, vet_id, valor_total')
        .eq('forma_cobranca', 'fatura')
        .eq('status_pagamento', 'pendente')
        .is('fatura_id', null)
        .in('status', STATUS_PEDIDO_VALIDOS)
        .order('id')),
      carregarAPagar(hoje, labs),
    ])

    const soma = (xs: { valor_total: number | string | null }[]) => round2(xs.reduce((s, x) => s + num(x.valor_total), 0))
    const faturasVencidas = faturas.filter(f => faturaVencida({ status: f.status, vencimento: String(f.vencimento).slice(0, 10) }, hoje))
    const gruposFaturar = agruparAFaturar(aFaturar.map(p => ({
      id: Number(p.id), clinica_id: p.clinica_id ?? null, vet_id: p.vet_id ?? null, valor_total: num(p.valor_total),
    })))

    return NextResponse.json({
      periodo: { de, ate },
      hoje,
      resumo,
      por_lab:    lucroPorLab(itens, nomesLab),
      por_origem: lucroPorOrigem(pedidos),
      top_exames: topExames(itens, nomesLab, 10),
      posicao_atual: {
        a_receber_na_hora: {
          total:     soma(naHora),
          pedidos:   naHora.length,
          tutores:   soma(naHora.filter(p => p.origem === 'admin')),
          parceiros: soma(naHora.filter(p => p.origem !== 'admin')),
        },
        faturas_abertas: {
          total:         soma(faturas),
          qtd:           faturas.length,
          vencidas:      soma(faturasVencidas),
          qtd_vencidas:  faturasVencidas.length,
        },
        a_faturar: {
          total:    soma(aFaturar),
          pedidos:  aFaturar.length,
          pagadores: gruposFaturar.length,
        },
        a_pagar_labs: {
          total:   aPagar.totais.a_pagar,
          vencido: aPagar.totais.vencido,
          por_lab: aPagar.totais.por_lab,
        },
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao carregar.' }, { status: 500 })
  }
}
