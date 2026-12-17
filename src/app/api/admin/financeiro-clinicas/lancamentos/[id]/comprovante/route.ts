import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../../../_auth'
import { lerComprovante, mimeDoNome } from '@/lib/financeiro-clinicas/arquivos'

// GET — arquivo do comprovante (PIX ou recibo assinado), inline.
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Lançamento inválido.' }, { status: 400 })

  const { data: l } = await supabase
    .from('clinica_lancamentos')
    .select('id, comprovante_arquivo, comprovante_mime')
    .eq('id', id)
    .maybeSingle()
  if (!l?.comprovante_arquivo) return NextResponse.json({ error: 'Lançamento sem comprovante.' }, { status: 404 })

  const nome = String(l.comprovante_arquivo)
  const buf = await lerComprovante(nome)
  if (!buf) return NextResponse.json({ error: 'Arquivo do comprovante não encontrado.' }, { status: 404 })

  const ext = nome.split('.').pop()
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': (l.comprovante_mime as string | null) || mimeDoNome(nome),
      'Content-Disposition': `inline; filename="comprovante-${id}.${ext}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
