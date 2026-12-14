// Quem recebe comissão de cada exame (migration v48).
//
// Cada exame da tabela de Preços (comissoes_exame) tem um valor por
// beneficiário, e pode pagar mais de um ao mesmo tempo:
//
//   comissao_laudo     → quem gerou o laudo (gravado em laudos.valor_comissao)
//   comissao_clinica   → clínica parceira (comissao_clinica_id / abate do repasse)
//   comissao_extracao  → vet que extraiu o sangue (agendamentos.comissao_extracao)
//
// Bioquímica, Teste Rápido e PCR são "agrupadores": a comissão da clínica deles
// mora em cada sub-exame (bioquimica_exames / testes_rapidos / exames_pcr), não aqui.
//
// Só funções puras (usadas também no front); as consultas ao banco ficam em
// comissao-exame-db.ts. Testes em __tests__/comissao-exame.test.ts.

export const AGRUPADORES = ['Bioquímica', 'Teste Rápido', 'PCR'] as const

export const ehAgrupador = (tipo: string) => (AGRUPADORES as readonly string[]).includes(tipo)

export interface ComissoesDoExame {
  tipo_exame:        string
  comissao_laudo:    number | null
  comissao_clinica:  number | null
  comissao_extracao: number | null
}

export const num = (v: number | string | null | undefined) => Number(v ?? 0) || 0

/**
 * O exame gera comissão para uma clínica parceira? Agrupadores sempre podem
 * gerar (o valor está nos sub-exames); os demais, quando comissao_clinica > 0.
 */
type ComClinica = Pick<ComissoesDoExame, 'tipo_exame' | 'comissao_clinica'>

export function geraComissaoClinica(tipo: string, tabela: ComClinica[]): boolean {
  if (ehAgrupador(tipo)) return true
  return num(tabela.find(c => c.tipo_exame === tipo)?.comissao_clinica) > 0
}

/** Algum dos exames gera comissão de clínica? Decide se pergunta qual clínica. */
export function algumGeraComissaoClinica(tipos: string[], tabela: ComClinica[]): boolean {
  return tipos.some(t => geraComissaoClinica(t, tabela))
}

/**
 * Agendamento feito pela própria clínica: ela recebe comissão quando algum
 * exame gera comissão de clínica E o tutor paga a BioPet direto. Se é a
 * clínica quem cobra do tutor, a comissão já sai do repasse (não fica devida).
 */
export function clinicaQueRecebeComissao(p: {
  tipos:                 string[]
  pagamentoResponsavel:  string | null | undefined
  clinicaId:             number
  tabela:                ComClinica[]
}): number | null {
  if (p.pagamentoResponsavel === 'clinica') return null
  return algumGeraComissaoClinica(p.tipos, p.tabela) ? p.clinicaId : null
}

/**
 * A BioPet deve a comissão à clínica (decisão de 16/10/2026):
 *  - só depois que a BioPet RECEBEU do tutor (status 'pago') — cobrança em
 *    aberto ou pet que faltou não geram dívida;
 *  - exame gratuito nunca gera comissão de clínica.
 * (Quando é a clínica quem cobra do tutor, a comissão sai do repasse e não
 * passa por aqui.)
 */
export function comissaoClinicaDevida(ag: {
  comissao_clinica_id:  number | null | undefined
  status_pagamento:     string | null | undefined
  forma_pagamento:      string | null | undefined
}): boolean {
  if (ag.comissao_clinica_id == null) return false
  if ((ag.forma_pagamento ?? '').toLowerCase() === 'gratuito') return false
  return ag.status_pagamento === 'pago'
}

export interface AgendamentoComissaoClinica {
  pagamento_responsavel:       string | null | undefined
  comissao_clinica_id:         number | null | undefined
  status_pagamento:            string | null | undefined
  forma_pagamento:             string | null | undefined
  agendamento_exames?:         { tipo_exame: string; comissao_clinica: number | null }[] | null
  agendamento_bioquimica?:     { comissao: number | null }[] | null
  agendamento_testes_rapidos?: { comissao: number | null }[] | null
  agendamento_pcr?:            { comissao: number | null }[] | null
}

/**
 * Comissão de clínica de UM laudo deste tipo, para o Dashboard › Por tipo de
 * exame. Dois casos, que aparecem em lugares diferentes:
 *  - 'repasse': a clínica cobrou do tutor, ficou com a comissão e repassou o
 *    líquido. Não é custo: a BioPet simplesmente recebeu menos → sai da RECEITA
 *    (o laudo grava o preço cheio). Exame gratuito não tem repasse.
 *  - 'devida': a BioPet recebeu direto e deve a comissão à clínica
 *    ({@link comissaoClinicaDevida}) → é custo, coluna "Com. clínica".
 * Agrupadores (Bioquímica, Teste Rápido, PCR) têm um laudo por agendamento:
 * soma os sub-exames. Os demais: valor de uma linha do tipo (exame múltiplo,
 * ex.: 2 Raio-X, gera um laudo por linha).
 */
