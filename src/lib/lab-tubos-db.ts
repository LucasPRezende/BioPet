/**
 * lab-tubos-db.ts — busca no catálogo o que a regra de tubos precisa
 * (categoria e correção da equipe) e monta o plano de tubos do pedido.
 */

import { supabase } from '@/lib/supabase'
import { planejarTubos, type ItemParaTubo, type RecipienteColeta } from '@/lib/lab-tubos'

export interface ItemDoPedido {
  lab_exame_id:     number
  laboratorio_id:   number
  nome:             string
  lab_laboratorios: { nome: string } | null
}

interface LinhaCatalogo { id: number; categoria: string | null; tubos?: string[] | null }

/**
 * A coluna tubos ainda não existe (v60 não rodada): Postgres 42703 na leitura,
 * PGRST204 ("Could not find the 'tubos' column") na gravação.
 */
export function colunaFaltando(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  const msg = err.message ?? ''
  return (err.code === '42703' || err.code === 'PGRST204' || /column/i.test(msg)) && /tubos/.test(msg)
}

export async function carregarCatalogoParaTubos(ids: number[]): Promise<Map<number, LinhaCatalogo>> {
  const unicos = Array.from(new Set(ids.filter(n => Number.isInteger(n) && n > 0)))
  if (unicos.length === 0) return new Map()

  const buscar = (campos: string) => supabase.from('lab_exames').select(campos).in('id', unicos)
  let res = await buscar('id, categoria, tubos')
  // Antes da v60 a coluna tubos não existe: segue só com a regra automática.
  if (colunaFaltando(res.error)) res = await buscar('id, categoria')
  if (res.error) throw new Error(res.error.message)

  return new Map(((res.data ?? []) as unknown as LinhaCatalogo[]).map(l => [Number(l.id), l]))
}

export async function planoDeTubos(itens: ItemDoPedido[]): Promise<RecipienteColeta[]> {
  const catalogo = await carregarCatalogoParaTubos(itens.map(i => Number(i.lab_exame_id)))
  const paraTubo: ItemParaTubo[] = itens.map(i => {
    const c = catalogo.get(Number(i.lab_exame_id))
    return {
      nome:           i.nome,
      categoria:      c?.categoria ?? null,
      tubos:          c?.tubos ?? null,
      laboratorio_id: Number(i.laboratorio_id),
      lab_nome:       i.lab_laboratorios?.nome ?? `Lab #${i.laboratorio_id}`,
    }
  })
  return planejarTubos(paraTubo)
}
