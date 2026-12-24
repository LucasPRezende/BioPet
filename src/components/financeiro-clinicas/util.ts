// Funções puras das telas do Financeiro das clínicas (admin). Sem banco e sem
// relógio: quem chama passa "hoje". Só importa TIPOS de dados.ts (server-only)
// e funções puras de regras.ts.

import { parseMoeda } from '@/lib/moeda'
import {
  NOME_CONTA, SENTIDO_CONTA, proximoMes, ultimoDiaDoMes, validarNovoLancamento,
  type Conta, type ContratoAluguel, type SaldoConta, type SituacaoAluguelMes,
} from '@/lib/financeiro-clinicas/regras'
import { conferirPixDividido, validarPixDividido, type DescontoPix, type PartePix } from '@/lib/financeiro-clinicas/pix-dividido'
import type { LancamentoView } from '@/lib/financeiro-clinicas/dados'
import { avaliarLeitura, type ContextoAvaliacao } from '@/lib/financeiro-clinicas/avaliar-leitura'
import type { LeituraComprovante } from '@/lib/financeiro-clinicas/leitura-comprovante'
import type { AlertasFinanceiroClinicas } from '@/lib/financeiro-clinicas/alertas'

// ── Formatação ──────────────────────────────────────────────────────────────

export const brl = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** YYYY-MM-DD (ou ISO) → dd/mm/aaaa. */
export function fmtData(s: string | null | undefined): string {
  if (!s) return '—'
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

/**
 * Data com hora (timestamptz: criado_em, cancelado_em...) no fuso de Brasília:
 * "01/12/2026 22:30". Cortar a ISO em UTC mostraria o dia seguinte para o que
 * foi lançado à noite. Data pura (YYYY-MM-DD) continua convertida por texto.
 */
export function fmtDataHora(s: string | null | undefined): string {
  if (!s) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fmtData(s)
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return fmtData(s)
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).replace(',', '')
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/** '2026-12' → 'dezembro/2026'. */
export function nomeMes(mes: string): string {
  const m = Number(mes.slice(5, 7))
  return `${MESES[m - 1] ?? mes.slice(5, 7)}/${mes.slice(0, 4)}`
}

export function mesAnterior(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`
}

export { proximoMes }

/** Primeiro e último dia do mês (YYYY-MM). */
export function periodoDoMes(mes: string): { inicio: string; fim: string } {
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimoDiaDoMes(mes)).padStart(2, '0')}` }
}

// ── Saldo das contas (topo da clínica e cards da lista) ─────────────────────

export interface LinhaSaldo {
  conta:      Conta
  rotulo:     string
  /** null = clínica sem contrato de aluguel. */
  saldo:      SaldoConta | null
}

export interface BlocosSaldo {
  biopetDeve:  LinhaSaldo[]   // aluguel e comissões
  clinicaDeve: LinhaSaldo[]   // repasse dos exames
}

/** Os dois blocos do topo, sempre com todas as contas (mesmo zeradas). */
export function blocosDeSaldo(contas: { repasse: SaldoConta; comissao: SaldoConta; aluguel: SaldoConta | null }): BlocosSaldo {
  return {
    biopetDeve: [
      { conta: 'aluguel',  rotulo: 'Aluguel',  saldo: contas.aluguel },
      { conta: 'comissao', rotulo: NOME_CONTA.comissao, saldo: contas.comissao },
    ],
    clinicaDeve: [
      { conta: 'repasse', rotulo: NOME_CONTA.repasse, saldo: contas.repasse },
    ],
  }
}

/** Totais da lista de clínicas: o que a BioPet deve (aluguel + comissões) e o
 *  que as clínicas devem (repasse). Crédito (saldo negativo) não abate. */
export function totaisDoResumo(clinicas: { contas: { repasse: SaldoConta; comissao: SaldoConta; aluguel: SaldoConta | null } }[]): { biopetDeve: number; clinicasDevem: number } {
  let biopet = 0
  let clinicas_ = 0
  const pos = (s: SaldoConta | null) => Math.max(0, Math.round((s?.saldo ?? 0) * 100))
  for (const c of clinicas) {
    biopet += pos(c.contas.aluguel) + pos(c.contas.comissao)
    clinicas_ += pos(c.contas.repasse)
  }
  return { biopetDeve: biopet / 100, clinicasDevem: clinicas_ / 100 }
}

