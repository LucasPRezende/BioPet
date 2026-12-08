/**
 * labs-catalogo.ts — validação e montagem do catálogo dos Labs Parceiros sem
 * frete (Labocani, Hormonalle). Funções puras, usadas pelas rotas
 * /api/labs/laboratorios e /api/labs/exames.
 *
 * O preço de venda é sempre calculado aqui no backend (precoVendaLab): margem do
 * lab sobre o custo, ou o ajuste manual do exame quando houver.
 */

import { parseMoeda } from '@/lib/moeda'
import { precoVendaLab, round2, type ModoPagamentoLab } from '@/lib/lab-financeiro'
import { ehTipoTubo, sugerirTubo, type TipoTubo } from '@/lib/lab-tubos'

export const MARGEM_MAX = 500
export const PRAZO_PAGAMENTO_MAX = 365
export const TEXTO_MAX = 2000
export const NOME_MAX = 300

type Resultado<T> = { ok: true; valor: T } | { ok: false }

// ── Leitura de valores do corpo ──────────────────────────────────────────────

/** Valor em reais (número ou texto "1.234,56"); vazio/null → null; negativo → inválido. */
export function lerDinheiro(v: unknown): Resultado<number | null> {
  if (v === null || v === undefined || v === '') return { ok: true, valor: null }
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseMoeda(v) : NaN
  if (!Number.isFinite(n) || n < 0) return { ok: false }
  return { ok: true, valor: round2(n) }
}

/** Percentual (número ou texto com vírgula) entre 0 e MARGEM_MAX. */
export function lerPercentual(v: unknown): Resultado<number> {
  const n = typeof v === 'number' ? v
    : typeof v === 'string' && v.trim() !== '' ? Number(v.trim().replace(',', '.')) : NaN
  if (!Number.isFinite(n) || n < 0 || n > MARGEM_MAX) return { ok: false }
  return { ok: true, valor: round2(n) }
}

/** Inteiro >= min (e <= max); vazio/null → null quando `aceitaNulo`. */
export function lerInteiro(v: unknown, min: number, max: number, aceitaNulo: boolean): Resultado<number | null> {
  if (v === null || v === undefined || v === '') return aceitaNulo ? { ok: true, valor: null } : { ok: false }
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false }
  return { ok: true, valor: n }
}

/** Texto livre: trim, vazio → null, limite de tamanho. */
export function lerTexto(v: unknown, max = TEXTO_MAX): Resultado<string | null> {
  if (v === null || v === undefined) return { ok: true, valor: null }
  if (typeof v !== 'string') return { ok: false }
  const t = v.trim()
  if (t.length > max) return { ok: false }
  return { ok: true, valor: t === '' ? null : t }
}

// ── Laboratório ──────────────────────────────────────────────────────────────

export interface PatchLaboratorio {
  margem_cliente_pct?:       number
  margem_parceiro_pct?:      number
  pagamento_modo?:           ModoPagamentoLab
  pagamento_dia_vencimento?: number | null
  pagamento_prazo_dias?:     number
  contato?:                  string | null
  observacoes?:              string | null
  ativo?:                    boolean
}

