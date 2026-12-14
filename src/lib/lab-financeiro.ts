/**
 * lab-financeiro.ts — regras puras (sem banco) dos Labs Parceiros sem frete
 * (Labocani, Hormonalle): preço de venda, forma de cobrança, ciclo do pedido,
 * vencimentos, agrupamento do que pagar ao lab / faturar à clínica e lucro.
 *
 * Tudo que mexe com dinheiro é calculado aqui e no backend — nunca confiar em
 * valor vindo do front. Regras numeradas na Etapa 15 de docs/REGRAS_DE_NEGOCIO.md.
 */

// ── Tipos ─────────────────────────────────────────────────────────────────────

export type OrigemPedido   = 'admin' | 'clinica' | 'vet'
export type TipoCobranca   = 'cliente' | 'parceiro'
export type FormaCobranca  = 'na_hora' | 'fatura'
export type ModoPagamentoLab = 'mensal' | 'por_pedido'

export const STATUS_PEDIDO = [
  'confirmado', 'coleta_agendada', 'coletado', 'enviado', 'concluido', 'cancelado',
] as const
export type StatusPedido = typeof STATUS_PEDIDO[number]

export const STATUS_PAGAMENTO = ['pendente', 'faturado', 'pago'] as const
export type StatusPagamentoPedido = typeof STATUS_PAGAMENTO[number]

export const FORMAS_PAGAMENTO = [
  'pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto',
] as const
export type FormaPagamentoLab = typeof FORMAS_PAGAMENTO[number]

export const MARGEM_CLIENTE_PADRAO  = 50
export const MARGEM_PARCEIRO_PADRAO = 30

export interface LabConfig {
  id:                       number
  margem_cliente_pct:       number
  margem_parceiro_pct:      number
  pagamento_modo:           ModoPagamentoLab
  pagamento_dia_vencimento: number | null
  pagamento_prazo_dias:     number
}

export interface ExamePreco {
  custo:          number | null
  preco_cliente:  number | null
  preco_parceiro: number | null
  sob_consulta:   boolean
}

// ── Dinheiro ──────────────────────────────────────────────────────────────────

/** Arredonda para centavos sem o erro clássico de ponto flutuante (1.005 → 1.01). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

// ── Preço de venda ────────────────────────────────────────────────────────────

/** Origem do pedido define a tabela: admin (cliente direto) → cliente; clínica/vet → parceiro. */
export function tipoCobrancaFromOrigem(origem: OrigemPedido): TipoCobranca {
  return origem === 'admin' ? 'cliente' : 'parceiro'
}

/** custo × (1 + margem/100), em centavos. */
export function precoPorMargem(custo: number, margemPct: number): number {
  return round2(custo * (1 + margemPct / 100))
}

/**
 * Preço de venda de um exame do catálogo.
 * - Sob consulta ou sem custo → null (fora do pedido).
 * - Preço ajustado à mão no exame (preco_cliente/preco_parceiro) ganha da margem.
 * - Senão: custo + margem do lab (cliente 50%, parceiro 30% por padrão).
 */
export function precoVendaLab(
  exame: ExamePreco,
  lab: Pick<LabConfig, 'margem_cliente_pct' | 'margem_parceiro_pct'>,
  tipo: TipoCobranca,
): number | null {
  if (exame.sob_consulta) return null
  const ajuste = tipo === 'cliente' ? exame.preco_cliente : exame.preco_parceiro
  if (ajuste !== null && ajuste !== undefined) return round2(Number(ajuste))
  if (exame.custo === null || exame.custo === undefined) return null
  const margem = tipo === 'cliente' ? lab.margem_cliente_pct : lab.margem_parceiro_pct
  return precoPorMargem(Number(exame.custo), Number(margem))
}

// ── Cobrança ──────────────────────────────────────────────────────────────────

/**
 * Tutor (pedido lançado pela equipe, origem admin) sempre paga na hora.
 * Clínica/vet seguem a configuração do cadastro (lab_cobranca): na hora ou fatura.
 */