/** Texto do saldo de uma conta: devido, em dia ou pago a mais. */
export function textoSaldo(saldo: SaldoConta | null): { valor: string; detalhe: string | null; tom: 'devendo' | 'zero' | 'credito' | 'sem' } {
  if (!saldo) return { valor: '—', detalhe: 'Sem contrato de aluguel', tom: 'sem' }
  if (saldo.saldo > 0) return { valor: brl(saldo.saldo), detalhe: null, tom: 'devendo' }
  if (saldo.saldo < 0) return { valor: brl(0), detalhe: `${brl(-saldo.saldo)} pago a mais (crédito)`, tom: 'credito' }
  return { valor: brl(0), detalhe: 'Em dia', tom: 'zero' }
}

export const TEXTO_SENTIDO: Record<Conta, string> = {
  repasse:  SENTIDO_CONTA.repasse === 'clinica_para_biopet' ? 'Clínica deve à BioPet' : 'BioPet deve à clínica',
  comissao: SENTIDO_CONTA.comissao === 'clinica_para_biopet' ? 'Clínica deve à BioPet' : 'BioPet deve à clínica',
  aluguel:  SENTIDO_CONTA.aluguel === 'clinica_para_biopet' ? 'Clínica deve à BioPet' : 'BioPet deve à clínica',
}

// ── Abas da clínica ─────────────────────────────────────────────────────────

export type AbaClinica = 'repasse' | 'comissao' | 'aluguel' | 'comprovantes' | 'fechamentos'

export const ABAS_CLINICA: { id: AbaClinica; rotulo: string }[] = [
  { id: 'repasse',      rotulo: 'Repasse dos exames' },
  { id: 'comissao',     rotulo: 'Comissões' },
  { id: 'aluguel',      rotulo: 'Aluguéis da clínica' },
  { id: 'comprovantes', rotulo: 'Comprovantes' },
  { id: 'fechamentos',  rotulo: 'Fechamentos' },
]

/** Aba pedida na URL (?aba=); padrão: repasse. */
export function abaDaUrl(v: string | null | undefined): AbaClinica {
  return ABAS_CLINICA.some(a => a.id === v) ? v as AbaClinica : 'repasse'
}

// ── Lançamentos ─────────────────────────────────────────────────────────────

export type SituacaoLancamento = 'aguardando' | 'confirmado' | 'cancelado'

export function situacaoDoLancamento(l: Pick<LancamentoView, 'status' | 'cancelado_em'>): SituacaoLancamento {
  if (l.cancelado_em) return 'cancelado'
  return l.status === 'aguardando_assinatura' ? 'aguardando' : 'confirmado'
}

export const ROTULO_SITUACAO: Record<SituacaoLancamento, string> = {
  aguardando: 'Aguardando assinatura',
  confirmado: 'Confirmado',
  cancelado:  'Cancelado',
}

/** Como foi pago, em português simples. */
export function rotuloForma(l: Pick<LancamentoView, 'tipo' | 'forma'>): string {
  if (l.tipo === 'saldo_inicial') return 'Saldo inicial'
  if (l.tipo === 'pagamento_anterior') return 'Pagamento anterior ao sistema'
  if (l.tipo === 'desconto') return 'Desconto'
  return l.forma === 'pix' ? 'PIX' : l.forma === 'dinheiro' ? 'Dinheiro' : '—'
}

/** Ações possíveis num lançamento (lista de comprovantes). */
export function acoesDoLancamento(l: Pick<LancamentoView, 'tipo' | 'forma' | 'status' | 'cancelado_em' | 'tem_comprovante'>) {
  const ativo = !l.cancelado_em
  const dinheiro = l.tipo === 'pagamento' && l.forma === 'dinheiro'
  return {
    verComprovante:  l.tem_comprovante,
    imprimirRecibo:  ativo && dinheiro,
    anexarAssinado:  ativo && dinheiro && l.status === 'aguardando_assinatura',
    anexarExtra:     ativo && (l.tipo === 'pagamento' || l.tipo === 'pagamento_anterior'),
    cancelar:        ativo,
  }
}

