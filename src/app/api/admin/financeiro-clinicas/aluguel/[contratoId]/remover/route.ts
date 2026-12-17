import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../../../_auth'

// POST — remove um contrato de aluguel (não apaga: marca removido_em; os
// meses dele saem da conta e o contrato anterior volta a valer).
export async function POST(request: NextRequest, props: { params: Promise<{ contratoId: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.contratoId)
  if (!id) return NextResponse.json({ error: 'Contrato inválido.' }, { status: 400 })

  // O filtro removido_em IS NULL no UPDATE evita remover duas vezes
  const { data, error } = await supabase
    .from('clinica_aluguel')
    .update({ removido_em: new Date().toISOString(), removido_por: auth.session.userId })
    .eq('id', id)
    .is('removido_em', null)
    .select('id')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: 'Contrato não encontrado ou já removido.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
