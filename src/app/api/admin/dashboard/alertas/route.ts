import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { resumoEstoque, precisaRepor, DIAS_ALERTA_VALIDADE } from '@/lib/estoque'
import {
  carregarAgendamentosComissao, carregarAgendamentosRepasse, carregarContratos, carregarLancamentos,
  cobrancasComissao, cobrancasRepasse, hojeBrasilia,
} from '@/lib/financeiro-clinicas/dados'
import {
  alertasFinanceiroClinicas, ALERTAS_FINANCEIRO_VAZIO, mesAnterior, type AlertasFinanceiroClinicas,
} from '@/lib/financeiro-clinicas/alertas'

// Alertas do financeiro das clínicas (recibo de dinheiro sem assinatura,
// aluguel vencido/vencendo, fechamento do mês anterior não assinado).
async function carregarAlertasFinanceiro(): Promise<AlertasFinanceiroClinicas> {
  const hoje = hojeBrasilia()
  const [clinicasRes, agsRepasse, agsComissao, lancamentos, contratos, fechRes] = await Promise.all([
    supabase.from('clinicas').select('id, nome'),
    carregarAgendamentosRepasse(),
    carregarAgendamentosComissao(),
    carregarLancamentos(),
    carregarContratos(),
    // Só o fechamento da competência cobrada (mês anterior), não a tabela toda
    supabase.from('clinica_fechamentos').select('clinica_id, competencia, removido_em')
      .eq('competencia', `${mesAnterior(hoje.slice(0, 7))}-01`).is('removido_em', null),
  ])
  if (clinicasRes.error) throw new Error(clinicasRes.error.message)
  if (fechRes.error) throw new Error(fechRes.error.message)

  const idsRepasse  = Array.from(new Set(agsRepasse.map(a => a.clinica_id).filter((i): i is number => typeof i === 'number')))
  const idsComissao = Array.from(new Set(agsComissao.map(a => a.comissao_clinica_id).filter((i): i is number => typeof i === 'number')))
  const cobrancas = [
    ...idsRepasse.flatMap(id => cobrancasRepasse(agsRepasse, id, hoje).map(c => ({ clinica_id: id, data: c.data }))),
    ...idsComissao.flatMap(id => cobrancasComissao(agsComissao, id, hoje).map(c => ({ clinica_id: id, data: c.data }))),
  ]

  return alertasFinanceiroClinicas({
    hoje,
    clinicas:    (clinicasRes.data ?? []) as { id: number; nome: string }[],
    lancamentos,
    contratos,
    cobrancas,
    fechamentos: (fechRes.data ?? []) as { clinica_id: number; competencia: string; removido_em: string | null }[],
  })
}

function subtract2BusinessDays(from: Date, feriadoSet: Set<string>): Date {
  const d = new Date(from)
  let count = 0
  while (count < 2) {
    d.setDate(d.getDate() - 1)
    const dow = d.getDay()
    const iso = d.toISOString().slice(0, 10)
    if (dow !== 0 && dow !== 6 && !feriadoSet.has(iso)) count++
  }
  return d
}

