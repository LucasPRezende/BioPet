// Regras puras do financeiro das clínicas (aluguel, repasse, comissões).
//
// Sem banco e sem relógio: quem chama passa "hoje" (YYYY-MM-DD, fuso de
// Brasília) e os dados já carregados. Valores em reais na entrada/saída, mas
// toda soma é feita em centavos para não acumular erro de ponto flutuante.
//
// Contas são separadas e nunca se compensam (decisão da clínica, 14/12/2026):
//   repasse  → clínica deve à BioPet (exames que a clínica cobrou do tutor)
//   comissao → BioPet deve à clínica (comissão quando a BioPet recebeu direto)
//   aluguel  → BioPet deve à clínica (contrato cadastrado; só algumas clínicas)

import type { AnexoExtra } from './anexos'

export type Conta = 'repasse' | 'comissao' | 'aluguel'
export type TipoLancamento = 'pagamento' | 'pagamento_anterior' | 'saldo_inicial' | 'desconto'
export type FormaPagamento = 'pix' | 'dinheiro'
export type StatusLancamento = 'confirmado' | 'aguardando_assinatura'

export const CONTAS: readonly Conta[] = ['repasse', 'comissao', 'aluguel'] as const
/** Tipos de um lançamento avulso. 'desconto' fica fora: só existe dentro de um
 *  PIX dividido (pix-dividido.ts). */
export const TIPOS_LANCAMENTO: readonly TipoLancamento[] = ['pagamento', 'pagamento_anterior', 'saldo_inicial'] as const
export const FORMAS_PAGAMENTO: readonly FormaPagamento[] = ['pix', 'dinheiro'] as const

/** Quem deve a quem em cada conta (o saldo positivo é sempre nesse sentido). */
export const SENTIDO_CONTA: Record<Conta, 'clinica_para_biopet' | 'biopet_para_clinica'> = {
  repasse:  'clinica_para_biopet',
  comissao: 'biopet_para_clinica',
  aluguel:  'biopet_para_clinica',
}

export const NOME_CONTA: Record<Conta, string> = {
  repasse:  'Repasse dos exames',
  comissao: 'Comissões',
  aluguel:  'Aluguel',
}

/** Mesmo teto dos pagamentos de comissão (regra 9.4). */
export const VALOR_MAXIMO_LANCAMENTO = 100_000

export interface Lancamento {
  id:                  number
  clinica_id:          number
  conta:               Conta
  tipo:                TipoLancamento
  valor:               number
  data:                string            // YYYY-MM-DD
  forma:               FormaPagamento | null
  status:              StatusLancamento
  comprovante_arquivo: string | null
  observacao:          string | null
  cancelado_em:        string | null
  /** PIX dividido: mesmo id em todas as partes e descontos do mesmo PIX. */
  grupo_id?:           string | null
  /** Valor total do PIX dividido. */
  grupo_total?:        number | null
  /** Anexos extras (16.18); num PIX dividido, iguais em todas as linhas. */
  anexos?:             AnexoExtra[] | null
}

/** Algo devido numa conta: um exame, um mês de aluguel ou o saldo inicial. */
export interface Cobranca {
  chave:           string           // 'ag:123' | 'aluguel:2026-12' | 'saldo:45'
  data:            string           // YYYY-MM-DD — ordena a fila de baixa
  valor:           number
  descricao:       string
  agendamento_id?: number
  competencia?:    string           // YYYY-MM (aluguel)
}

// ── Dinheiro ────────────────────────────────────────────────────────────────

export function centavos(v: number): number {
  return Math.round(Number(v) * 100)
}

export function reais(c: number): number {
  return Math.round(c) / 100
}

// ── Datas (strings YYYY-MM-DD, sem fuso) ────────────────────────────────────

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/
const RE_MES  = /^\d{4}-\d{2}$/