// ── Aluguel ─────────────────────────────────────────────────────────────────

export type SituacaoMesExibida = 'quitado' | 'parcial' | 'em_aberto' | 'vencido'

/** Vencido tem prioridade sobre parcial/em aberto. */
export function situacaoMesExibida(m: Pick<SituacaoAluguelMes, 'situacao' | 'vencido'>): SituacaoMesExibida {
  if (m.situacao === 'quitado') return 'quitado'
  return m.vencido ? 'vencido' : m.situacao
}

export const ROTULO_SITUACAO_MES: Record<SituacaoMesExibida, string> = {
  quitado:   'Quitado',
  parcial:   'Parcial',
  em_aberto: 'Em aberto',
  vencido:   'Vencido',
}

/** Percentual pago do mês (0 a 100). */
export function progressoMes(m: Pick<SituacaoAluguelMes, 'valor' | 'pago'>): number {
  if (!(m.valor > 0)) return 100
  return Math.max(0, Math.min(100, Math.round((m.pago / m.valor) * 100)))
}

/** Contrato que vale no mês (o mais recente que já começou); se nenhum começou
 *  ainda, o primeiro (contrato futuro). null sem contrato. */
export function contratoVigente<T extends Pick<ContratoAluguel, 'vigencia_inicio' | 'removido_em'>>(contratos: T[], mes: string): T | null {
  const ativos = contratos.filter(c => !c.removido_em).sort((a, b) => a.vigencia_inicio.localeCompare(b.vigencia_inicio))
  if (!ativos.length) return null
  let vigente: T | null = null
  for (const c of ativos) if (c.vigencia_inicio.slice(0, 7) <= mes) vigente = c
  return vigente ?? ativos[0]
}

/** Dia do vencimento em texto ('dia 10' / 'último dia do mês'). */
export function textoVencimento(dia: number | null): string {
  return dia ? `dia ${dia}` : 'último dia do mês'
}

// ── Formulário "Registrar pagamento" ────────────────────────────────────────

/** Tipos de arquivo aceitos para comprovante/recibo/fechamento (mesmos do servidor). */
export const TIPOS_ARQUIVO = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif'

export type OpcaoPagamento = 'pix' | 'dinheiro' | 'pagamento_anterior' | 'saldo_inicial'

export interface FormPagamento {
  opcao:        OpcaoPagamento
  conta:        Conta
  valor:        string          // como digitado ("1.500,00")
  data:         string          // YYYY-MM-DD
  observacao:   string
  pixId:        string
  assinadoPor:  string
  temArquivo:   boolean
}

/** Campos de texto do POST /lancamentos (o arquivo é anexado à parte). */
export interface CamposLancamento {
  clinica_id:        string
  conta:             Conta
  tipo:              'pagamento' | 'pagamento_anterior' | 'saldo_inicial'
  forma?:            'pix' | 'dinheiro'
  valor:             string
  data:              string
  observacao?:       string
  assinado_por?:     string
  pix_id_transacao?: string
}

/**
 * Formas de lançamento oferecidas em cada conta. "Saldo inicial" só existe no
 * aluguel: em repasse e comissões os exames pendentes já entram sozinhos na
 * conta, e um saldo inicial contaria a mesma dívida duas vezes.
 */
export function opcoesDaConta(conta: Conta): OpcaoPagamento[] {
  return conta === 'aluguel'
    ? ['pix', 'dinheiro', 'pagamento_anterior', 'saldo_inicial']
    : ['pix', 'dinheiro', 'pagamento_anterior']
}

export const NOTA_EXAMES_PENDENTES = 'Os exames pendentes já entram sozinhos nesta conta.'

/**
 * Confere o formulário (mesmas regras do servidor) e monta os campos do
 * POST /lancamentos. Devolve o erro para mostrar ou os campos prontos.
 */
