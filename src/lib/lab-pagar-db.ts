/**
 * lab-pagar-db.ts — leitura do banco para o "a pagar aos labs" e para o
 * financeiro dos Labs Parceiros sem frete, mais os agregados puros usados nas
 * telas (rótulo da referência, lucro por lab / origem / exame).
 *
 * Regras de dinheiro ficam em lab-financeiro.ts (agruparAPagar, resumoLucro…);
 * aqui só se busca o que elas precisam e se monta a resposta.
 */
import { supabase } from '@/lib/supabase'
import {
  agruparAPagar, round2, STATUS_PEDIDO, type GrupoAPagar, type ItemAPagar, type LabConfig, type ModoPagamentoLab,
} from '@/lib/lab-financeiro'

export const STATUS_DEVE_AO_LAB = ['enviado', 'concluido'] as const

/**
 * Status de pedido que contam no financeiro: os do fluxo novo menos 'cancelado'.
 * O DEV tem pedidos de uma branch antiga ('rascunho' etc.) que ficam de fora.
 */
export const STATUS_PEDIDO_VALIDOS: string[] = STATUS_PEDIDO.filter(s => s !== 'cancelado')

/** Pedido conta no financeiro (status conhecido e não cancelado)? */
export function pedidoConta(p: { status: string }): boolean {
  return STATUS_PEDIDO_VALIDOS.includes(p.status)
}

/** Valor monetário do banco; nulo (dado antigo) vira 0. */
export function num(v: unknown): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

const PAGINA = 1000   // limite padrão de linhas por select do PostgREST
const LOTE_IN = 200   // ids por filtro .in() (evita URL gigante)

// ── Helpers de consulta ───────────────────────────────────────────────────────

type Resultado = { data: unknown[] | null; error: { message: string } | null }
type ConsultaPaginavel = { range: (de: number, ate: number) => PromiseLike<Resultado> }

/** Busca todas as linhas de uma consulta, de 1000 em 1000. */
export async function buscarTodos<T = Record<string, unknown>>(
  montar: () => ConsultaPaginavel,
): Promise<T[]> {
  const todas: T[] = []
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar().range(de, de + PAGINA - 1)
    if (error) throw new Error(error.message)
    const linhas = (data ?? []) as T[]
    todas.push(...linhas)
    if (linhas.length < PAGINA) break
  }
  return todas
}

/** Divide uma lista de ids em lotes para .in(). */
export function lotes<T>(lista: T[], tamanho = LOTE_IN): T[][] {
  const out: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) out.push(lista.slice(i, i + tamanho))
  return out
}

/** Busca linhas por uma lista de ids (em lotes), paginando cada lote. */
export async function buscarPorIds<T = Record<string, unknown>>(
  ids: (number | string)[],
  montar: (lote: (number | string)[]) => ConsultaPaginavel,
): Promise<T[]> {
  const unicos = Array.from(new Set(ids))
  const out: T[] = []
  for (const lote of lotes(unicos)) out.push(...await buscarTodos<T>(() => montar(lote)))
  return out
}

// ── Rótulos ───────────────────────────────────────────────────────────────────

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

/** '2026-12' → 'Dezembro/2026'; 'pedido:123' → 'Pedido #123'. */
export function rotuloReferencia(referencia: string): string {
  const ped = /^pedido:(\d+)$/.exec(referencia)
  if (ped) return `Pedido #${ped[1]}`
  const mes = /^(\d{4})-(\d{2})$/.exec(referencia)
  if (mes) {
    const nome = MESES[Number(mes[2]) - 1]
    if (nome) return `${nome}/${mes[1]}`
  }
  return referencia
}

// ── Laboratórios ──────────────────────────────────────────────────────────────

export interface LabInfo extends LabConfig {
  nome:  string
  ativo: boolean
}

export async function carregarLabs(): Promise<LabInfo[]> {
  const { data, error } = await supabase
    .from('lab_laboratorios')
    .select('id, nome, ativo, pagamento_modo, pagamento_dia_vencimento, pagamento_prazo_dias, margem_cliente_pct, margem_parceiro_pct')
    .order('nome')
  if (error) throw new Error(error.message)
  return (data ?? []).map(l => ({
    id:                       Number(l.id),
    nome:                     String(l.nome),
    ativo:                    l.ativo !== false,
    pagamento_modo:           (l.pagamento_modo === 'por_pedido' ? 'por_pedido' : 'mensal') as ModoPagamentoLab,
    pagamento_dia_vencimento: l.pagamento_dia_vencimento === null || l.pagamento_dia_vencimento === undefined
      ? null : Number(l.pagamento_dia_vencimento),
    pagamento_prazo_dias:     Number(l.pagamento_prazo_dias ?? 0),
    margem_cliente_pct:       Number(l.margem_cliente_pct ?? 0),
    margem_parceiro_pct:      Number(l.margem_parceiro_pct ?? 0),
  }))
}