export function comissaoClinicaDoLaudo(
  tipo: string,
  ag: AgendamentoComissaoClinica | null | undefined,
): { valor: number; caso: 'repasse' | 'devida' } | null {
  if (!ag) return null
  const gratuito = (ag.forma_pagamento ?? '').toLowerCase() === 'gratuito'
  const caso = ag.pagamento_responsavel === 'clinica'
    ? (gratuito ? null : 'repasse')
    : (comissaoClinicaDevida(ag) ? 'devida' : null)
  if (!caso) return null
  const soma = (rows: { comissao: number | null }[] | null | undefined) => (rows ?? []).reduce((s, r) => s + num(r.comissao), 0)
  let valor: number
  if (tipo === 'Bioquímica')        valor = soma(ag.agendamento_bioquimica)
  else if (tipo === 'Teste Rápido') valor = soma(ag.agendamento_testes_rapidos)
  else if (tipo === 'PCR')          valor = soma(ag.agendamento_pcr)
  else {
    const linhas = (ag.agendamento_exames ?? []).filter(e => e.tipo_exame === tipo)
    valor = linhas.length === 0 ? 0 : linhas.reduce((s, e) => s + num(e.comissao_clinica), 0) / linhas.length
  }
  return valor > 0 ? { valor, caso } : null
}

type RelNome = { nome: string } | { nome: string }[] | null | undefined
type ValorBanco = number | string | null | undefined

export interface AgendamentoItensComissao {
  agendamento_exames?:         { tipo_exame: string; comissao_clinica: ValorBanco }[] | null
  agendamento_testes_rapidos?: { comissao: ValorBanco; testes_rapidos?: RelNome }[] | null
  agendamento_bioquimica?:     { comissao: ValorBanco; bioquimica_exames?: RelNome }[] | null
  agendamento_pcr?:            { comissao: ValorBanco; exames_pcr?: RelNome }[] | null
}

/**
 * Comissão de clínica de um agendamento inteiro (relatório de clínicas e
 * financeiro das clínicas): soma os sub-exames com comissão > 0 (Teste Rápido,
 * Bioquímica, PCR) e as linhas de agendamento_exames com comissao_clinica > 0.
 * `nomes` traz só o que gera comissão (ex.: "FIV/FeLV", "PCR Erliquiose",
 * "Hemograma"). Não decide SE a comissão é devida — ver comissaoClinicaDevida.
 */
export function itensComissaoClinica(ag: AgendamentoItensComissao): { valor: number; nomes: string[] } {
  const lista = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : [])
  const nomeSub = (rel: RelNome) => (Array.isArray(rel) ? rel[0] : rel)?.nome
  const testes = lista(ag.agendamento_testes_rapidos).filter(t => Number(t.comissao ?? 0) > 0)
  const bio    = lista(ag.agendamento_bioquimica).filter(b => Number(b.comissao ?? 0) > 0)
  const pcr    = lista(ag.agendamento_pcr).filter(p => Number(p.comissao ?? 0) > 0)
  const exames = lista(ag.agendamento_exames).filter(e => Number(e.comissao_clinica ?? 0) > 0)
  const valor = testes.reduce((s, t) => s + Number(t.comissao ?? 0), 0)
    + bio.reduce((s, b) => s + Number(b.comissao ?? 0), 0)
    + pcr.reduce((s, p) => s + Number(p.comissao ?? 0), 0)
    + exames.reduce((s, e) => s + Number(e.comissao_clinica ?? 0), 0)
  const nomes = [
    ...testes.map(t => nomeSub(t.testes_rapidos)).filter((n): n is string => !!n),
    ...bio.map(b => nomeSub(b.bioquimica_exames)).filter((n): n is string => !!n),
    ...pcr.map(p => `PCR ${nomeSub(p.exames_pcr) ?? ''}`.trim()),
    ...exames.map(e => e.tipo_exame),
  ]
  return { valor, nomes }
}

/** Só o valor de {@link itensComissaoClinica}. */
export function valorComissaoClinicaAgendamento(ag: AgendamentoItensComissao): number {
  return itensComissaoClinica(ag).valor
}

/** Tipos de exame que pagam comissão ao vet da extração. */
export function tiposComExtracao(tabela: ComissoesDoExame[]): string[] {
  return tabela.filter(c => num(c.comissao_extracao) > 0).map(c => c.tipo_exame)
}

/** Comissão do vet da extração para um agendamento = soma dos seus exames. */
export function comissaoExtracaoDe(tiposDoAgendamento: string[], tabela: ComissoesDoExame[]): number {
  return tiposDoAgendamento.reduce(
    (s, t) => s + num(tabela.find(c => c.tipo_exame === t)?.comissao_extracao), 0)
}
