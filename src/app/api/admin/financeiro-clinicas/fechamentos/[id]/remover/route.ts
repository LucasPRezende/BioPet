import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro, texto } from '../../../_auth'

// POST — remove um fechamento assinado anexado errado. JSON { motivo }.
// Não apaga: marca removido_em/removido_por (o arquivo fica no disco) e
// acrescenta o motivo à observação (a tabela não tem coluna de motivo).
// Depois disso dá para anexar outro fechamento no mesmo mês.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Fechamento inválido.' }, { status: 400 })

  const body = await request.json().catch(() => null)
  const motivo = texto(body?.motivo, 300)
  if (!motivo) return NextResponse.json({ error: 'Informe o motivo da remoção.' }, { status: 400 })

  const { data: f } = await supabase
    .from('clinica_fechamentos')
    .select('id, observacao, removido_em')
    .eq('id', id)
    .is('removido_em', null)
    .maybeSingle()
  if (!f || f.removido_em) return NextResponse.json({ error: 'Fechamento não encontrado ou já removido.' }, { status: 404 })

  const anterior = typeof f.observacao === 'string' ? f.observacao.trim() : ''
  const observacao = anterior ? `${anterior} — Removido: ${motivo}` : `Removido: ${motivo}`

  // O filtro removido_em IS NULL no UPDATE evita remover duas vezes
  const { data, error } = await supabase
    .from('clinica_fechamentos')
    .update({ removido_em: new Date().toISOString(), removido_por: auth.session.userId, observacao })
    .eq('id', id)
    .is('removido_em', null)
    .select('id')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: 'Fechamento não encontrado ou já removido.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