export function formaCobrancaPedido(
  origem: OrigemPedido,
  pagador: { lab_cobranca?: string | null } | null,
): FormaCobranca {
  if (origem === 'admin') return 'na_hora'
  return pagador?.lab_cobranca === 'fatura' ? 'fatura' : 'na_hora'
}

// ── Ciclo do pedido ───────────────────────────────────────────────────────────

const TRANSICOES: Record<StatusPedido, StatusPedido[]> = {
  confirmado:      ['coleta_agendada', 'coletado', 'cancelado'],
  coleta_agendada: ['coletado', 'cancelado'],
  coletado:        ['enviado', 'cancelado'],
  enviado:         ['concluido'],
  concluido:       [],
  cancelado:       [],
}

export function transicaoValida(atual: string, novo: string): boolean {
  const de = TRANSICOES[atual as StatusPedido]
  return !!de && de.includes(novo as StatusPedido)
}

/**
 * Cancelar só antes de enviar ao lab (depois disso o lab já cobra) e só se não
 * houver dinheiro envolvido: pedido pago precisa ser estornado antes; pedido em
 * fatura precisa sair da fatura (cancelar a fatura) antes.
 */
export function podeCancelar(p: {
  status: string
  status_pagamento: string
  fatura_id: number | null
}): { ok: true } | { ok: false; motivo: string } {
  if (!transicaoValida(p.status, 'cancelado')) {
    return {
      ok: false,
      motivo: p.status === 'enviado' || p.status === 'concluido'
        ? 'Pedido já enviado ao laboratório não pode ser cancelado.'
        : `Pedido com status "${p.status}" não pode ser cancelado.`,
    }
  }
  if (p.status_pagamento === 'pago') {
    return { ok: false, motivo: 'Pedido já pago: desfaça o pagamento antes de cancelar.' }
  }
  if (p.fatura_id !== null || p.status_pagamento === 'faturado') {
    return { ok: false, motivo: 'Pedido está numa fatura: cancele a fatura antes.' }
  }
  return { ok: true }
}

/**
 * Marcar pago direto no pedido só vale para cobrança na hora. Pedido de fatura
 * é quitado pela fatura. Pedido cancelado não recebe pagamento.
 */
export function podeMarcarPago(p: {
  status: string
  forma_cobranca: string
  status_pagamento: string
}): { ok: true } | { ok: false; motivo: string } {
  if (p.status === 'cancelado') return { ok: false, motivo: 'Pedido cancelado.' }
  if (p.forma_cobranca !== 'na_hora') return { ok: false, motivo: 'Pedido de fatura: dê baixa pela fatura.' }
  if (p.status_pagamento === 'pago') return { ok: false, motivo: 'Pedido já está pago.' }
  return { ok: true }
}

// ── Datas (sempre no fuso de Brasília) ───────────────────────────────────────

/** 'YYYY-MM-DD' de um instante, no fuso America/Sao_Paulo. */
export function dataSP(instante: string | Date): string {
  const d = typeof instante === 'string' ? new Date(instante) : instante
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
}

/** Competência 'YYYY-MM' (mês do envio ao lab, em Brasília). */
export function competencia(instante: string | Date): string {
  return dataSP(instante).slice(0, 7)
}

function somarDias(dataISO: string, dias: number): string {
  const [y, m, d] = dataISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + dias))
  return dt.toISOString().slice(0, 10)
}

function montarData(ano: number, mes1a12: number, dia: number): string {
  const dt = new Date(Date.UTC(ano, mes1a12 - 1, dia))
  return dt.toISOString().slice(0, 10)
}

export const PRAZO_FATURA_SEM_DIA = 7

/**
 * Vencimento sugerido da fatura de clínica/vet, a partir de hoje ('YYYY-MM-DD'):
 * próximo dia `diaVencimento` estritamente depois de hoje (este mês se ainda não
 * passou, senão o mês seguinte). Sem dia configurado → hoje + 7 dias.
 * A equipe pode trocar a data ao gerar a fatura.
 */
export function vencimentoFatura(hoje: string, diaVencimento: number | null): string {
  if (!diaVencimento) return somarDias(hoje, PRAZO_FATURA_SEM_DIA)
  const [y, m, d] = hoje.split('-').map(Number)
  if (diaVencimento > d) return montarData(y, m, diaVencimento)
  return montarData(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, diaVencimento)
}

