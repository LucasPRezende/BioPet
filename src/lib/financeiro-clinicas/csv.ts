// Exportação dos lançamentos do financeiro das clínicas em CSV (puro).
//
// Formato pensado para abrir direto no Excel em português: separador ";",
// BOM UTF-8 (acentos certos), decimal com vírgula, datas dd/mm/aaaa.
// Toda célula de texto é neutralizada contra injeção de fórmula: se começa
// com = + - @ (ou tab/CR), ganha um apóstrofo na frente.

import { NOME_CONTA, type Conta, type FormaPagamento, type StatusLancamento, type TipoLancamento } from './regras'

/** O mínimo de um lançamento que a exportação usa (LancamentoView + clínica). */
export interface LancamentoExportavel {
  id:                 number
  clinica_id:         number
  clinica_nome:       string
  conta:              Conta
  tipo:               TipoLancamento
  forma:              FormaPagamento | null
  valor:              number
  data:               string          // YYYY-MM-DD
  status:             StatusLancamento
  assinado_por:       string | null
  pix_id_transacao:   string | null
  observacao:         string | null
  criado_por_nome:    string | null
  criado_em:          string | null   // timestamptz (ISO)
  cancelado_em:       string | null   // timestamptz (ISO)
  cancelado_motivo:   string | null
  tem_comprovante:    boolean
  /** Valor total do PIX, quando o lançamento é parte de um PIX dividido. */
  grupo_total?:       number | null
}

export const BOM = '﻿'
export const SEPARADOR = ';'

export const CABECALHO_CSV = [
  'Data', 'Clínica', 'Conta', 'Tipo', 'Forma', 'Valor', 'Situação', 'Quem assinou',
  'ID da transação', 'Observação', 'Lançado por', 'Lançado em', 'Cancelado em',
  'Motivo do cancelamento', 'Tem comprovante', 'Total do PIX dividido',
] as const

const NOME_TIPO: Record<TipoLancamento, string> = {
  pagamento:          'Pagamento',
  pagamento_anterior: 'Pagamento anterior ao sistema',
  saldo_inicial:      'Saldo inicial',
  desconto:           'Desconto',
}

const NOME_FORMA: Record<FormaPagamento, string> = {
  pix:      'PIX',
  dinheiro: 'Dinheiro',
}

/** Confirmado / Aguardando assinatura / Cancelado. */
export function situacaoLancamento(l: Pick<LancamentoExportavel, 'status' | 'cancelado_em'>): string {
  if (l.cancelado_em) return 'Cancelado'
  return l.status === 'aguardando_assinatura' ? 'Aguardando assinatura' : 'Confirmado'
}

/** 1234.5 → "1234,50" (sem separador de milhar, para o Excel ler como número). */
export function valorCsv(v: number): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return ''
  return (Math.round(n * 100) / 100).toFixed(2).replace('.', ',')
}

/** YYYY-MM-DD → dd/mm/aaaa (outra coisa volta vazia). */
export function dataCsv(d: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

const FMT_BRASILIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
})

/** Timestamp (ISO, com fuso) → "dd/mm/aaaa HH:mm" no horário de Brasília. */
export function dataHoraCsv(ts: string | null | undefined): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const p = Object.fromEntries(FMT_BRASILIA.formatToParts(d).map(x => [x.type, x.value]))
  const hora = p.hour === '24' ? '00' : p.hour
  return `${p.day}/${p.month}/${p.year} ${hora}:${p.minute}`
}

/** Impede que o Excel/LibreOffice interprete a célula como fórmula. */
export function neutralizarFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

/** Uma célula pronta: neutraliza fórmula e põe entre aspas se precisar. */
export function celulaCsv(v: string | number | null | undefined): string {
  const s = neutralizarFormula(v == null ? '' : String(v))
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function linhaCsv(celulas: (string | number | null | undefined)[]): string {
  return celulas.map(celulaCsv).join(SEPARADOR)
}

/** Lançamentos com data dentro do período (inclusive), mais antigo primeiro. */
export function lancamentosDoPeriodo<T extends Pick<LancamentoExportavel, 'data' | 'clinica_nome' | 'id'>>(
  lancamentos: T[],
  inicio: string,
  fim: string,
): T[] {
  return lancamentos
    .filter(l => l.data >= inicio && l.data <= fim)
    .sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1
      : a.clinica_nome.localeCompare(b.clinica_nome, 'pt-BR') || a.id - b.id)
}

/** CSV completo (com BOM e cabeçalho). Linhas separadas por CRLF. */
export function montarCsvLancamentos(lancamentos: LancamentoExportavel[]): string {
  const linhas = [linhaCsv([...CABECALHO_CSV])]
  for (const l of lancamentos) {
    linhas.push(linhaCsv([
      dataCsv(l.data),
      l.clinica_nome,
      NOME_CONTA[l.conta] ?? l.conta,
      NOME_TIPO[l.tipo] ?? l.tipo,
      l.forma ? (NOME_FORMA[l.forma] ?? l.forma) : '',
      valorCsv(l.valor),
      situacaoLancamento(l),
      l.assinado_por,
      l.pix_id_transacao,
      l.observacao,
      l.criado_por_nome,
      dataHoraCsv(l.criado_em),
      dataHoraCsv(l.cancelado_em),
      l.cancelado_motivo,
      l.tem_comprovante ? 'Sim' : 'Não',
      l.grupo_total == null ? '' : valorCsv(l.grupo_total),
    ]))
  }
  return BOM + linhas.join('\r\n') + '\r\n'
}

export function nomeArquivoExportacao(inicio: string, fim: string): string {
  return `financeiro-clinicas_${inicio}_${fim}.csv`
}
