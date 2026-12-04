import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const params = request.nextUrl.searchParams
  const inicio = params.get('inicio')
  const fim    = params.get('fim')
  if (!inicio || !fim) return NextResponse.json({ error: 'inicio e fim são obrigatórios.' }, { status: 400 })

  const hoje = new Date().toLocaleDateString('en-CA')

  const { data: ags, error } = await supabase
    .from('agendamentos')
    .select('id, valor, status_pagamento, pagamento_responsavel, clinica_id, forma_pagamento, entrega_pagamento, data_hora, status, tutor_id, vet_extracao_id, comissao_extracao, agendamento_exames(desconto)')
    .gte('data_hora', `${inicio}T00:00:00`)
    .lte('data_hora', `${fim}T23:59:59`)
    .not('status', 'in', '("cancelado","faltou")')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const all = (ags ?? []).filter(r => r.status !== 'cancelado' && r.status !== 'faltou')
  const sum = (list: typeof all) => list.reduce((s, r) => s + Number(r.valor ?? 0), 0)

  // Total de descontos concedidos no período (soma agendamento_exames.desconto)
  const totalDescontos = all.reduce((s, r) => {
    const exames = r.agendamento_exames as { desconto: number | null }[] | null
    return s + (exames ?? []).reduce((sx, e) => sx + Number(e.desconto ?? 0), 0)
  }, 0)

  const recebidos      = all.filter(r => r.status_pagamento === 'pago' || r.status_pagamento === 'pago_clinica')
  const recebidosTutor = recebidos.filter(r => r.status_pagamento === 'pago')
  const aReceberList   = all.filter(r => r.status_pagamento === 'a_receber' || r.status_pagamento === 'pendente')
  const gratuitos      = all.filter(r => r.forma_pagamento === 'gratuito')
  const antecipados    = recebidos.filter(r => r.data_hora.slice(0, 10) > hoje)

  // Breakdown por método de pagamento — recebidos (partição disjunta: tutor direto vs repasse clínica)
  const pixPresencialRec    = sum(recebidosTutor.filter(r => r.forma_pagamento === 'pix'    && r.entrega_pagamento === 'presencial'))
  const pixLinkRec          = sum(recebidosTutor.filter(r => r.forma_pagamento === 'pix'    && r.entrega_pagamento !== 'presencial'))
  const cartaoPresencialRec = sum(recebidosTutor.filter(r => r.forma_pagamento === 'cartao' && r.entrega_pagamento === 'presencial'))
  const cartaoLinkRec       = sum(recebidosTutor.filter(r => r.forma_pagamento === 'cartao' && r.entrega_pagamento !== 'presencial'))
  const clinicaRec          = sum(recebidos.filter(r => r.status_pagamento === 'pago_clinica'))

  // A receber por origem (partição disjunta: clínica vs tutor presencial vs tutor link/a definir)
  const aReceberTutorPresencial = sum(aReceberList.filter(r =>
    r.pagamento_responsavel !== 'clinica' && r.entrega_pagamento === 'presencial'
  ))
  const aReceberTutorLink = sum(aReceberList.filter(r =>
    r.pagamento_responsavel !== 'clinica' && r.entrega_pagamento !== 'presencial'
  ))
  const aReceberClinica = sum(aReceberList.filter(r =>
    r.pagamento_responsavel === 'clinica'
  ))

  // A receber vencido — pagamento pendente cuja data já passou e com valor real
  const aReceberVencidoList = aReceberList.filter(r => r.data_hora.slice(0, 10) < hoje && Number(r.valor ?? 0) > 0)

  // Clientes distintos e concluídos no período
  const totalClientes   = new Set(all.map(r => r.tutor_id).filter(Boolean)).size
  const totalConcluidos = all.filter(r => r.status === 'concluído').length

  // Agendamentos e receita por dia (para gráficos)
  const porDiaMap: Record<string, { quantidade: number; receita: number }> = {}
  for (const ag of all) {
    const dia = ag.data_hora.slice(0, 10)
    if (!porDiaMap[dia]) porDiaMap[dia] = { quantidade: 0, receita: 0 }
    porDiaMap[dia].quantidade++
    porDiaMap[dia].receita += Number(ag.valor ?? 0)
  }
  const porDia = Object.entries(porDiaMap)
    .map(([data, v]) => ({ data, quantidade: v.quantidade, receita: v.receita }))
    .sort((a, b) => a.data.localeCompare(b.data))

  return NextResponse.json({
    total_agendamentos:  all.length,
    receita_total:       sum(all),
    total_descontos:     totalDescontos,
    total_recebido:      sum(recebidos),
    // Comissão dos vets de extração no período (vet atribuído na tela Extrações).
    comissao_extracao:   all.filter(r => r.vet_extracao_id != null).reduce((s, r) => s + Number(r.comissao_extracao ?? 0), 0),
    total_a_receber:     sum(aReceberList),
    total_clientes:      totalClientes,
    total_concluidos:    totalConcluidos,
    a_receber_vencido:       aReceberVencidoList.length,
    a_receber_vencido_valor: sum(aReceberVencidoList),
    total_gratuitos:     gratuitos.length,
    valor_gratuitos:     sum(gratuitos),
    total_antecipados:   antecipados.length,
    valor_antecipados:   sum(antecipados),
    breakdown: {
      pix_presencial_rec:    pixPresencialRec,
      pix_link_rec:          pixLinkRec,
      cartao_presencial_rec: cartaoPresencialRec,
      cartao_link_rec:       cartaoLinkRec,
      clinica_rec:           clinicaRec,
      a_receber_presencial:  aReceberTutorPresencial,
      a_receber_link:        aReceberTutorLink,
      a_receber_clinica:     aReceberClinica,
    },
    porDia,
  })
}
