// Carregamento do financeiro das clínicas (servidor).
//
// Junta o que vem do banco (agendamentos, lançamentos, contratos de aluguel,
// fechamentos) e monta saldo/extrato/situação com as regras puras de
// regras.ts. A parte que transforma agendamento em cobrança é pura e
// exportada (cobrancasRepasse / cobrancasComissao) para os testes; as
// consultas já filtram no banco e o mesmo filtro é refeito aqui em JS.

import 'server-only'
import { anexosAtivos, type AnexoExtra } from './anexos'
import { supabase } from '@/lib/supabase'
import { comissaoClinicaDevida, itensComissaoClinica, type AgendamentoItensComissao } from '@/lib/comissao-exame'
import {
  STATUS_REPASSE_DEVIDO, alocarPagamentos, cobrancasDeAluguel, cobrancasDeSaldoInicial,
  competenciasAluguel, diferencaBaixas, exameEntraNaConta, extratoDaConta, saldoDaConta,
  situacaoAluguel, totalPago, ultimoDiaDoMes,
  type Cobranca, type Conta, type ContratoAluguel, type EstadoBaixaExame, type Extrato,
  type Lancamento, type SaldoConta, type SituacaoAluguel,
} from './regras'

// ── Tipos ────────────────────────────────────────────────────────────────────

/** Linha de clinica_lancamentos como vem do banco. */
export interface LancamentoRow extends Lancamento {
  comprovante_mime:   string | null
  comprovante_sha256: string | null
  pix_id_transacao:   string | null
  assinado_por:       string | null
  leitura_ia:         unknown
  criado_por:         number | null
  criado_em:          string
  confirmado_em:      string | null
  confirmado_por:     number | null
  cancelado_por:      number | null
  cancelado_motivo:   string | null
}

export interface LancamentoView extends LancamentoRow {
  criado_por_nome:    string | null
  cancelado_por_nome: string | null
  confirmado_por_nome: string | null
  tem_comprovante:    boolean
  anexos:             AnexoExtra[]
}

export interface FechamentoView {
  id:              number
  competencia:     string   // YYYY-MM
  assinado_por:    string | null
  observacao:      string | null
  criado_em:       string
  criado_por_nome: string | null
}

export interface ContaExtrato {
  saldo:   SaldoConta
  extrato: Extrato
}

export interface ContaAluguelView extends ContaExtrato {
  situacao:  SituacaoAluguel
  contratos: ContratoAluguel[]
}

export interface Periodo { inicio: string; fim: string }

export interface FinanceiroClinica {
  clinica: { id: number; nome: string }
  hoje:    string
  periodo: Periodo
  contas: {
    repasse:  ContaExtrato
    comissao: ContaExtrato
    aluguel:  ContaAluguelView | null
  }
  lancamentos: LancamentoView[]
  fechamentos: FechamentoView[]
}

export interface ResumoClinica {
  clinica_id:   number
  clinica_nome: string
  tem_aluguel:  boolean
  contas: {
    repasse:  SaldoConta
    comissao: SaldoConta
    aluguel:  SaldoConta | null
  }
  /** Quantidade de lançamentos em dinheiro aguardando o recibo assinado. */
  aguardando_assinatura: number
}

type Rel<T> = T | T[] | null | undefined

/** Agendamento com o que o financeiro precisa (repasse e comissão). */
export interface AgendamentoFinanceiro extends AgendamentoItensComissao {
  id:                          number
  clinica_id:                  number | null
  comissao_clinica_id:         number | null
  status:                      string | null
  status_pagamento:            string | null
  forma_pagamento:             string | null
  pagamento_responsavel:       string | null
  valor:                       number | string | null
  data_hora:                   string
  tipo_exame:                  string | null
  repasse_confirmado:          boolean | null
  repasse_via_extrato:         boolean | null
  comissao_clinica_confirmada: boolean | null
  comissao_via_extrato:        boolean | null
  pets?:                       Rel<{ nome: string | null }>
}

// ── Datas ────────────────────────────────────────────────────────────────────

/** "Hoje" no fuso de Brasília (YYYY-MM-DD). */
export function hojeBrasilia(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
}