/**
 * Vencimento do pagamento ao lab.
 * - mensal: dia `pagamento_dia_vencimento` do mês seguinte à competência
 *   (sem dia configurado → dia 10).
 * - por_pedido: data do envio + `pagamento_prazo_dias`.
 */
export function vencimentoPagamentoLab(
  lab: Pick<LabConfig, 'pagamento_modo' | 'pagamento_dia_vencimento' | 'pagamento_prazo_dias'>,
  enviadoEm: string,
): string {
  if (lab.pagamento_modo === 'por_pedido') {
    return somarDias(dataSP(enviadoEm), lab.pagamento_prazo_dias ?? 0)
  }
  const [y, m] = competencia(enviadoEm).split('-').map(Number)
  const dia = lab.pagamento_dia_vencimento ?? 10
  return montarData(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, dia)
}

// ── A pagar aos labs ──────────────────────────────────────────────────────────

export interface ItemAPagar {
  id:             number
  pedido_id:      number
  laboratorio_id: number
  custo_snapshot: number
  enviado_em:     string        // do pedido
}

export interface GrupoAPagar {
  laboratorio_id: number
  referencia:     string        // '2026-12' (mensal) ou 'pedido:123'
  vencimento:     string
  valor_previsto: number
  item_ids:       number[]
  pedido_ids:     number[]
}

/**
 * Agrupa os itens enviados e ainda não pagos ao lab conforme a regra de cada lab:
 * mensal → um grupo por lab+competência; por_pedido → um grupo por lab+pedido.
 * Ordena pelo vencimento mais próximo.
 */
export function agruparAPagar(itens: ItemAPagar[], labs: LabConfig[]): GrupoAPagar[] {
  const labPorId = new Map(labs.map(l => [l.id, l]))
  const grupos = new Map<string, GrupoAPagar>()
  for (const it of itens) {
    const lab = labPorId.get(it.laboratorio_id)
    if (!lab) continue
    const referencia = lab.pagamento_modo === 'por_pedido'
      ? `pedido:${it.pedido_id}`
      : competencia(it.enviado_em)
    const chave = `${it.laboratorio_id}|${referencia}`
    let g = grupos.get(chave)
    if (!g) {
      g = {
        laboratorio_id: it.laboratorio_id,
        referencia,
        vencimento: vencimentoPagamentoLab(lab, it.enviado_em),
        valor_previsto: 0,
        item_ids: [],
        pedido_ids: [],
      }
      grupos.set(chave, g)
    }
    g.valor_previsto = round2(g.valor_previsto + Number(it.custo_snapshot))
    g.item_ids.push(it.id)
    if (!g.pedido_ids.includes(it.pedido_id)) g.pedido_ids.push(it.pedido_id)
  }
  return Array.from(grupos.values())
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.laboratorio_id - b.laboratorio_id)
}

// ── A faturar (clínica / vet) ─────────────────────────────────────────────────

export interface PedidoAFaturar {
  id:          number
  clinica_id:  number | null
  vet_id:      number | null
  valor_total: number
}

export interface GrupoAFaturar {
  clinica_id:  number | null
  vet_id:      number | null
  valor_total: number
  pedido_ids:  number[]
}

/** Agrupa pedidos de fatura sem fatura por pagador (clínica tem prioridade sobre vet). */
export function agruparAFaturar(pedidos: PedidoAFaturar[]): GrupoAFaturar[] {
  const grupos = new Map<string, GrupoAFaturar>()
  for (const p of pedidos) {
    const pagador = pagadorDoPedido(p)
    if (!pagador) continue
    const chave = pagador.clinica_id !== null ? `c${pagador.clinica_id}` : `v${pagador.vet_id}`
    let g = grupos.get(chave)
    if (!g) {
      g = { ...pagador, valor_total: 0, pedido_ids: [] }
      grupos.set(chave, g)
    }
    g.valor_total = round2(g.valor_total + Number(p.valor_total))
    g.pedido_ids.push(p.id)
  }
  return Array.from(grupos.values()).sort((a, b) => b.valor_total - a.valor_total)
}