export function prepararLancamento(
  f: FormPagamento,
  clinicaId: number,
  hoje: string,
): { erro: string; campos?: undefined } | { erro: null; campos: CamposLancamento } {
  if (!opcoesDaConta(f.conta).includes(f.opcao)) {
    return { erro: 'Saldo inicial só existe na conta de aluguel. Nas outras contas os exames pendentes já entram sozinhos.' }
  }
  const valor = parseMoeda(f.valor)
  if (!Number.isFinite(valor)) return { erro: 'Valor inválido. Use o formato 1.500,00.' }
  const tipo = f.opcao === 'pix' || f.opcao === 'dinheiro' ? 'pagamento' : f.opcao
  const forma = f.opcao === 'pix' || f.opcao === 'dinheiro' ? f.opcao : undefined
  // PIX e dinheiro com recibo assinado levam arquivo; os outros nunca
  const temArquivo = forma ? f.temArquivo : false
  const obs = f.observacao.trim()
  const erro = validarNovoLancamento({
    conta: f.conta, tipo, valor, data: f.data, forma, observacao: obs,
    temArquivo, assinado_por: f.assinadoPor,
  }, hoje)
  if (erro) return { erro }

  const campos: CamposLancamento = { clinica_id: String(clinicaId), conta: f.conta, tipo, valor: f.valor.trim(), data: f.data }
  if (forma) campos.forma = forma
  if (obs) campos.observacao = obs
  if (forma === 'dinheiro' && temArquivo && f.assinadoPor.trim()) campos.assinado_por = f.assinadoPor.trim()
  if (forma === 'pix' && f.pixId.trim()) campos.pix_id_transacao = f.pixId.trim()
  return { erro: null, campos }
}

// ── PIX dividido entre contas, com descontos (16.16) ────────────────────────

/** Como digitado: valores em texto, conta vazia = não entra no PIX. */
export interface FormPixDividido {
  partes:     Partial<Record<Conta, string>>
  descontos:  { conta: Conta; valor: string; motivo: string }[]
  valorPix:   string
  data:       string
  observacao: string
  pixId:      string
  temArquivo: boolean
}

const partesPreenchidas = (f: Pick<FormPixDividido, 'partes'>, contas: Conta[]) =>
  contas.filter(c => f.partes[c]?.trim()).map(c => ({ conta: c, texto: f.partes[c]!.trim() }))

/** Conta ao vivo do formulário: valor ilegível conta como zero. */
export function resumoPixDividido(
  f: Pick<FormPixDividido, 'partes' | 'descontos'>, contas: Conta[], valorPix: string,
): { contas: number; descontos: number; esperado: number; diferenca: number | null; fecha: boolean } {
  const n = (s: string) => { const v = parseMoeda(s); return Number.isFinite(v) ? v : 0 }
  const pix = parseMoeda(valorPix)
  const temPix = Number.isFinite(pix) && pix > 0
  const r = conferirPixDividido({
    partes: partesPreenchidas(f, contas).map(p => ({ conta: p.conta, valor: n(p.texto) })),
    descontos: f.descontos.map(d => ({ ...d, valor: n(d.valor) })),
    valorPix: temPix ? pix : 0,
  })
  return { ...r, diferenca: temPix ? r.diferenca : null, fecha: temPix && r.contas > 0 && r.diferenca === 0 }
}

/** Confere (mesmas regras do servidor) e monta o POST /lancamentos/dividido. */
export function prepararPixDividido(
  f: FormPixDividido, contas: Conta[], clinicaId: number, hoje: string,
): { erro: string; campos?: undefined } | { erro: null; campos: Record<string, string> } {
  const preenchidas = partesPreenchidas(f, contas)
  const partes: PartePix[] = preenchidas.map(p => ({ conta: p.conta, valor: parseMoeda(p.texto) }))
  const descontos: DescontoPix[] = f.descontos.map(d => ({ conta: d.conta, valor: parseMoeda(d.valor), motivo: d.motivo }))
  const erro = validarPixDividido({
    partes, descontos, valorPix: parseMoeda(f.valorPix), data: f.data, temArquivo: f.temArquivo,
  }, hoje)
  if (erro) return { erro }
  const campos: Record<string, string> = {
    clinica_id: String(clinicaId),
    valor: f.valorPix.trim(),
    data: f.data,
    partes: JSON.stringify(preenchidas.map(p => ({ conta: p.conta, valor: p.texto }))),
    descontos: JSON.stringify(f.descontos.map(d => ({ conta: d.conta, valor: d.valor.trim(), motivo: d.motivo.trim() }))),
  }
  if (f.observacao.trim()) campos.observacao = f.observacao.trim()
  if (f.pixId.trim()) campos.pix_id_transacao = f.pixId.trim()
  return { erro: null, campos }
}