// ── A pagar aos labs ──────────────────────────────────────────────────────────

export interface PedidoDoGrupo {
  id:          number
  enviado_em:  string
  tutor_nome:  string | null
  pet_nome:    string | null
  custo:       number   // soma do custo dos itens deste pedido no grupo
  qtd_exames:  number
  exames:      { nome: string; custo: number }[]
}

export interface ExameResumo {
  nome:        string
  qtd:         number
  custo_total: number
}

/**
 * Exames feitos no lab, juntando os iguais: "3× Hemograma — R$ 60,00".
 * Ordem: mais feitos primeiro, depois pelo nome.
 */
export function resumirExames(itens: { nome: string | null; custo_snapshot: number | string }[]): ExameResumo[] {
  const m = new Map<string, ExameResumo>()
  for (const i of itens) {
    const nome = (i.nome ?? '').trim() || 'Exame sem nome'
    const r = m.get(nome) ?? { nome, qtd: 0, custo_total: 0 }
    r.qtd++
    r.custo_total = round2(r.custo_total + num(i.custo_snapshot))
    m.set(nome, r)
  }
  return Array.from(m.values()).sort((a, b) => b.qtd - a.qtd || a.nome.localeCompare(b.nome, 'pt-BR'))
}

export interface GrupoAPagarDetalhado extends GrupoAPagar {
  laboratorio_nome: string
  pagamento_modo:   ModoPagamentoLab
  referencia_label: string
  vencido:          boolean
  qtd_exames:       number
  pedidos:          PedidoDoGrupo[]
  exames:           ExameResumo[]
}

export interface TotaisAPagar {
  a_pagar: number
  vencido: number
  por_lab: { laboratorio_id: number; nome: string; a_pagar: number; vencido: number; grupos: number }[]
}

/** Data usada para a dívida com o lab: o envio; sem ela (dado antigo), a criação do pedido. */
function dataEnvio(p: { enviado_em?: string | null; criado_em?: string | null }): string | null {
  return (p.enviado_em || p.criado_em || null) as string | null
}

/**
 * Tudo o que a BioPet deve aos labs e ainda não pagou: itens sem pagamento_lab_id
 * de pedidos enviados/concluídos, agrupados pela regra de cada lab.
 * `hoje` = 'YYYY-MM-DD' em Brasília (para marcar vencidos).
 */