/** Quem paga o pedido de parceiro: a clínica, se houver; senão o vet. */
export function pagadorDoPedido(p: { clinica_id: number | null; vet_id: number | null }):
  { clinica_id: number | null; vet_id: number | null } | null {
  if (p.clinica_id !== null && p.clinica_id !== undefined) return { clinica_id: p.clinica_id, vet_id: null }
  if (p.vet_id !== null && p.vet_id !== undefined) return { clinica_id: null, vet_id: p.vet_id }
  return null
}

/** Fatura aberta com vencimento antes de hoje está vencida. */
export function faturaVencida(f: { status: string; vencimento: string }, hoje: string): boolean {
  return f.status === 'aberta' && f.vencimento < hoje
}

// ── Lucro ─────────────────────────────────────────────────────────────────────

export interface PedidoResumo {
  status:           string
  status_pagamento: string
  valor_total:      number
  custo_total:      number
}

export interface ResumoLucro {
  pedidos:    number
  receita:    number   // soma do cobrado (pedidos não cancelados)
  custo:      number   // soma do custo dos labs
  lucro:      number
  margem_pct: number | null   // lucro / receita
  recebido:   number   // receita já paga
  a_receber:  number   // receita pendente ou faturada
}

/** Pedido cancelado não entra em receita, custo nem lucro. */
export function resumoLucro(pedidos: PedidoResumo[]): ResumoLucro {
  const validos = pedidos.filter(p => p.status !== 'cancelado')
  const receita  = round2(validos.reduce((s, p) => s + Number(p.valor_total), 0))
  const custo    = round2(validos.reduce((s, p) => s + Number(p.custo_total), 0))
  const recebido = round2(validos.filter(p => p.status_pagamento === 'pago')
    .reduce((s, p) => s + Number(p.valor_total), 0))
  const lucro = round2(receita - custo)
  return {
    pedidos: validos.length,
    receita,
    custo,
    lucro,
    margem_pct: receita > 0 ? round2((lucro / receita) * 100) : null,
    recebido,
    a_receber: round2(receita - recebido),
  }
}

// ── Erros das funções de fatura no banco (migration v59) ──────────────────────

const ROTULO_STATUS_FATURA: Record<string, string> = {
  aberta: 'aberta', paga: 'paga', cancelada: 'cancelada',
}

/**
 * Traduz o erro devolvido por lab_gerar_fatura / lab_pagar_fatura /
 * lab_cancelar_fatura / lab_estornar_fatura (RAISE EXCEPTION 'LAB_...') para
 * status HTTP + mensagem da tela. Erro desconhecido → 500.
 */
export function erroFuncaoFatura(mensagem: string | null | undefined): { status: number; error: string } {
  const m = String(mensagem ?? '')
  if (m.includes('LAB_PEDIDO_INELEGIVEL')) {
    return { status: 409, error: 'Algum pedido mudou enquanto a fatura era gerada (outra fatura, pagamento ou cancelamento). Recarregue e tente de novo.' }
  }
  if (m.includes('LAB_FATURA_STATUS')) {
    const st = m.split('LAB_FATURA_STATUS:')[1]?.trim().split(/\s/)[0] ?? ''
    return { status: 409, error: `A fatura está ${ROTULO_STATUS_FATURA[st] ?? 'com outro status'}: recarregue a página.` }
  }
  if (m.includes('LAB_FATURA_NAO_ENCONTRADA')) return { status: 404, error: 'Fatura não encontrada.' }
  if (m.includes('LAB_SEM_PEDIDOS'))           return { status: 400, error: 'Nenhum pedido a faturar.' }
  if (m.includes('LAB_PAGADOR_INVALIDO'))      return { status: 400, error: 'Informe a clínica OU o veterinário da fatura.' }
  if (m.includes('LAB_VENCIMENTO_INVALIDO'))   return { status: 400, error: 'Vencimento inválido.' }
  return { status: 500, error: 'Erro ao gravar a fatura.' }
}