/** Valida o PATCH da configuração do lab. Campos ausentes não mudam. */
export function validarPatchLaboratorio(body: Record<string, unknown>):
  { erro: string } | { valores: PatchLaboratorio } {
  const out: PatchLaboratorio = {}

  for (const campo of ['margem_cliente_pct', 'margem_parceiro_pct'] as const) {
    if (campo in body) {
      const r = lerPercentual(body[campo])
      if (!r.ok) return { erro: `Margem ${campo === 'margem_cliente_pct' ? 'cliente' : 'parceiro'} deve ser um percentual de 0 a ${MARGEM_MAX}.` }
      out[campo] = r.valor
    }
  }

  if ('pagamento_modo' in body) {
    const m = body.pagamento_modo
    if (m !== 'mensal' && m !== 'por_pedido') return { erro: 'Regra de pagamento inválida (mensal ou por_pedido).' }
    out.pagamento_modo = m
  }

  if ('pagamento_dia_vencimento' in body) {
    const r = lerInteiro(body.pagamento_dia_vencimento, 1, 28, true)
    if (!r.ok) return { erro: 'Dia de vencimento deve ser um número de 1 a 28 (ou vazio).' }
    out.pagamento_dia_vencimento = r.valor
  }

  if ('pagamento_prazo_dias' in body) {
    const r = lerInteiro(body.pagamento_prazo_dias, 0, PRAZO_PAGAMENTO_MAX, false)
    if (!r.ok) return { erro: `Prazo de pagamento deve ser um número inteiro de 0 a ${PRAZO_PAGAMENTO_MAX} dias.` }
    out.pagamento_prazo_dias = r.valor as number
  }

  for (const campo of ['contato', 'observacoes'] as const) {
    if (campo in body) {
      const r = lerTexto(body[campo])
      if (!r.ok) return { erro: `Campo ${campo} inválido (texto de até ${TEXTO_MAX} caracteres).` }
      out[campo] = r.valor
    }
  }

  if ('ativo' in body) {
    if (typeof body.ativo !== 'boolean') return { erro: 'Campo ativo deve ser verdadeiro ou falso.' }
    out.ativo = body.ativo
  }

  if (Object.keys(out).length === 0) return { erro: 'Nada para alterar.' }
  return { valores: out }
}

// ── Exame ────────────────────────────────────────────────────────────────────

export interface CamposExame {
  laboratorio_id?:   number
  nome?:             string
  categoria?:        string | null
  material?:         string | null
  prazo_dias_uteis?: number | null
  custo?:            number | null
  preco_cliente?:    number | null
  preco_parceiro?:   number | null
  sob_consulta?:     boolean
  ativo?:            boolean
  tubos?:            TipoTubo[] | null
}

/**
 * Valida os campos de um exame do catálogo.
 * - `novo`: exige laboratorio_id e nome (POST); senão só valida o que veio (PATCH).
 * - preco_cliente / preco_parceiro null = volta a usar a margem do lab.
 * A checagem "sem custo e sem sob consulta" é feita em `exameSemPreco`,
 * sobre o estado final (no PATCH depende do que já está gravado).
 */
export function validarCamposExame(body: Record<string, unknown>, novo: boolean):
  { erro: string } | { valores: CamposExame } {
  const out: CamposExame = {}

  if (novo || 'laboratorio_id' in body) {
    const r = lerInteiro(body.laboratorio_id, 1, Number.MAX_SAFE_INTEGER, false)
    if (!r.ok) return { erro: 'Laboratório inválido.' }
    out.laboratorio_id = r.valor as number
  }

  if (novo || 'nome' in body) {
    const r = lerTexto(body.nome, NOME_MAX)
    if (!r.ok || !r.valor) return { erro: `Nome do exame é obrigatório (até ${NOME_MAX} caracteres).` }
    out.nome = r.valor.replace(/\s+/g, ' ')
  }

  for (const campo of ['categoria', 'material'] as const) {
    if (campo in body) {
      const r = lerTexto(body[campo], NOME_MAX)
      if (!r.ok) return { erro: `Campo ${campo} inválido.` }
      out[campo] = r.valor
    }
  }

  if ('prazo_dias_uteis' in body) {
    const r = lerInteiro(body.prazo_dias_uteis, 0, 365, true)
    if (!r.ok) return { erro: 'Prazo deve ser um número inteiro de dias úteis (0 a 365) ou vazio.' }
    out.prazo_dias_uteis = r.valor
  }

  const nomesValor = { custo: 'Custo', preco_cliente: 'Preço cliente', preco_parceiro: 'Preço parceiro' }
  for (const campo of ['custo', 'preco_cliente', 'preco_parceiro'] as const) {
    if (campo in body) {
      const r = lerDinheiro(body[campo])
      if (!r.ok) return { erro: `${nomesValor[campo]} inválido (valor em reais, maior ou igual a zero).` }
      out[campo] = r.valor
    }
  }

  for (const campo of ['sob_consulta', 'ativo'] as const) {
    if (campo in body) {
      if (typeof body[campo] !== 'boolean') return { erro: `Campo ${campo} deve ser verdadeiro ou falso.` }
      out[campo] = body[campo] as boolean
    }
  }

  // Tubo(s) corrigido(s) pela equipe; null = volta a usar a sugestão automática.
  if ('tubos' in body) {
    const t = body.tubos
    if (t === null || (Array.isArray(t) && t.length === 0)) {
      out.tubos = null
    } else if (Array.isArray(t) && t.every(ehTipoTubo)) {
      out.tubos = Array.from(new Set(t as TipoTubo[]))
    } else {
      return { erro: 'Tubo inválido.' }
    }
  }

  if (!novo && Object.keys(out).length === 0) return { erro: 'Nada para alterar.' }
  return { valores: out }
}