/** Primeiro e último dia do mês (YYYY-MM). */
export function periodoDoMes(mes: string): Periodo {
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimoDiaDoMes(mes)).padStart(2, '0')}` }
}

// ── Agendamento → cobrança (puro) ────────────────────────────────────────────

const STATUS_FORA = ['cancelado', 'faltou']

const umDe = <T,>(v: Rel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))

function descricaoExame(ag: AgendamentoFinanceiro, exame?: string): string {
  const pet = umDe(ag.pets)?.nome?.trim() || 'Pet'
  const ex = (exame ?? ag.tipo_exame ?? '').trim() || 'Exame'
  return `${pet} — ${ex}`
}

/** Data do exame: data_hora é timestamp sem fuso, já em horário de Brasília. */
const dataDoExame = (ag: Pick<AgendamentoFinanceiro, 'data_hora'>) => String(ag.data_hora ?? '').slice(0, 10)

/**
 * O exame é um repasse devido pela clínica (antes de ver se já foi pago):
 * a clínica cobrou do tutor, exame não cancelado/faltou, status de pagamento
 * "a receber" ou "pago à clínica", valor > 0, já aconteceu (data ≤ hoje) e não
 * foi acertado fora do extrato.
 */
export function repasseEntraNaConta(ag: AgendamentoFinanceiro, clinicaId: number, hoje: string): boolean {
  if (ag.clinica_id !== clinicaId) return false
  if (ag.pagamento_responsavel !== 'clinica') return false
  if (STATUS_FORA.includes(ag.status ?? '')) return false
  if (!(STATUS_REPASSE_DEVIDO as readonly string[]).includes(ag.status_pagamento ?? '')) return false
  if (!(Number(ag.valor ?? 0) > 0)) return false
  const data = dataDoExame(ag)
  if (!data || data > hoje) return false
  return exameEntraNaConta({ confirmado: !!ag.repasse_confirmado, via_extrato: !!ag.repasse_via_extrato })
}

/**
 * A comissão do exame é devida pela BioPet à clínica: comissão devida
 * (BioPet recebeu do tutor, não gratuito), não cancelado/faltou, valor de
 * comissão > 0, já aconteceu (data ≤ hoje) e não foi acertada fora do extrato.
 */
export function comissaoEntraNaConta(ag: AgendamentoFinanceiro, clinicaId: number, hoje: string): boolean {
  if (ag.comissao_clinica_id !== clinicaId) return false
  if (STATUS_FORA.includes(ag.status ?? '')) return false
  if (!comissaoClinicaDevida(ag)) return false
  if (!(itensComissaoClinica(ag).valor > 0)) return false
  const data = dataDoExame(ag)
  if (!data || data > hoje) return false
  return exameEntraNaConta({ confirmado: !!ag.comissao_clinica_confirmada, via_extrato: !!ag.comissao_via_extrato })
}

export function cobrancasRepasse(ags: AgendamentoFinanceiro[], clinicaId: number, hoje: string): Cobranca[] {
  return ags
    .filter(ag => repasseEntraNaConta(ag, clinicaId, hoje))
    .map(ag => ({
      chave: `ag:${ag.id}`,
      data: dataDoExame(ag),
      valor: Number(ag.valor),
      descricao: descricaoExame(ag),
      agendamento_id: ag.id,
    }))
}

export function cobrancasComissao(ags: AgendamentoFinanceiro[], clinicaId: number, hoje: string): Cobranca[] {
  return ags
    .filter(ag => comissaoEntraNaConta(ag, clinicaId, hoje))
    .map(ag => {
      const itens = itensComissaoClinica(ag)
      return {
        chave: `ag:${ag.id}`,
        data: dataDoExame(ag),
        valor: Math.round(itens.valor * 100) / 100,
        descricao: descricaoExame(ag, itens.nomes.join(', ') || undefined),
        agendamento_id: ag.id,
      }
    })
}

/** Estado de baixa dos exames que estão na conta (para diferencaBaixas). */
export function estadosBaixa(
  ags: AgendamentoFinanceiro[],
  conta: 'repasse' | 'comissao',
  clinicaId: number,
  hoje: string,
): EstadoBaixaExame[] {
  const entra = conta === 'repasse' ? repasseEntraNaConta : comissaoEntraNaConta
  return ags
    .filter(ag => entra(ag, clinicaId, hoje))
    .map(ag => conta === 'repasse'
      ? { agendamento_id: ag.id, confirmado: !!ag.repasse_confirmado, via_extrato: !!ag.repasse_via_extrato }
      : { agendamento_id: ag.id, confirmado: !!ag.comissao_clinica_confirmada, via_extrato: !!ag.comissao_via_extrato })
}

/** Cobranças de uma conta: saldo inicial + exames (repasse/comissão) ou meses (aluguel). */
export function cobrancasDaConta(
  conta: Conta,
  p: { ags: AgendamentoFinanceiro[]; lancamentos: Lancamento[]; contratos: ContratoAluguel[]; clinicaId: number; hoje: string },
): Cobranca[] {
  const iniciais = cobrancasDeSaldoInicial(p.lancamentos, conta)
  if (conta === 'repasse')  return [...iniciais, ...cobrancasRepasse(p.ags, p.clinicaId, p.hoje)]
  if (conta === 'comissao') return [...iniciais, ...cobrancasComissao(p.ags, p.clinicaId, p.hoje)]
  return [...iniciais, ...cobrancasDeAluguel(competenciasAluguel(p.contratos, p.hoje))]
}

/** A clínica tem a conta de aluguel? Contrato ativo, ou lançamento de aluguel
 *  ainda válido (para nada sumir se o contrato for removido). */
export function temContaAluguel(contratos: ContratoAluguel[], lancamentos: Lancamento[]): boolean {
  return contratos.some(c => !c.removido_em) ||
    lancamentos.some(l => l.conta === 'aluguel' && !l.cancelado_em)
}

// ── Banco ────────────────────────────────────────────────────────────────────

const PAGE = 1000

/**
 * Busca todas as linhas paginando (o PostgREST corta em 1000). `build` monta
 * a consulta de novo a cada página com `.range(from, to)`. Com `limite`, para
 * ao chegar nele (e devolve no máximo `limite` linhas).
 */
export async function todas<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  limite = Infinity,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < limite; from += PAGE) {
    const to = Math.min(from + PAGE, limite) - 1
    const { data, error } = await build(from, to)
    if (error) throw new Error(error.message)
    const linhas = (Array.isArray(data) ? data : []) as T[]
    out.push(...linhas)
    if (linhas.length < to - from + 1) break
  }
  return out.length > limite ? out.slice(0, limite) : out
}

const SELECT_AG_BASE = `
  id, clinica_id, comissao_clinica_id, status, status_pagamento, forma_pagamento, pagamento_responsavel,
  valor, data_hora, tipo_exame, repasse_confirmado, repasse_via_extrato, comissao_clinica_confirmada,
  comissao_via_extrato, pets(nome)`

const SELECT_AG_COMISSAO = `${SELECT_AG_BASE},
  agendamento_exames(tipo_exame, comissao_clinica),
  agendamento_testes_rapidos(comissao, testes_rapidos(nome)),
  agendamento_bioquimica(comissao, bioquimica_exames(nome)),
  agendamento_pcr(comissao, exames_pcr(nome))`

export const SELECT_LANCAMENTO = `
  id, clinica_id, conta, tipo, valor, data, forma, status, comprovante_arquivo, comprovante_mime,
  comprovante_sha256, pix_id_transacao, assinado_por, leitura_ia, observacao, criado_por, criado_em,
  confirmado_em, confirmado_por, cancelado_em, cancelado_por, cancelado_motivo, grupo_id, grupo_total, anexos`

/** Agendamentos que podem ser repasse devido (de uma clínica ou de todas). */
export async function carregarAgendamentosRepasse(clinicaId?: number): Promise<AgendamentoFinanceiro[]> {
  return todas<AgendamentoFinanceiro>((a, b) => {
    let q = supabase.from('agendamentos').select(SELECT_AG_BASE)
      .eq('pagamento_responsavel', 'clinica')
      .in('status_pagamento', [...STATUS_REPASSE_DEVIDO])
      .not('status', 'in', '("cancelado","faltou")')
      .gt('valor', 0)
      // Confirmado fora do extrato não entra (já foi acertado)
      .or('repasse_confirmado.is.null,repasse_confirmado.eq.false,repasse_via_extrato.eq.true')
    q = clinicaId != null ? q.eq('clinica_id', clinicaId) : q.not('clinica_id', 'is', null)
    return q.order('id').range(a, b)
  })
}

/** Agendamentos que podem ter comissão devida (de uma clínica ou de todas). */
export async function carregarAgendamentosComissao(clinicaId?: number): Promise<AgendamentoFinanceiro[]> {
  return todas<AgendamentoFinanceiro>((a, b) => {
    let q = supabase.from('agendamentos').select(SELECT_AG_COMISSAO)
      .eq('status_pagamento', 'pago')
      .not('status', 'in', '("cancelado","faltou")')
      .or('comissao_clinica_confirmada.eq.false,comissao_via_extrato.eq.true')
    q = clinicaId != null ? q.eq('comissao_clinica_id', clinicaId) : q.not('comissao_clinica_id', 'is', null)
    return q.order('id').range(a, b)
  })
}

export async function carregarLancamentos(clinicaId?: number, conta?: Conta): Promise<LancamentoRow[]> {
  const linhas = await todas<LancamentoRow>((a, b) => {
    let q = supabase.from('clinica_lancamentos').select(SELECT_LANCAMENTO)
    if (clinicaId != null) q = q.eq('clinica_id', clinicaId)
    if (conta) q = q.eq('conta', conta)
    return q.order('data').order('id').range(a, b)
  })
  return linhas
    .filter(l => (clinicaId == null || l.clinica_id === clinicaId) && (!conta || l.conta === conta))
    .map(l => ({ ...l, valor: Number(l.valor) }))
}

export async function carregarContratos(clinicaId?: number): Promise<(ContratoAluguel & { clinica_id: number; observacao: string | null; criado_em: string })[]> {
  const linhas = await todas<ContratoAluguel & { clinica_id: number; observacao: string | null; criado_em: string }>((a, b) => {
    let q = supabase.from('clinica_aluguel')
      .select('id, clinica_id, valor, dia_vencimento, vigencia_inicio, observacao, criado_em, removido_em')
      .is('removido_em', null)
    if (clinicaId != null) q = q.eq('clinica_id', clinicaId)
    return q.order('vigencia_inicio').range(a, b)
  })
  return linhas
    .filter(c => !c.removido_em && (clinicaId == null || c.clinica_id === clinicaId))
    .map(c => ({ ...c, valor: Number(c.valor) }))
}

/** Nomes de system_users por id. */
export async function nomesUsuarios(ids: (number | null | undefined)[]): Promise<Map<number, string>> {
  const unicos = Array.from(new Set(ids.filter((i): i is number => typeof i === 'number' && i > 0)))
  if (!unicos.length) return new Map()
  const { data } = await supabase.from('system_users').select('id, nome').in('id', unicos)
  return new Map(((data ?? []) as { id: number; nome: string }[]).map(u => [u.id, u.nome]))
}

export function lancamentoView(l: LancamentoRow, nomes: Map<number, string>): LancamentoView {
  return {
    ...l,
    valor: Number(l.valor),
    grupo_total: l.grupo_total == null ? null : Number(l.grupo_total),
    criado_por_nome:     l.criado_por ? nomes.get(l.criado_por) ?? null : null,
    cancelado_por_nome:  l.cancelado_por ? nomes.get(l.cancelado_por) ?? null : null,
    confirmado_por_nome: l.confirmado_por ? nomes.get(l.confirmado_por) ?? null : null,
    tem_comprovante:     !!l.comprovante_arquivo,
    anexos:              anexosAtivos(l.anexos),
  }
}

/** Mais novos primeiro (data, depois id). */
const maisNovoPrimeiro = (a: LancamentoRow, b: LancamentoRow) =>
  a.data < b.data ? 1 : a.data > b.data ? -1 : b.id - a.id

/**
 * Tudo do financeiro de uma clínica: saldo e extrato de cada conta no período
 * (padrão: mês de hoje), lançamentos e fechamentos. null se a clínica não existe.
 */
export async function carregarFinanceiroClinica(
  clinicaId: number,
  hoje: string,
  periodo?: Periodo,
): Promise<FinanceiroClinica | null> {
  const { data: clinica } = await supabase.from('clinicas').select('id, nome').eq('id', clinicaId).maybeSingle()
  if (!clinica) return null

  const per = periodo ?? periodoDoMes(hoje.slice(0, 7))
  const [agsRepasse, agsComissao, lancamentos, contratos, fechRows] = await Promise.all([
    carregarAgendamentosRepasse(clinicaId),
    carregarAgendamentosComissao(clinicaId),
    carregarLancamentos(clinicaId),
    carregarContratos(clinicaId),
    supabase.from('clinica_fechamentos')
      .select('id, clinica_id, competencia, assinado_por, observacao, criado_por, criado_em, removido_em')
      .eq('clinica_id', clinicaId).is('removido_em', null)
      .order('competencia', { ascending: false }),
  ])

  const base = { lancamentos, contratos, clinicaId, hoje }
  const conta = (c: 'repasse' | 'comissao', ags: AgendamentoFinanceiro[]): ContaExtrato => {
    const cobrancas = cobrancasDaConta(c, { ...base, ags })
    return { saldo: saldoDaConta(cobrancas, lancamentos, c), extrato: extratoDaConta(cobrancas, lancamentos, c, per) }
  }

  let aluguel: ContaAluguelView | null = null
  if (temContaAluguel(contratos, lancamentos)) {
    const cobrancas = cobrancasDaConta('aluguel', { ...base, ags: [] })
    const situacao = situacaoAluguel(contratos, lancamentos, hoje)
    aluguel = {
      saldo: situacao.saldo,
      extrato: extratoDaConta(cobrancas, lancamentos, 'aluguel', per),
      situacao,
      contratos: contratos.map(c => ({
        id: c.id, valor: c.valor, dia_vencimento: c.dia_vencimento, vigencia_inicio: c.vigencia_inicio,
        removido_em: c.removido_em ?? null,
      })),
    }
  }

  type FechRow = { id: number; clinica_id: number; competencia: string; assinado_por: string | null; observacao: string | null; criado_por: number | null; criado_em: string; removido_em: string | null }
  const fechamentosRaw = ((fechRows.data ?? []) as FechRow[]).filter(f => !f.removido_em && f.clinica_id === clinicaId)

  const nomes = await nomesUsuarios([
    ...lancamentos.flatMap(l => [l.criado_por, l.cancelado_por, l.confirmado_por]),
    ...fechamentosRaw.map(f => f.criado_por),
  ])

  return {
    clinica: { id: clinica.id as number, nome: clinica.nome as string },
    hoje,
    periodo: per,
    contas: {
      repasse:  conta('repasse', agsRepasse),
      comissao: conta('comissao', agsComissao),
      aluguel,
    },
    lancamentos: lancamentos.slice().sort(maisNovoPrimeiro).map(l => lancamentoView(l, nomes)),
    fechamentos: fechamentosRaw.map(f => ({
      id: f.id,
      competencia: String(f.competencia).slice(0, 7),
      assinado_por: f.assinado_por,
      observacao: f.observacao,
      criado_em: f.criado_em,
      criado_por_nome: f.criado_por ? nomes.get(f.criado_por) ?? null : null,
    })),
  }
}

const saldoNaoZero = (s: SaldoConta | null) => !!s && (s.devido !== 0 || s.pago !== 0 || s.saldo !== 0 || s.aguardando !== 0)

/** Monta o resumo a partir dos dados já carregados (puro). */
export function montarResumoClinicas(p: {
  clinicas:    { id: number; nome: string }[]
  agsRepasse:  AgendamentoFinanceiro[]
  agsComissao: AgendamentoFinanceiro[]
  lancamentos: Lancamento[]
  contratos:   (ContratoAluguel & { clinica_id: number })[]
  hoje:        string
}): ResumoClinica[] {
  const out: ResumoClinica[] = []
  for (const cl of p.clinicas) {
    const lancs = p.lancamentos.filter(l => l.clinica_id === cl.id)
    const contratos = p.contratos.filter(c => c.clinica_id === cl.id && !c.removido_em)
    const base = { lancamentos: lancs, contratos, clinicaId: cl.id, hoje: p.hoje }
    const repasseCob  = cobrancasDaConta('repasse', { ...base, ags: p.agsRepasse })
    const comissaoCob = cobrancasDaConta('comissao', { ...base, ags: p.agsComissao })
    const temAluguel = temContaAluguel(contratos, lancs)
    const contas = {
      repasse:  saldoDaConta(repasseCob, lancs, 'repasse'),
      comissao: saldoDaConta(comissaoCob, lancs, 'comissao'),
      aluguel:  temAluguel ? situacaoAluguel(contratos, lancs, p.hoje).saldo : null,
    }
    const aguardando = lancs.filter(l => !l.cancelado_em && l.status === 'aguardando_assinatura').length
    const relevante = lancs.length > 0 || contratos.length > 0 ||
      saldoNaoZero(contas.repasse) || saldoNaoZero(contas.comissao) || saldoNaoZero(contas.aluguel)
    if (!relevante) continue
    out.push({
      clinica_id: cl.id, clinica_nome: cl.nome, tem_aluguel: temAluguel, contas, aguardando_assinatura: aguardando,
    })
  }
  return out.sort((a, b) => a.clinica_nome.localeCompare(b.clinica_nome, 'pt-BR'))
}

/** Saldo de todas as clínicas com algum valor, lançamento ou contrato. */
export async function carregarResumoClinicas(hoje: string): Promise<ResumoClinica[]> {
  const [clinicas, agsRepasse, agsComissao, lancamentos, contratos] = await Promise.all([
    todas<{ id: number; nome: string }>((a, b) => supabase.from('clinicas').select('id, nome').order('id').range(a, b)),
    carregarAgendamentosRepasse(),
    carregarAgendamentosComissao(),
    carregarLancamentos(),
    carregarContratos(),
  ])
  return montarResumoClinicas({ clinicas, agsRepasse, agsComissao, lancamentos, contratos, hoje })
}

// ── Duplicidade de comprovante ───────────────────────────────────────────────

/**
 * Id de um lançamento NÃO cancelado com o mesmo arquivo (sha256) ou a mesma
 * transação PIX, ou null. O banco também barra pelos índices únicos (23505).
 */
export async function procurarLancamentoDuplicado(sha: string | null, pixId: string | null): Promise<number | null> {
  if (sha) {
    const { data } = await supabase.from('clinica_lancamentos').select('id')
      .eq('comprovante_sha256', sha).is('cancelado_em', null).limit(1).maybeSingle()
    if (data) return Number(data.id)
  }
  if (pixId) {
    const { data } = await supabase.from('clinica_lancamentos').select('id')
      .eq('pix_id_transacao', pixId).is('cancelado_em', null).limit(1).maybeSingle()
    if (data) return Number(data.id)
  }
  return null
}

// ── Baixa automática dos exames ──────────────────────────────────────────────

const LOTE_IDS = 200

function lotes(ids: number[]): number[][] {
  const out: number[][] = []
  for (let i = 0; i < ids.length; i += LOTE_IDS) out.push(ids.slice(i, i + LOTE_IDS))
  return out
}

/** No máximo quantas vezes aplica e confere a baixa numa chamada. */
const MAX_PASSADAS_BAIXA = 3

/** Calcula o que marcar/desmarcar numa conta a partir do banco agora. */
async function calcularBaixas(clinicaId: number, conta: 'repasse' | 'comissao'): Promise<{ marcar: number[]; desmarcar: number[] }> {
  const hoje = hojeBrasilia()
  const [ags, lancamentos] = await Promise.all([
    conta === 'repasse' ? carregarAgendamentosRepasse(clinicaId) : carregarAgendamentosComissao(clinicaId),
    carregarLancamentos(clinicaId, conta),
  ])
  const cobrancas = cobrancasDaConta(conta, { ags, lancamentos, contratos: [], clinicaId, hoje })
  const aloc = alocarPagamentos(cobrancas, totalPago(lancamentos, conta))
  return diferencaBaixas(estadosBaixa(ags, conta, clinicaId, hoje), aloc.quitadas)
}

/**
 * Grava a baixa. Cada UPDATE repete os filtros da carga, para não pegar um
 * exame que mudou entre a leitura e a gravação (cancelado, faltou, status de
 * pagamento trocado, confirmado por outra pessoa).
 */
async function aplicarBaixas(
  clinicaId: number,
  conta: 'repasse' | 'comissao',
  { marcar, desmarcar }: { marcar: number[]; desmarcar: number[] },
): Promise<void> {
  const agora = new Date().toISOString()
  for (const ids of lotes(marcar)) {
    const { error } = conta === 'repasse'
      ? await supabase.from('agendamentos')
          .update({ repasse_confirmado: true, repasse_em: agora, status_pagamento: 'pago_clinica', repasse_via_extrato: true })
          .in('id', ids).eq('clinica_id', clinicaId).eq('pagamento_responsavel', 'clinica')
          .not('status', 'in', '("cancelado","faltou")')
          .in('status_pagamento', [...STATUS_REPASSE_DEVIDO])
          // IS NOT TRUE: a coluna é antiga e aceita null (null = não confirmado)
          .not('repasse_confirmado', 'is', true)
      : await supabase.from('agendamentos')
          .update({ comissao_clinica_confirmada: true, comissao_clinica_em: agora, comissao_via_extrato: true })
          .in('id', ids).eq('comissao_clinica_id', clinicaId)
          .eq('comissao_clinica_confirmada', false)
          .not('status', 'in', '("cancelado","faltou")')
          .eq('status_pagamento', 'pago')
    if (error) throw new Error(error.message)
  }
  for (const ids of lotes(desmarcar)) {
    // O filtro via_extrato=true no próprio UPDATE garante que nada confirmado
    // fora do extrato é desfeito.
    const { error } = conta === 'repasse'
      ? await supabase.from('agendamentos')
          .update({ repasse_confirmado: false, repasse_em: null, status_pagamento: 'a_receber', repasse_via_extrato: false })
          .in('id', ids).eq('clinica_id', clinicaId)
          .eq('status_pagamento', 'pago_clinica').eq('repasse_via_extrato', true)
      : await supabase.from('agendamentos')
          .update({ comissao_clinica_confirmada: false, comissao_clinica_em: null, comissao_via_extrato: false })
          .in('id', ids).eq('comissao_clinica_id', clinicaId).eq('comissao_via_extrato', true)
    if (error) throw new Error(error.message)
  }
}

/**
 * Refaz a baixa dos exames de uma conta a partir dos pagamentos confirmados:
 * a fila (mais antigo primeiro) diz quais exames estão quitados; marca os que
 * faltam e desmarca os que o extrato tinha marcado e não estão mais quitados
 * (pagamento cancelado). Nunca mexe no que foi confirmado fora do extrato.
 *
 * Depois de aplicar, recalcula: se duas admins lançaram ao mesmo tempo, a
 * segunda passada vê o pagamento da outra e corrige. No máximo 3 passadas.
 */
export async function sincronizarBaixas(
  clinicaId: number,
  conta: 'repasse' | 'comissao',
): Promise<{ marcados: number[]; desmarcados: number[] }> {
  const marcados = new Set<number>()
  const desmarcados = new Set<number>()
  for (let passada = 0; passada < MAX_PASSADAS_BAIXA; passada++) {
    const dif = await calcularBaixas(clinicaId, conta)
    if (dif.marcar.length === 0 && dif.desmarcar.length === 0) break
    await aplicarBaixas(clinicaId, conta, dif)
    dif.marcar.forEach(id => marcados.add(id))
    dif.desmarcar.forEach(id => desmarcados.add(id))
  }
  return { marcados: Array.from(marcados), desmarcados: Array.from(desmarcados) }
}