/** Valor lido pela IA no formato do campo ("1500,00"). */
export function valorParaCampo(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return ''
  return v.toFixed(2).replace('.', ',')
}

// ── Leitura do comprovante (IA) ─────────────────────────────────────────────

export type CampoLido = 'valor' | 'data' | 'pixId'
export interface CamposLidos { valor: string; data: string; pixId: string }

/**
 * Junta a leitura da IA com o formulário sem apagar o que a usuária digitou:
 * só preenche o campo que está vazio ou que ela ainda não mexeu (data = hoje do
 * padrão, ou valor vindo de uma leitura anterior). Se o digitado diverge do
 * lido, quem avisa é avisosDaLeitura.
 */
export function mesclarLeitura(
  atual: CamposLidos,
  editados: Partial<Record<CampoLido, boolean>>,
  leitura: LeituraComprovante | null,
): CamposLidos {
  if (!leitura) return atual
  const livre = (c: CampoLido) => !atual[c].trim() || !editados[c]
  const novo = { ...atual }
  if (leitura.valor != null && Number.isFinite(leitura.valor) && livre('valor')) novo.valor = valorParaCampo(leitura.valor)
  if (leitura.data && livre('data')) novo.data = leitura.data
  if (leitura.id_transacao && livre('pixId')) novo.pixId = leitura.id_transacao
  return novo
}

/**
 * Avisos a mostrar: os recalculados com o que está digitado agora mais os da
 * API que a tela não sabe recalcular. Aviso da API que é o mesmo cálculo feito
 * com os dados do envio (valor/data/conta de quando o arquivo subiu) é trocado
 * pelo recálculo, para não ficar um aviso velho depois que a usuária corrige.
 * Texto igual aparece uma vez só.
 */
export function avisosDaLeitura(p: {
  leitura:   LeituraComprovante | null
  avisosApi: string[]
  /** Contexto mandado ao /comprovantes/ler (null = a chamada falhou). */
  envio:     ContextoAvaliacao | null
  agora:     ContextoAvaliacao
}): string[] {
  const locais = avaliarLeitura(p.leitura, p.agora)
  const doEnvio = new Set(p.envio ? avaliarLeitura(p.leitura, p.envio) : [])
  const daApi = p.avisosApi.filter(a => !doEnvio.has(a))
  return Array.from(new Set([...daApi, ...locais]))
}

/** Comprovante repetido: pelo arquivo (mesmo sha256) ou pelo ID PIX lido. */
export interface Duplicidade {
  id:    number
  por:   'arquivo' | 'pix_id'
  /** ID PIX que bateu com outro lançamento (só quando por = 'pix_id'). */
  pixId: string | null
}

/**
 * Lê a duplicidade da resposta do /comprovantes/ler. Sem `duplicado_por` na
 * resposta, trata como arquivo repetido (bloqueia; o servidor confere de novo
 * ao salvar de qualquer jeito).
 */
export function duplicidadeDaResposta(
  r: { duplicado_id?: number | null; duplicado_por?: string | null },
  leitura: LeituraComprovante | null,
): Duplicidade | null {
  if (r.duplicado_id == null) return null
  if (r.duplicado_por === 'pix_id' && leitura?.id_transacao) {
    return { id: r.duplicado_id, por: 'pix_id', pixId: leitura.id_transacao.trim() }
  }
  return { id: r.duplicado_id, por: 'arquivo', pixId: null }
}

