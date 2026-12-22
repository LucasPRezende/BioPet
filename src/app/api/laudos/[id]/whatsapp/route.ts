import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { sendWhatsAppDocument } from '@/lib/evolution'
import { readPdf } from '@/lib/pdf-storage'
import { mensagemLaudoCliente } from '@/lib/laudo-mensagem'

function randomDelay() {
  const ms = Math.floor(Math.random() * 6000) + 4000 // 4–10 segundos
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session) {
    return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })
  }

  const id = Number(params.id)
  if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  let destino: 'tutor' | 'vet' | 'ambos' = 'ambos'
  try {
    const body = await req.json()
    if (body?.destino === 'tutor' || body?.destino === 'vet') destino = body.destino
  } catch { /* body vazio = ambos */ }

  const { data: laudo, error } = await supabase
    .from('laudos')
    .select('nome_pet, tutor, telefone, filename, original_name, token, system_user_id, veterinarios(whatsapp)')
    .eq('id', id)
    .single()

  if (error || !laudo) return NextResponse.json({ error: 'Laudo não encontrado' }, { status: 404 })
  if (session.role !== 'admin' && Number(laudo.system_user_id) !== Number(session.userId)) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })
  }
  if (!laudo.filename)  return NextResponse.json({ error: 'Laudo sem arquivo.' }, { status: 422 })

  // Envia o conteúdo do PDF direto (base64) — o endpoint /api/pdf agora exige
  // login, então não dá mais para a Evolution buscar por URL.
  const buffer = await readPdf(laudo.filename)
  if (!buffer) return NextResponse.json({ error: 'Arquivo do laudo não encontrado.' }, { status: 404 })
  const pdfBase64   = buffer.toString('base64')
  const fileName    = laudo.original_name ?? `laudo_${laudo.nome_pet}.pdf`
  const vetWhatsapp = (laudo.veterinarios as unknown as { whatsapp: string | null } | null)?.whatsapp

  let okTutor = true
  let okVet   = true

  if (destino === 'tutor' || destino === 'ambos') {
    okTutor = await sendWhatsAppDocument(
      laudo.telefone,
      pdfBase64,
      fileName,
      mensagemLaudoCliente(laudo.nome_pet),
    )
  }

  if ((destino === 'vet' || destino === 'ambos') && vetWhatsapp) {
    if (destino === 'ambos') await randomDelay()
    okVet = await sendWhatsAppDocument(
      vetWhatsapp,
      pdfBase64,
      fileName,
      `Segue o PDF do laudo do *${laudo.nome_pet}* (tutor: ${laudo.tutor}).`,
    )
  }

  if (!okTutor || !okVet) {
    const falhou = [!okTutor && 'tutor', !okVet && 'veterinário'].filter(Boolean).join(' e ')
    return NextResponse.json({ error: `Falha ao enviar para: ${falhou}` }, { status: 502 })
  }

  return NextResponse.json({ ok: true })
}