/** Exame com preço fechado precisa de custo (é dele que sai a margem e o lucro). */
export function exameSemPreco(e: { custo: number | null | undefined; sob_consulta: boolean | undefined }): boolean {
  return !e.sob_consulta && (e.custo === null || e.custo === undefined)
}

// ── Montagem da resposta ─────────────────────────────────────────────────────

export interface LabMargens {
  id:                  number
  margem_cliente_pct:  number
  margem_parceiro_pct: number
}

export interface ExameLinha {
  id:             number
  laboratorio_id: number
  nome:           string
  custo:          number | string | null
  preco_cliente:  number | string | null
  preco_parceiro: number | string | null
  sob_consulta:   boolean
  [k: string]:    unknown
}

const num = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v)

/**
 * Acrescenta ao exame o preço final de venda (margem do lab ou ajuste manual),
 * se o preço foi ajustado à mão e o lucro por tabela. Sem o lab → preços null.
 */
export function enriquecerExame(e: ExameLinha, lab: LabMargens | undefined) {
  const custo          = num(e.custo)
  const preco_cliente  = num(e.preco_cliente)
  const preco_parceiro = num(e.preco_parceiro)
  const base = { custo, preco_cliente, preco_parceiro, sob_consulta: !!e.sob_consulta }
  const margens = lab
    ? { margem_cliente_pct: Number(lab.margem_cliente_pct), margem_parceiro_pct: Number(lab.margem_parceiro_pct) }
    : null
  const finalCliente  = margens ? precoVendaLab(base, margens, 'cliente') : null
  const finalParceiro = margens ? precoVendaLab(base, margens, 'parceiro') : null
  const lucro = (preco: number | null) => (preco === null || custo === null ? null : round2(preco - custo))
  return {
    ...e,
    custo,
    preco_cliente,
    preco_parceiro,
    sob_consulta:            !!e.sob_consulta,
    preco_cliente_final:     finalCliente,
    preco_parceiro_final:    finalParceiro,
    preco_cliente_ajustado:  !e.sob_consulta && preco_cliente !== null,
    preco_parceiro_ajustado: !e.sob_consulta && preco_parceiro !== null,
    lucro_cliente:           lucro(finalCliente),
    lucro_parceiro:          lucro(finalParceiro),
    tubo_sugerido:           sugerirTubo({
      nome:      e.nome,
      categoria: (e.categoria as string | null | undefined) ?? null,
      tubos:     (e.tubos as string[] | null | undefined) ?? null,
    }),
  }
}

/** Minúsculas sem acento, para busca. */
export function normalizarBusca(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/** Busca por nome/categoria, sem acento; todas as palavras precisam aparecer. */
export function casaBusca(e: { nome: string; categoria?: unknown; codigo?: unknown }, q: string): boolean {
  const termos = normalizarBusca(q).split(/\s+/).filter(Boolean)
  if (termos.length === 0) return true
  const alvo = normalizarBusca(`${e.codigo ?? ''} ${e.nome} ${e.categoria ?? ''}`)
  return termos.every(t => alvo.includes(t))
}
