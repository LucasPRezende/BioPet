import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { lerComprovante, mimeDoNome } from '@/lib/financeiro-clinicas/arquivos'

export const dynamic = 'force-dynamic'

// GET — comprovante de um pagamento da PRÓPRIA clínica (portal), inline.
// Lançamento de outra clínica responde 404 (não revela que existe).
export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const token = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!token) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  const sessao = await parseClinicaSession(token)
  if (!sessao) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })

  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Comprovante não encontrado.' }, { status: 404 })

  const { data: l } = await supabase
    .from('clinica_lancamentos')
    .select('id, clinica_id, comprovante_arquivo, comprovante_mime')
    .eq('id', id)
    .eq('clinica_id', sessao.clinicaId)
    .maybeSingle()
  // Confere de novo fora do banco: nunca servir arquivo de outra clínica.
  if (!l || Number(l.clinica_id) !== sessao.clinicaId || Number(l.id) !== id || !l.comprovante_arquivo) {
    return NextResponse.json({ error: 'Comprovante não encontrado.' }, { status: 404 })
  }

  const nome = String(l.comprovante_arquivo)
  const buf = await lerComprovante(nome)
  if (!buf) return NextResponse.json({ error: 'Comprovante não encontrado.' }, { status: 404 })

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