export async function GET(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const hoje    = new Date()
  const hojeStr = hoje.toISOString().slice(0, 10)

  // Feriados para cálculo de dias úteis
  const { data: feriados } = await supabase.from('feriados').select('data')
  const feriadoSet = new Set((feriados ?? []).map((f: { data: string }) => f.data))

  const cutoff    = subtract2BusinessDays(hoje, feriadoSet)
  const cutoffStr = cutoff.toISOString().slice(0, 10)

  // 1) Laudos sem agendamento vinculado (exceto os marcados como dispensados)
  const { count: laudosSemAg } = await supabase
    .from('laudos')
    .select('id', { count: 'exact', head: true })
    .is('agendamento_id', null)
    .is('agendamento_dispensado', false)

  // 2) Agendamentos com data já passada há mais de 2 dias úteis e ainda sem laudo.
  //    Inclui 'agendado' de propósito: o status só vira 'concluído' quando um
  //    laudo é emitido (ver laudos/gerar e laudos/vincular), então um exame SEM
  //    laudo fica preso em 'agendado' — se filtrássemos só por concluído/em
  //    atendimento, um laudo genuinamente atrasado nunca apareceria aqui. Um
  //    no-show não cancelado também cai nesta lista, o que é desejado: força a
  //    equipe a emitir o laudo ou cancelar o agendamento.
  const { data: agsCandidatos } = await supabase
    .from('agendamentos')
    .select('id, tipo_exame, data_hora, is_revisao, laudo_revisao_solicitado, laudo_dispensado, pets(nome), tutores(nome)')
    .in('status', ['agendado', 'concluído', 'em atendimento'])
    .lte('data_hora', `${cutoffStr}T23:59:59`)

  const candidatos = (agsCandidatos ?? []).filter(ag => {
    if (ag.laudo_dispensado) return false
    if (ag.is_revisao && !ag.laudo_revisao_solicitado) return false
    return true
  })

  let faltaLaudoLista: { id: number; tipo_exame: string; data_hora: string; pet_nome: string }[] = []
  if (candidatos.length > 0) {
    const ids = candidatos.map(ag => ag.id)
    const { data: laudosExistentes } = await supabase
      .from('laudos')
      .select('agendamento_id')
      .in('agendamento_id', ids)

    const comLaudo = new Set((laudosExistentes ?? []).map(l => l.agendamento_id))
    faltaLaudoLista = candidatos
      .filter(ag => !comLaudo.has(ag.id))
      .map(ag => ({
        id:         ag.id,
        tipo_exame: ag.tipo_exame,
        data_hora:  ag.data_hora,
        pet_nome:   (Array.isArray(ag.pets) ? ag.pets[0] : ag.pets as { nome: string } | null)?.nome ?? '—',
      }))
  }

  // 3) Todos os agendamentos com pagamento pendente (não só hoje; exclui cancelado e faltou)
  const { data: pagPendRaw } = await supabase
    .from('agendamentos')
    .select('id, status, tipo_exame, valor, status_pagamento, pagamento_responsavel, data_hora, pets(nome), tutores(nome)')
    .in('status_pagamento', ['pendente', 'a_receber'])
    .not('status', 'in', '("cancelado","faltou")')
    .neq('forma_pagamento', 'gratuito')
    .order('data_hora', { ascending: true })
  const pagPend = (pagPendRaw ?? []).filter(r => r.status !== 'cancelado' && r.status !== 'faltou')

  // 4) Estoque de consumíveis: abaixo do mínimo (ou negativo) e lotes com
  //    validade vencida / vencendo. Falha aqui não derruba os outros alertas.
  let estoqueBaixo: { id: number; nome: string; unidade: string; estoque: number; reservado: number; disponivel: number; estoque_minimo: number }[] = []
  let validadeProxima: { id: number; nome: string; validade: string; vencido: boolean }[] = []
  try {
    const consumiveis = (await resumoEstoque()).filter(c => c.ativo)
    const limite = new Date(hoje)
    limite.setDate(limite.getDate() + DIAS_ALERTA_VALIDADE)
    const limiteStr = limite.toISOString().slice(0, 10)
    // Considera os kits já comprometidos com agendamentos. Consumível sem
    // estoque, sem mínimo e sem agendamento não entra: é só cadastro vazio.
    estoqueBaixo = consumiveis
      .filter(precisaRepor)
      .map(c => ({
        id: c.id, nome: c.nome, unidade: c.unidade, estoque: c.estoque,
        reservado: c.reservado, disponivel: c.disponivel, estoque_minimo: c.estoque_minimo,
      }))
    validadeProxima = consumiveis
      .filter(c => c.proxima_validade && c.proxima_validade <= limiteStr)
      .map(c => ({ id: c.id, nome: c.nome, validade: c.proxima_validade!, vencido: c.proxima_validade! < hojeStr }))
  } catch (err) {
    console.error('[dashboard/alertas] estoque:', err)
  }

  // 5) Financeiro das clínicas. Falha aqui não derruba os outros alertas.
  let financeiroClinicas: AlertasFinanceiroClinicas = ALERTAS_FINANCEIRO_VAZIO
  try {
    financeiroClinicas = await carregarAlertasFinanceiro()
  } catch (err) {
    console.error('[dashboard/alertas] financeiro das clínicas:', err)
  }

  return NextResponse.json({
    financeiro_clinicas:       financeiroClinicas,
    estoque_baixo:             estoqueBaixo,
    estoque_validade:          validadeProxima,
    laudos_sem_agendamento:    laudosSemAg ?? 0,
    falta_laudo:               faltaLaudoLista.length,
    falta_laudo_lista:         faltaLaudoLista,
    falta_pagamento:           (pagPend ?? []).length,
    falta_pagamento_valor:     (pagPend ?? []).reduce((s, r) => s + Number(r.valor ?? 0), 0),
    falta_pagamento_lista:     (pagPend ?? []).map(ag => ({
      id:              ag.id,
      tipo_exame:      ag.tipo_exame,
      valor:           ag.valor,
      status_pagamento: ag.status_pagamento,
      // 'clinica' = repasse devido pela clínica parceira (ela cobrou o tutor,
      // ainda não repassou); qualquer outro valor = a BioPet cobra do tutor direto.
      origem:          ag.pagamento_responsavel === 'clinica' ? 'clinica' : 'tutor',
      data_hora:       ag.data_hora,
      pet_nome:        (Array.isArray(ag.pets) ? ag.pets[0] : ag.pets as { nome: string } | null)?.nome ?? '—',
      vencido:         ag.data_hora.slice(0, 10) < hojeStr && Number(ag.valor ?? 0) > 0,
    })),
  })
}
