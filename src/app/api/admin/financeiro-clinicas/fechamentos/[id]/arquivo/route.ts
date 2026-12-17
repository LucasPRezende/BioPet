import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../../../_auth'
import { lerComprovante, mimeDoNome } from '@/lib/financeiro-clinicas/arquivos'

// GET — arquivo do fechamento mensal assinado, inline.
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Fechamento inválido.' }, { status: 400 })

  const { data: f } = await supabase
    .from('clinica_fechamentos')
    .select('id, arquivo_assinado, arquivo_mime')
    .eq('id', id)
    .maybeSingle()
  if (!f?.arquivo_assinado) return NextResponse.json({ error: 'Fechamento não encontrado.' }, { status: 404 })

  const nome = String(f.arquivo_assinado)
  const buf = await lerComprovante(nome)
  if (!buf) return NextResponse.json({ error: 'Arquivo do fechamento não encontrado.' }, { status: 404 })

  const ext = nome.split('.').pop()
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': (f.arquivo_mime as string | null) || mimeDoNome(nome),
      'Content-Disposition': `inline; filename="fechamento-${id}.${ext}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