/**
 * O botão fica travado? Arquivo repetido trava sempre. ID PIX repetido só
 * enquanto o campo ainda tem aquele ID: se a usuária corrigiu ou apagou, libera
 * (o servidor confere de novo ao salvar e devolve 409 se for repetido mesmo).
 */
export function duplicidadeBloqueia(d: Duplicidade | null, pixIdAtual: string): boolean {
  if (!d) return false
  if (d.por === 'arquivo') return true
  return pixIdAtual.trim() === d.pixId
}

// ── Requisições fora de ordem ───────────────────────────────────────────────

/**
 * Contador de requisições: cada carga pega um "ainda vale?" e só aplica a
 * resposta se nenhuma carga mais nova começou depois (trocar de mês rápido não
 * deixa a resposta antiga sobrescrever a nova).
 */
export function controleDeRequisicoes() {
  let atual = 0
  return {
    iniciar(): () => boolean {
      const id = ++atual
      return () => id === atual
    },
  }
}

// ── URLs ────────────────────────────────────────────────────────────────────

const BASE = '/api/admin/financeiro-clinicas'

export interface FiltrosComprovantes {
  clinica_id?: number | string | null
  conta?:      Conta | '' | null
  inicio?:     string | null
  fim?:        string | null
  situacao?:   SituacaoLancamento | '' | null
}

function query(p: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(p)) if (v !== null && v !== undefined && v !== '') sp.set(k, String(v))
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export function urlComprovantes(f: FiltrosComprovantes): string {
  return `${BASE}/comprovantes${query({ clinica_id: f.clinica_id, conta: f.conta, inicio: f.inicio, fim: f.fim, situacao: f.situacao })}`
}

export function urlExportar(inicio: string, fim: string, clinicaId?: number | string | null): string {
  return `${BASE}/exportar${query({ inicio, fim, clinica_id: clinicaId })}`
}

export const urlComprovante = (id: number) => `${BASE}/lancamentos/${id}/comprovante`
export const urlAnexoExtra = (id: number, arquivo: string) => `${BASE}/lancamentos/${id}/anexos${query({ arquivo })}`

export interface NovoAnexo { arquivo: File | null; descricao: string; paraClinica: boolean }
export const ANEXO_VAZIO: NovoAnexo = { arquivo: null, descricao: '', paraClinica: false }

/** Envia um anexo extra; devolve a mensagem de erro, ou null se deu certo. */
export async function enviarAnexoExtra(id: number, a: NovoAnexo): Promise<string | null> {
  if (!a.arquivo) return 'Escolha a foto ou o PDF.'
  if (!a.descricao.trim()) return 'Diga o que é o anexo.'
  const fd = new FormData()
  fd.append('arquivo', a.arquivo)
  fd.append('descricao', a.descricao.trim())
  if (a.paraClinica) fd.append('para_clinica', '1')
  try {
    const res = await fetch(`${BASE}/lancamentos/${id}/anexos`, { method: 'POST', body: fd })
    if (res.ok) return null
    const j = await res.json().catch(() => ({})) as { error?: string }
    return j.error ?? `Erro ao anexar (erro ${res.status}).`
  } catch {
    return 'Erro de conexão. Tente de novo.'
  }
}

export const urlRecibo = (id: number) => `${BASE}/lancamentos/${id}/recibo`
export const urlFechamentoPdf = (clinicaId: number, mes: string, comComprovantes = false) =>
  `${BASE}/clinica/${clinicaId}/fechamento${query({ mes, comprovantes: comComprovantes ? 1 : null })}`
export const urlFechamentoArquivo = (id: number) => `${BASE}/fechamentos/${id}/arquivo`

// ── Alertas do dashboard ────────────────────────────────────────────────────

// Formato definido em alertas.ts (puro), devolvido por GET /api/admin/dashboard/alertas.
export type { AlertasFinanceiroClinicas }

export function contarAlertasFinanceiro(f: AlertasFinanceiroClinicas | null | undefined): number {
  if (!f) return 0
  return (f.aguardando_assinatura?.length ?? 0) + (f.aluguel_em_aberto?.length ?? 0) + (f.fechamento_pendente?.length ?? 0)
}