export async function carregarAPagar(hoje: string, labs?: LabInfo[]): Promise<{
  grupos: GrupoAPagarDetalhado[]
  totais: TotaisAPagar
  labs:   LabInfo[]
}> {
  const listaLabs = labs ?? await carregarLabs()

  // 1) itens ainda não pagos ao lab (inclui itens de pedidos ainda não enviados;
  //    o filtro de status vem na 2ª consulta)
  const itens = await buscarTodos<{
    id: number; pedido_id: number; laboratorio_id: number; custo_snapshot: number | string; nome: string | null
  }>(() => supabase
    .from('pedido_lab_item')
    .select('id, pedido_id, laboratorio_id, custo_snapshot, nome')
    .is('pagamento_lab_id', null)
    .order('id'))

  // 2) pedidos enviados/concluídos desses itens
  const pedidos = await buscarPorIds<{
    id: number; tutor_id: number | null; pet_id: number | null; enviado_em: string | null; criado_em: string | null
  }>(itens.map(i => i.pedido_id), lote => supabase
    .from('pedido_lab')
    .select('id, tutor_id, pet_id, status, enviado_em, criado_em')
    .in('id', lote)
    .in('status', [...STATUS_DEVE_AO_LAB])
    .order('id'))
  const pedidoPorId = new Map(pedidos.map(p => [Number(p.id), p]))

  const aPagar: ItemAPagar[] = []
  for (const it of itens) {
    const ped = pedidoPorId.get(Number(it.pedido_id))
    const envio = ped ? dataEnvio(ped) : null
    if (!ped || !envio) continue
    aPagar.push({
      id:             Number(it.id),
      pedido_id:      Number(it.pedido_id),
      laboratorio_id: Number(it.laboratorio_id),
      custo_snapshot: num(it.custo_snapshot),
      enviado_em:     envio,
    })
  }

  // 3) nomes de tutor/pet para a tela
  const tutorIds = Array.from(new Set(pedidos.map(p => p.tutor_id).filter((x): x is number => !!x)))
  const petIds   = Array.from(new Set(pedidos.map(p => p.pet_id).filter((x): x is number => !!x)))
  const [tutores, pets] = await Promise.all([
    tutorIds.length ? buscarPorIds<{ id: number; nome: string }>(tutorIds, l => supabase.from('tutores').select('id, nome').in('id', l).order('id')) : [],
    petIds.length   ? buscarPorIds<{ id: number; nome: string }>(petIds,   l => supabase.from('pets').select('id, nome').in('id', l).order('id')) : [],
  ])
  const tutorNome = new Map(tutores.map(t => [Number(t.id), t.nome]))
  const petNome   = new Map(pets.map(p => [Number(p.id), p.nome]))

  const labPorId = new Map(listaLabs.map(l => [l.id, l]))
  const itemPorId = new Map(aPagar.map(i => [i.id, i]))
  const nomeDoItem = new Map(itens.map(i => [Number(i.id), i.nome]))

  const grupos: GrupoAPagarDetalhado[] = agruparAPagar(aPagar, listaLabs).map(g => {
    const lab = labPorId.get(g.laboratorio_id)!
    const porPedido = new Map<number, PedidoDoGrupo>()
    for (const itemId of g.item_ids) {
      const it = itemPorId.get(itemId)!
      let pg = porPedido.get(it.pedido_id)
      if (!pg) {
        const ped = pedidoPorId.get(it.pedido_id)!
        pg = {
          id:         it.pedido_id,
          enviado_em: it.enviado_em,
          tutor_nome: ped.tutor_id ? tutorNome.get(Number(ped.tutor_id)) ?? null : null,
          pet_nome:   ped.pet_id ? petNome.get(Number(ped.pet_id)) ?? null : null,
          custo:      0,
          qtd_exames: 0,
          exames:     [],
        }
        porPedido.set(it.pedido_id, pg)
      }
      pg.custo = round2(pg.custo + it.custo_snapshot)
      pg.qtd_exames++
      pg.exames.push({ nome: nomeDoItem.get(itemId) ?? 'Exame sem nome', custo: it.custo_snapshot })
    }
    return {
      ...g,
      laboratorio_nome: lab.nome,
      pagamento_modo:   lab.pagamento_modo,
      referencia_label: rotuloReferencia(g.referencia),
      vencido:          g.vencimento < hoje,
      qtd_exames:       g.item_ids.length,
      pedidos:          Array.from(porPedido.values()).sort((a, b) => a.id - b.id),
      exames:           resumirExames(g.item_ids.map(id => ({
        nome: nomeDoItem.get(id) ?? null, custo_snapshot: itemPorId.get(id)!.custo_snapshot,
      }))),
    }
  })

  return { grupos, totais: totaisAPagar(grupos), labs: listaLabs }
}

/** Soma o a pagar e o vencido, no total e por lab. */
export function totaisAPagar(grupos: GrupoAPagarDetalhado[]): TotaisAPagar {
  const porLab = new Map<number, TotaisAPagar['por_lab'][number]>()
  let total = 0
  let vencido = 0
  for (const g of grupos) {
    total = round2(total + g.valor_previsto)
    if (g.vencido) vencido = round2(vencido + g.valor_previsto)
    let l = porLab.get(g.laboratorio_id)
    if (!l) {
      l = { laboratorio_id: g.laboratorio_id, nome: g.laboratorio_nome, a_pagar: 0, vencido: 0, grupos: 0 }
      porLab.set(g.laboratorio_id, l)
    }
    l.a_pagar = round2(l.a_pagar + g.valor_previsto)
    if (g.vencido) l.vencido = round2(l.vencido + g.valor_previsto)
    l.grupos++
  }
  return {
    a_pagar: total,
    vencido,
    por_lab: Array.from(porLab.values()).sort((a, b) => a.nome.localeCompare(b.nome)),
  }
}

// ── Financeiro: agregados puros ───────────────────────────────────────────────

export interface ItemFinanceiro {
  pedido_id:      number
  laboratorio_id: number
  lab_exame_id:   number | null
  nome:           string
  custo_snapshot: number
  preco_snapshot: number
}

export interface LinhaLucro {
  receita:    number
  custo:      number
  lucro:      number
  margem_pct: number | null
}

function margem(receita: number, lucro: number): number | null {
  return receita > 0 ? round2((lucro / receita) * 100) : null
}