export function dataValida(s: unknown): s is string {
  if (typeof s !== 'string' || !RE_DATA.test(s)) return false
  const [a, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(a, m - 1, d))
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function mesValido(s: unknown): s is string {
  if (typeof s !== 'string' || !RE_MES.test(s)) return false
  const m = Number(s.slice(5, 7))
  return m >= 1 && m <= 12
}

export function ultimoDiaDoMes(mes: string): number {
  const [a, m] = mes.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).getUTCDate()
}

export function proximoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`
}

/** Segunda a domingo da semana que contém a data. */
export function semanaDe(data: string): { inicio: string; fim: string } {
  const [a, m, d] = data.split('-').map(Number)
  const dt = new Date(Date.UTC(a, m - 1, d))
  const diaSemana = (dt.getUTCDay() + 6) % 7 // 0 = segunda
  const ini = new Date(dt); ini.setUTCDate(dt.getUTCDate() - diaSemana)
  const fim = new Date(ini); fim.setUTCDate(ini.getUTCDate() + 6)
  return { inicio: ini.toISOString().slice(0, 10), fim: fim.toISOString().slice(0, 10) }
}

// ── Lançamentos ─────────────────────────────────────────────────────────────

/** Só lançamento confirmado e não cancelado mexe no saldo. Dinheiro
 *  "aguardando_assinatura" fica de fora até o recibo assinado ser anexado. */
export function contaNoSaldo(l: Pick<Lancamento, 'status' | 'cancelado_em'>): boolean {
  return !l.cancelado_em && l.status === 'confirmado'
}

/** O que abate a conta: pagamentos (inclusive os anteriores ao sistema) e
 *  descontos de um PIX dividido. */
export function ehPagamento(l: Pick<Lancamento, 'tipo'>): boolean {
  return l.tipo === 'pagamento' || l.tipo === 'pagamento_anterior' || l.tipo === 'desconto'
}

/** Saldo inicial vira uma cobrança (sempre a primeira da fila de baixa). */
export function cobrancasDeSaldoInicial(lancamentos: Lancamento[], conta: Conta): Cobranca[] {
  return lancamentos
    .filter(l => l.conta === conta && l.tipo === 'saldo_inicial' && contaNoSaldo(l))
    .map(l => ({
      chave: `saldo:${l.id}`,
      data: l.data,
      valor: Number(l.valor),
      descricao: l.observacao?.trim() ? `Saldo inicial — ${l.observacao.trim()}` : 'Saldo inicial',
    }))
}

export interface NovoLancamentoInput {
  conta:           unknown
  tipo:            unknown
  valor:           unknown           // já convertido por parseMoeda
  data:            unknown
  forma?:          unknown
  observacao?:     unknown
  temArquivo:      boolean
  assinado_por?:   unknown
}

/**
 * Valida um lançamento novo. Devolve a mensagem de erro (para a usuária) ou
 * null se estiver tudo certo.
 *  - valor > 0 e ≤ R$ 100.000; data válida e não futura;
 *  - pagamento exige forma; PIX exige comprovante;
 *  - dinheiro com arquivo é o recibo já assinado: exige quem assinou;
 *  - pagamento anterior / saldo inicial exigem observação (de onde veio).
 */
export function validarNovoLancamento(input: NovoLancamentoInput, hoje: string): string | null {
  if (!CONTAS.includes(input.conta as Conta)) return 'Conta inválida.'
  if (!TIPOS_LANCAMENTO.includes(input.tipo as TipoLancamento)) return 'Tipo de lançamento inválido.'
  const valor = Number(input.valor)
  if (!Number.isFinite(valor) || valor <= 0) return 'Informe um valor maior que zero.'
  if (valor > VALOR_MAXIMO_LANCAMENTO) return 'Valor acima do limite de R$ 100.000,00.'
  if (!dataValida(input.data)) return 'Data inválida.'
  if (input.data > hoje) return 'A data não pode ser no futuro.'

  const obs = typeof input.observacao === 'string' ? input.observacao.trim() : ''
  if (input.tipo === 'pagamento') {
    if (!FORMAS_PAGAMENTO.includes(input.forma as FormaPagamento)) return 'Escolha a forma: PIX ou dinheiro.'
    if (input.forma === 'pix' && !input.temArquivo) return 'Anexe o comprovante do PIX.'
    if (input.forma === 'dinheiro' && input.temArquivo) {
      const ass = typeof input.assinado_por === 'string' ? input.assinado_por.trim() : ''
      if (!ass) return 'Informe quem assinou o recibo pela clínica.'
    }
  } else {
    if (!obs) return 'Explique de onde vem esse valor (observação obrigatória).'
  }
  return null
}

/** Status com que o lançamento nasce. */
export function statusInicial(tipo: TipoLancamento, forma: FormaPagamento | null, temArquivo: boolean): StatusLancamento {
  if (tipo === 'pagamento' && forma === 'dinheiro' && !temArquivo) return 'aguardando_assinatura'
  return 'confirmado'
}

export function validarCancelamento(l: Pick<Lancamento, 'cancelado_em'>, motivo: unknown): string | null {
  if (l.cancelado_em) return 'Esse lançamento já foi cancelado.'
  if (typeof motivo !== 'string' || !motivo.trim()) return 'Informe o motivo do cancelamento.'
  return null
}

/** Anexar o recibo assinado: só em dinheiro aguardando e não cancelado. */
export function validarReciboAssinado(
  l: Pick<Lancamento, 'forma' | 'status' | 'cancelado_em'>,
  assinadoPor: unknown,
  temArquivo: boolean,
): string | null {
  if (l.cancelado_em) return 'Esse lançamento foi cancelado.'
  if (l.forma !== 'dinheiro' || l.status !== 'aguardando_assinatura') return 'Esse lançamento não está aguardando recibo assinado.'
  if (!temArquivo) return 'Anexe a foto ou o PDF do recibo assinado.'
  if (typeof assinadoPor !== 'string' || !assinadoPor.trim()) return 'Informe quem assinou o recibo pela clínica.'
  return null
}

// ── Saldo e baixa (fila: o mais antigo primeiro) ────────────────────────────

// Número do fim da chave ('ag:99' → 99, 'saldo:7' → 7); null se não for número.
function idDaChave(chave: string): number | null {
  const m = /^(?:ag|saldo):(\d+)$/.exec(chave)
  return m ? Number(m[1]) : null
}

/** Desempate no mesmo dia: mesmo prefixo com id numérico compara o número
 *  ('ag:99' antes de 'ag:100'); o resto, pelo texto da chave. */
function compararChaves(a: string, b: string): number {
  const ia = idDaChave(a)
  const ib = idDaChave(b)
  if (ia !== null && ib !== null && a.split(':')[0] === b.split(':')[0]) return ia - ib
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Ordem da fila de baixa:
 *  1. saldo inicial SEMPRE primeiro, qualquer que seja a data (é dívida de
 *     antes do sistema); entre eles, por data e depois por id;
 *  2. o resto por data; no mesmo dia, exame de número menor primeiro.
 */
function ordenarFila(cobrancas: Cobranca[]): Cobranca[] {
  const ehSaldo = (c: Cobranca) => (c.chave.startsWith('saldo:') ? 0 : 1)
  return cobrancas.slice().sort((a, b) =>
    ehSaldo(a) - ehSaldo(b)
    || (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)
    || compararChaves(a.chave, b.chave))
}

export interface Alocacao {
  /** Cobranças totalmente pagas. */
  quitadas: Set<string>
  /** Quanto foi pago de cada cobrança (centavos convertidos para reais). */
  pagoPorCobranca: Map<string, number>
  /** Pago além de tudo que é devido (crédito para o que vier). */
  credito: number
}

/** Distribui o total pago pelas cobranças, da mais antiga para a mais nova. */
export function alocarPagamentos(cobrancas: Cobranca[], totalPago: number): Alocacao {
  let resta = centavos(totalPago)
  const quitadas = new Set<string>()
  const pagoPorCobranca = new Map<string, number>()
  for (const c of ordenarFila(cobrancas)) {
    const v = centavos(c.valor)
    if (v <= 0) { quitadas.add(c.chave); pagoPorCobranca.set(c.chave, 0); continue }
    const usa = Math.max(0, Math.min(resta, v))
    resta -= usa
    pagoPorCobranca.set(c.chave, reais(usa))
    if (usa === v) quitadas.add(c.chave)
  }
  return { quitadas, pagoPorCobranca, credito: reais(Math.max(0, resta)) }
}

export interface SaldoConta {
  devido:  number   // soma das cobranças (inclui saldo inicial)
  pago:    number   // pagamentos confirmados (e descontos)
  saldo:   number   // devido − pago; negativo = pago a mais (crédito)
  aguardando: number // dinheiro aguardando recibo assinado (fora do saldo)
}

export function saldoDaConta(cobrancas: Cobranca[], lancamentos: Lancamento[], conta: Conta): SaldoConta {
  const devido = cobrancas.reduce((s, c) => s + centavos(c.valor), 0)
  const daConta = lancamentos.filter(l => l.conta === conta && ehPagamento(l))
  const pago = daConta.filter(contaNoSaldo).reduce((s, l) => s + centavos(l.valor), 0)
  const aguardando = daConta
    .filter(l => !l.cancelado_em && l.status === 'aguardando_assinatura')
    .reduce((s, l) => s + centavos(l.valor), 0)
  return { devido: reais(devido), pago: reais(pago), saldo: reais(devido - pago), aguardando: reais(aguardando) }
}

/** Total pago (confirmado) numa conta. */
export function totalPago(lancamentos: Lancamento[], conta: Conta): number {
  return reais(lancamentos
    .filter(l => l.conta === conta && ehPagamento(l) && contaNoSaldo(l))
    .reduce((s, l) => s + centavos(l.valor), 0))
}

// ── Baixa dos exames (repasse / comissão) ───────────────────────────────────

export interface EstadoBaixaExame {
  agendamento_id: number
  confirmado:     boolean   // repasse_confirmado / comissao_clinica_confirmada
  via_extrato:    boolean   // repasse_via_extrato / comissao_via_extrato
}

/**
 * Compara a alocação com o estado gravado e diz o que mudar:
 *  - marcar: exame quitado pelo extrato que ainda não está confirmado;
 *  - desmarcar: exame que o extrato tinha confirmado e não está mais quitado
 *    (pagamento cancelado). Nunca desmarca o que foi confirmado fora do extrato.
 */
export function diferencaBaixas(
  estados: EstadoBaixaExame[],
  quitadas: Set<string>,
): { marcar: number[]; desmarcar: number[] } {
  const marcar: number[] = []
  const desmarcar: number[] = []
  for (const e of estados) {
    const quitado = quitadas.has(`ag:${e.agendamento_id}`)
    if (quitado && !e.confirmado) marcar.push(e.agendamento_id)
    else if (!quitado && e.confirmado && e.via_extrato) desmarcar.push(e.agendamento_id)
  }
  return { marcar, desmarcar }
}

/** Exame confirmado fora do extrato já foi acertado: não entra na conta. */
export function exameEntraNaConta(e: { confirmado: boolean; via_extrato: boolean }): boolean {
  return !(e.confirmado && !e.via_extrato)
}

/** Status de pagamento do agendamento que conta como repasse devido. */
export const STATUS_REPASSE_DEVIDO = ['a_receber', 'pago_clinica'] as const

// ── Aluguel ─────────────────────────────────────────────────────────────────

export interface ContratoAluguel {
  id:              number
  valor:           number
  dia_vencimento:  number | null   // null = último dia do mês
  vigencia_inicio: string          // YYYY-MM-01
  removido_em?:    string | null
}

export interface CompetenciaAluguel {
  competencia: string      // YYYY-MM
  valor:       number
  vencimento:  string      // YYYY-MM-DD
  contrato_id: number
}

/** Meses de aluguel devidos do primeiro contrato até o mês de hoje (inclusive).
 *  Cada mês usa o contrato vigente mais recente (reajuste = contrato novo). */
export function competenciasAluguel(contratos: ContratoAluguel[], hoje: string): CompetenciaAluguel[] {
  const ativos = contratos
    .filter(c => !c.removido_em && dataValida(c.vigencia_inicio))
    .sort((a, b) => a.vigencia_inicio.localeCompare(b.vigencia_inicio))
  if (ativos.length === 0) return []
  const mesHoje = hoje.slice(0, 7)
  const out: CompetenciaAluguel[] = []
  let mes = ativos[0].vigencia_inicio.slice(0, 7)
  let guarda = 0
  while (mes <= mesHoje && guarda++ < 600) {
    let vigente: ContratoAluguel | undefined
    for (const c of ativos) if (c.vigencia_inicio.slice(0, 7) <= mes) vigente = c
    if (vigente) {
      const ultimo = ultimoDiaDoMes(mes)
      const dia = vigente.dia_vencimento ? Math.min(vigente.dia_vencimento, ultimo) : ultimo
      out.push({
        competencia: mes,
        valor: Number(vigente.valor),
        vencimento: `${mes}-${String(dia).padStart(2, '0')}`,
        contrato_id: vigente.id,
      })
    }
    mes = proximoMes(mes)
  }
  return out
}

export function cobrancasDeAluguel(competencias: CompetenciaAluguel[]): Cobranca[] {
  return competencias.map(c => ({
    chave: `aluguel:${c.competencia}`,
    data: `${c.competencia}-01`,
    valor: c.valor,
    descricao: `Aluguel ${c.competencia.slice(5, 7)}/${c.competencia.slice(0, 4)}`,
    competencia: c.competencia,
  }))
}

export type SituacaoMes = 'quitado' | 'parcial' | 'em_aberto'

export interface SituacaoAluguelMes extends CompetenciaAluguel {
  pago:     number
  falta:    number
  situacao: SituacaoMes
  vencido:  boolean
}

export interface SituacaoAluguel {
  meses:          SituacaoAluguelMes[]   // do mais antigo ao mais novo
  saldo:          SaldoConta
  credito:        number                 // pago além dos meses já devidos
  pagoNaSemana:   number                 // pagamentos confirmados na semana de hoje
  semana:         { inicio: string; fim: string }
}

/** Situação mês a mês: os pagamentos (inclusive semanais) abatem o mês mais
 *  antigo em aberto; o que passar vira crédito para o mês seguinte. */
export function situacaoAluguel(
  contratos: ContratoAluguel[],
  lancamentos: Lancamento[],
  hoje: string,
): SituacaoAluguel {
  const comps = competenciasAluguel(contratos, hoje)
  const cobrancas = [...cobrancasDeSaldoInicial(lancamentos, 'aluguel'), ...cobrancasDeAluguel(comps)]
  const pago = totalPago(lancamentos, 'aluguel')
  const aloc = alocarPagamentos(cobrancas, pago)
  const meses: SituacaoAluguelMes[] = comps.map(c => {
    const pagoMes = aloc.pagoPorCobranca.get(`aluguel:${c.competencia}`) ?? 0
    const falta = reais(centavos(c.valor) - centavos(pagoMes))
    const situacao: SituacaoMes = falta <= 0 ? 'quitado' : pagoMes > 0 ? 'parcial' : 'em_aberto'
    return { ...c, pago: pagoMes, falta: Math.max(0, falta), situacao, vencido: falta > 0 && hoje > c.vencimento }
  })
  const semana = semanaDe(hoje)
  const pagoNaSemana = reais(lancamentos
    // Desconto abate o mês, mas não é dinheiro pago na semana
    .filter(l => l.conta === 'aluguel' && ehPagamento(l) && l.tipo !== 'desconto' && contaNoSaldo(l) && l.data >= semana.inicio && l.data <= semana.fim)
    .reduce((s, l) => s + centavos(l.valor), 0))
  return {
    meses,
    saldo: saldoDaConta(cobrancas, lancamentos, 'aluguel'),
    credito: aloc.credito,
    pagoNaSemana,
    semana,
  }
}

// ── Extrato com saldo corrido ───────────────────────────────────────────────

/** Descrição de um lançamento só pela forma, sem a observação interna
 *  (é o que a clínica vê no portal e no fechamento). */
export function descricaoBaseLancamento(l: Pick<Lancamento, 'tipo' | 'forma' | 'grupo_id'>): string {
  if (l.tipo === 'saldo_inicial') return 'Saldo inicial'
  if (l.tipo === 'desconto') return 'Desconto'
  if (l.tipo === 'pagamento_anterior') return 'Pagamento anterior ao sistema'
  if (l.grupo_id) return 'Pagamento PIX (dividido)'
  return l.forma === 'pix' ? 'Pagamento PIX' : 'Pagamento em dinheiro'
}

export interface LinhaExtrato {
  data:          string
  descricao:     string
  tipo:          'cobranca' | 'pagamento' | 'aguardando' | 'cancelado'
  valor:         number
  /** Saldo depois da linha (só muda em cobrança e pagamento confirmado). */
  saldo:         number
  chave:         string            // cobrança: chave; lançamento: 'lanc:<id>'
  lancamento_id?: number
  agendamento_id?: number
}

export interface Extrato {
  saldoAnterior: number
  linhas:        LinhaExtrato[]
  saldoFinal:    number
}

/**
 * Extrato de uma conta num período. O saldo anterior soma tudo antes de
 * `inicio`; a lista traz o período, em ordem de data (cobranças antes de
 * pagamentos no mesmo dia). Lançamentos cancelados (inclusive saldo inicial)
 * e dinheiro aguardando aparecem na lista mas não mexem no saldo.
 */
export function extratoDaConta(
  cobrancas: Cobranca[],
  lancamentos: Lancamento[],
  conta: Conta,
  periodo: { inicio: string; fim: string },
): Extrato {
  type Ev = LinhaExtrato & { ordem: number; afeta: number }
  const eventos: Ev[] = []
  for (const c of cobrancas) {
    eventos.push({
      data: c.data, descricao: c.descricao, tipo: 'cobranca', valor: c.valor, saldo: 0,
      chave: c.chave, agendamento_id: c.agendamento_id, ordem: 0, afeta: centavos(c.valor),
    })
  }
  for (const l of lancamentos) {
    if (l.conta !== conta) continue
    const base = descricaoBaseLancamento(l)
    const descricao = l.observacao?.trim() ? `${base} — ${l.observacao.trim()}` : base
    if (l.tipo === 'saldo_inicial') {
      // O ativo já entrou como cobrança; o cancelado fica na lista, riscado,
      // sem mexer no saldo (16.9).
      if (!l.cancelado_em) continue
      eventos.push({
        data: l.data, descricao, tipo: 'cancelado', valor: Number(l.valor), saldo: 0,
        chave: `lanc:${l.id}`, lancamento_id: l.id, ordem: 1, afeta: 0,
      })
      continue
    }
    const tipo: LinhaExtrato['tipo'] = l.cancelado_em ? 'cancelado'
      : l.status === 'aguardando_assinatura' ? 'aguardando' : 'pagamento'
    eventos.push({
      data: l.data, descricao,
      tipo, valor: Number(l.valor), saldo: 0, chave: `lanc:${l.id}`, lancamento_id: l.id,
      ordem: 1, afeta: tipo === 'pagamento' ? -centavos(l.valor) : 0,
    })
  }
  eventos.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : a.ordem - b.ordem || compararChaves(a.chave, b.chave))

  let saldo = 0
  let saldoAnterior = 0
  const linhas: LinhaExtrato[] = []
  for (const e of eventos) {
    if (e.data > periodo.fim) continue
    saldo += e.afeta
    if (e.data < periodo.inicio) { saldoAnterior = saldo; continue }
    const { ordem: _o, afeta: _a, ...linha } = e
    linhas.push({ ...linha, saldo: reais(saldo) })
  }
  return { saldoAnterior: reais(saldoAnterior), linhas, saldoFinal: reais(saldo) }
}
