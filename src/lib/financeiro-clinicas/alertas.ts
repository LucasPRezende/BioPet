// Alertas do financeiro das clínicas para o dashboard (puro).
//
//  - aguardando_assinatura: dinheiro lançado há 2 dias ou mais e ainda sem o
//    recibo assinado (fica fora do saldo até alguém anexar);
//  - aluguel_em_aberto: mês de aluguel com valor faltando que já venceu ou
//    vence em até 5 dias;
//  - fechamento_pendente: a partir do dia 5, clínica que teve movimento
//    (cobrança ou lançamento) no mês anterior e ainda não tem o fechamento
//    assinado desse mês.

import {
  competenciasAluguel, situacaoAluguel,
  type ContratoAluguel, type Lancamento,
} from './regras'

export const DIAS_ALERTA_AGUARDANDO = 2
export const DIAS_ANTES_VENCIMENTO_ALUGUEL = 5
export const DIA_COBRAR_FECHAMENTO = 5

export interface AlertaAguardandoAssinatura {
  id:           number
  clinica_id:   number
  clinica_nome: string
  valor:        number
  data:         string
  dias:         number
}

export interface AlertaAluguelEmAberto {
  clinica_id:   number
  clinica_nome: string
  competencia:  string   // YYYY-MM
  falta:        number
  vencimento:   string   // YYYY-MM-DD
  vencido:      boolean
}

export interface AlertaFechamentoPendente {
  clinica_id:   number
  clinica_nome: string
  competencia:  string   // YYYY-MM (mês anterior)
}

export interface AlertasFinanceiroClinicas {
  aguardando_assinatura: AlertaAguardandoAssinatura[]
  aluguel_em_aberto:     AlertaAluguelEmAberto[]
  fechamento_pendente:   AlertaFechamentoPendente[]
}

export const ALERTAS_FINANCEIRO_VAZIO: AlertasFinanceiroClinicas = {
  aguardando_assinatura: [], aluguel_em_aberto: [], fechamento_pendente: [],
}

export interface EntradaAlertasFinanceiro {
  hoje:        string                                          // YYYY-MM-DD (Brasília)
  clinicas:    { id: number; nome: string }[]
  lancamentos: Lancamento[]                                    // todas as clínicas
  contratos:   (ContratoAluguel & { clinica_id: number })[]    // contratos de aluguel
  /** Cobranças de exame (repasse e comissão) com a data do exame. As de
   *  aluguel são calculadas aqui a partir dos contratos. */
  cobrancas:   { clinica_id: number; data: string }[]
  fechamentos: { clinica_id: number; competencia: string; removido_em?: string | null }[]
}

/** Dias corridos de `de` até `ate` (YYYY-MM-DD). */
export function diasEntre(de: string, ate: string): number {
  const utc = (s: string) => {
    const [a, m, d] = s.slice(0, 10).split('-').map(Number)
    return Date.UTC(a, m - 1, d)
  }
  return Math.round((utc(ate) - utc(de)) / 86_400_000)
}

export function mesAnterior(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`
}

export function alertasFinanceiroClinicas(e: EntradaAlertasFinanceiro): AlertasFinanceiroClinicas {
  const nome = new Map(e.clinicas.map(c => [c.id, c.nome]))
  const nomeDe = (id: number) => nome.get(id) ?? `Clínica #${id}`

  // 1) Dinheiro aguardando o recibo assinado há 2 dias ou mais
  const aguardando_assinatura = e.lancamentos
    .filter(l => !l.cancelado_em && l.status === 'aguardando_assinatura')
    .map(l => ({
      id: l.id, clinica_id: l.clinica_id, clinica_nome: nomeDe(l.clinica_id),
      valor: Number(l.valor), data: l.data, dias: diasEntre(l.data, e.hoje),
    }))
    .filter(a => a.dias >= DIAS_ALERTA_AGUARDANDO)
    .sort((a, b) => b.dias - a.dias || a.id - b.id)

  // 2) Aluguel com falta vencido ou vencendo em até 5 dias
  const contratosPorClinica = new Map<number, (ContratoAluguel & { clinica_id: number })[]>()
  for (const c of e.contratos) {
    if (c.removido_em) continue
    contratosPorClinica.set(c.clinica_id, [...(contratosPorClinica.get(c.clinica_id) ?? []), c])
  }
  const aluguel_em_aberto: AlertaAluguelEmAberto[] = []
  contratosPorClinica.forEach((contratos, clinicaId) => {
    const lancs = e.lancamentos.filter(l => l.clinica_id === clinicaId)
    for (const m of situacaoAluguel(contratos, lancs, e.hoje).meses) {
      if (!(m.falta > 0)) continue
      if (!m.vencido && diasEntre(e.hoje, m.vencimento) > DIAS_ANTES_VENCIMENTO_ALUGUEL) continue
      aluguel_em_aberto.push({
        clinica_id: clinicaId, clinica_nome: nomeDe(clinicaId), competencia: m.competencia,
        falta: m.falta, vencimento: m.vencimento, vencido: m.vencido,
      })
    }
  })
  aluguel_em_aberto.sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.clinica_nome.localeCompare(b.clinica_nome, 'pt-BR'))

  // 3) Fechamento do mês anterior ainda não assinado (a partir do dia 5)
  const fechamento_pendente: AlertaFechamentoPendente[] = []
  if (Number(e.hoje.slice(8, 10)) >= DIA_COBRAR_FECHAMENTO) {
    const comp = mesAnterior(e.hoje.slice(0, 7))
    const doMes = (data: string) => data.slice(0, 7) === comp
    const comMovimento = new Set<number>()
    for (const c of e.cobrancas) if (doMes(c.data)) comMovimento.add(c.clinica_id)
    for (const l of e.lancamentos) if (!l.cancelado_em && doMes(l.data)) comMovimento.add(l.clinica_id)
    contratosPorClinica.forEach((contratos, clinicaId) => {
      if (competenciasAluguel(contratos, e.hoje).some(m => m.competencia === comp)) comMovimento.add(clinicaId)
    })
    const fechadas = new Set(e.fechamentos
      .filter(f => !f.removido_em && String(f.competencia).slice(0, 7) === comp)
      .map(f => f.clinica_id))
    comMovimento.forEach(id => {
      if (!fechadas.has(id)) fechamento_pendente.push({ clinica_id: id, clinica_nome: nomeDe(id), competencia: comp })
    })
    fechamento_pendente.sort((a, b) => a.clinica_nome.localeCompare(b.clinica_nome, 'pt-BR'))
  }

  return { aguardando_assinatura, aluguel_em_aberto, fechamento_pendente }
}