/** Receita, custo, lucro e margem por lab, pelos itens (o chamador já tirou os cancelados). */
export function lucroPorLab(itens: ItemFinanceiro[], nomes: Map<number, string>):
  (LinhaLucro & { laboratorio_id: number; nome: string; qtd_exames: number })[] {
  const m = new Map<number, { receita: number; custo: number; qtd: number }>()
  for (const it of itens) {
    const a = m.get(it.laboratorio_id) ?? { receita: 0, custo: 0, qtd: 0 }
    a.receita = round2(a.receita + num(it.preco_snapshot))
    a.custo   = round2(a.custo + num(it.custo_snapshot))
    a.qtd++
    m.set(it.laboratorio_id, a)
  }
  return Array.from(m.entries()).map(([id, a]) => {
    const lucro = round2(a.receita - a.custo)
    return {
      laboratorio_id: id,
      nome:           nomes.get(id) ?? `Lab #${id}`,
      qtd_exames:     a.qtd,
      receita:        a.receita,
      custo:          a.custo,
      lucro,
      margem_pct:     margem(a.receita, lucro),
    }
  }).sort((a, b) => b.lucro - a.lucro)
}

export type ChaveOrigem = 'tutor' | 'clinica' | 'vet'

const ROTULO_ORIGEM: Record<ChaveOrigem, string> = {
  tutor:   'Tutores (balcão)',
  clinica: 'Clínicas',
  vet:     'Veterinários',
}

/** Receita e lucro por quem pediu: tutor (admin), clínicas, vets. Ignora cancelados e status antigos. */
export function lucroPorOrigem(pedidos: {
  origem: string; status: string; valor_total: number | string | null; custo_total: number | string | null
}[]): (LinhaLucro & { origem: ChaveOrigem; rotulo: string; pedidos: number })[] {
  const ordem: ChaveOrigem[] = ['tutor', 'clinica', 'vet']
  const m = new Map<ChaveOrigem, { receita: number; custo: number; pedidos: number }>(
    ordem.map(o => [o, { receita: 0, custo: 0, pedidos: 0 }]),
  )
  for (const p of pedidos) {
    if (!pedidoConta(p)) continue
    const chave: ChaveOrigem = p.origem === 'clinica' ? 'clinica' : p.origem === 'vet' ? 'vet' : 'tutor'
    const a = m.get(chave)!
    a.receita = round2(a.receita + num(p.valor_total))
    a.custo   = round2(a.custo + num(p.custo_total))
    a.pedidos++
  }
  return ordem.map(o => {
    const a = m.get(o)!
    const lucro = round2(a.receita - a.custo)
    return { origem: o, rotulo: ROTULO_ORIGEM[o], pedidos: a.pedidos, receita: a.receita, custo: a.custo, lucro, margem_pct: margem(a.receita, lucro) }
  })
}

/** Exames que mais deram lucro (o chamador já tirou os cancelados). */
export function topExames(itens: ItemFinanceiro[], nomesLab: Map<number, string>, limite = 10):
  { lab_exame_id: number | null; nome: string; laboratorio_id: number; laboratorio_nome: string; qtd: number; receita: number; lucro: number }[] {
  const m = new Map<string, { lab_exame_id: number | null; nome: string; laboratorio_id: number; qtd: number; receita: number; lucro: number }>()
  for (const it of itens) {
    const chave = it.lab_exame_id ? `e${it.lab_exame_id}` : `n${it.laboratorio_id}|${it.nome}`
    const a = m.get(chave) ?? { lab_exame_id: it.lab_exame_id, nome: it.nome, laboratorio_id: it.laboratorio_id, qtd: 0, receita: 0, lucro: 0 }
    a.qtd++
    a.receita = round2(a.receita + num(it.preco_snapshot))
    a.lucro   = round2(a.lucro + num(it.preco_snapshot) - num(it.custo_snapshot))
    m.set(chave, a)
  }
  return Array.from(m.values())
    .sort((a, b) => b.lucro - a.lucro || b.qtd - a.qtd || a.nome.localeCompare(b.nome))
    .slice(0, limite)
    .map(a => ({ ...a, laboratorio_nome: nomesLab.get(a.laboratorio_id) ?? `Lab #${a.laboratorio_id}` }))
}

// ── Datas do período ──────────────────────────────────────────────────────────

/** 'YYYY-MM-DD' + n dias. */
export function somarDiasISO(dataISO: string, dias: number): string {
  const [y, m, d] = dataISO.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

/** Data 'YYYY-MM-DD' válida (inclusive o dia existir no mês). */
export function dataValida(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** Primeiro e último dia do mês de `hoje` ('YYYY-MM-DD'). */
export function mesDe(hoje: string): { de: string; ate: string } {
  const [y, m] = hoje.split('-').map(Number)
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { de: `${hoje.slice(0, 7)}-01`, ate: `${hoje.slice(0, 7)}-${String(ultimo).padStart(2, '0')}` }
}

/** Intervalo [início, fim) em timestamptz para filtrar criado_em por dias de Brasília. */
export function intervaloSP(de: string, ate: string): { inicio: string; fim: string } {
  return { inicio: `${de}T00:00:00-03:00`, fim: `${somarDiasISO(ate, 1)}T00:00:00-03:00` }
}
