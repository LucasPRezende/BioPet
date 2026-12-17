import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../../../_auth'
import { validarCancelamento, type Lancamento } from '@/lib/financeiro-clinicas/regras'
import { sincronizarBaixas } from '@/lib/financeiro-clinicas/dados'

// POST — cancela um lançamento (não apaga: fica no histórico, fora do saldo).
// JSON { motivo }. Em repasse/comissão, desfaz a baixa que ele tinha dado.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Lançamento inválido.' }, { status: 400 })

  const body = await request.json().catch(() => null)
  const motivo = typeof body?.motivo === 'string' ? body.motivo.trim().slice(0, 500) : ''

  const { data: lanc } = await supabase
    .from('clinica_lancamentos')
    .select('id, clinica_id, conta, status, cancelado_em')
    .eq('id', id)
    .maybeSingle()
  if (!lanc) return NextResponse.json({ error: 'Lançamento não encontrado.' }, { status: 404 })

  const l = lanc as Pick<Lancamento, 'id' | 'clinica_id' | 'conta' | 'status' | 'cancelado_em'>
  const erro = validarCancelamento(l, motivo)
  if (erro) return NextResponse.json({ error: erro }, { status: l.cancelado_em ? 409 : 400 })

  // Só cancela o que ainda não foi cancelado (o filtro no UPDATE evita corrida)
  const { data, error } = await supabase
    .from('clinica_lancamentos')
    .update({ cancelado_em: new Date().toISOString(), cancelado_por: auth.session.userId, cancelado_motivo: motivo })
    .eq('id', id)
    .is('cancelado_em', null)
    .select('id')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: 'Esse lançamento já foi cancelado.' }, { status: 409 })

  // Sempre refaz a baixa em repasse/comissão, sem olhar o status lido antes
  // do UPDATE (o recibo assinado pode ter sido anexado no meio). A
  // ressincronização compara com o banco e só mexe no que mudou.
  let aviso: string | undefined
  if (l.conta === 'repasse' || l.conta === 'comissao') {
    try {
      await sincronizarBaixas(l.clinica_id, l.conta)
    } catch (e) {
      console.error('[financeiro-clinicas] falha ao refazer a baixa dos exames:', e)
      aviso = 'Lançamento cancelado, mas a baixa dos exames não foi refeita; ela é refeita no próximo lançamento desta conta.'
    }
  }
  return NextResponse.json({ ok: true, ...(aviso ? { aviso } : {}) })
}
