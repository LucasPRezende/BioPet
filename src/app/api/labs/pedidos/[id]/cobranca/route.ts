import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { destinatarioCobranca, mensagemCobranca, podeCobrar } from '@/lib/lab-cobranca'
import { gerarPreferenciaPedidoLab } from '@/lib/lab-mp'
import { sendWhatsAppText } from '@/lib/evolution'

export const dynamic = 'force-dynamic'

type Rel<T> = T | T[] | null
const um = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r)

const SELECT =
  'id, status, forma_cobranca, status_pagamento, valor_total, tipo_cobranca, clinica_id, vet_id, ' +
  'mp_init_point, mp_preference_id, ' +
  'pets(nome), tutores(nome, telefone), clinicas(nome, telefone), veterinarios(nome, whatsapp), ' +
  'pedido_lab_item(id, nome, preco_snapshot)'

// Gera (ou reaproveita) o link do Mercado Pago e manda a cobrança pelo WhatsApp
// da BioPet para quem paga o pedido. A baixa vem sozinha pelo webhook do MP.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const pedidoId = Number((await params).id)
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data, error } = await supabase.from('pedido_lab').select(SELECT).eq('id', pedidoId).maybeSingle()
  if (error) {
    if (/mp_init_point|mp_preference_id/.test(error.message ?? '')) {
      return NextResponse.json({ error: 'Para cobrar pelo WhatsApp, rode antes a migration v60 no banco.' }, { status: 409 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })

  const p = data as unknown as {
    id: number; status: string; forma_cobranca: string; status_pagamento: string; valor_total: number | string
    tipo_cobranca: string; clinica_id: number | null; vet_id: number | null
    mp_init_point: string | null; mp_preference_id: string | null
    pets: Rel<{ nome: string | null }>
    tutores: Rel<{ nome: string | null; telefone: string | null }>
    clinicas: Rel<{ nome: string | null; telefone: string | null }>
    veterinarios: Rel<{ nome: string | null; whatsapp: string | null }>
    pedido_lab_item: { id: number; nome: string; preco_snapshot: number | string }[] | null
  }

  const pode = podeCobrar(p)
  if (!pode.ok) return NextResponse.json({ error: pode.motivo }, { status: 409 })

  const dest = destinatarioCobranca(p, {
    tutor: um(p.tutores), clinica: um(p.clinicas), vet: um(p.veterinarios),
  })
  if (!dest.ok) return NextResponse.json({ error: dest.motivo }, { status: 409 })

  const itens = (p.pedido_lab_item ?? []).slice().sort((a, b) => a.id - b.id)
  const pet = um(p.pets)?.nome ?? null

  // Mesmo pedido, mesmo valor (snapshot): o link já gerado continua valendo.
  let link = p.mp_init_point
  if (!link) {
    try {
      const pref = await gerarPreferenciaPedidoLab({ pedidoId, pet, itens })
      link = pref.init_point
      const { error: errSalvar } = await supabase
        .from('pedido_lab')
        .update({ mp_init_point: pref.init_point, mp_preference_id: pref.preference_id })
        .eq('id', pedidoId)
        .eq('status_pagamento', 'pendente')
      if (errSalvar) console.error('[labs/cobranca] link gerado mas não gravado:', errSalvar.message)
    } catch (e) {
      console.error('[labs/cobranca] erro ao gerar link MP:', e)
      return NextResponse.json({ error: 'Não foi possível gerar o link do Mercado Pago.' }, { status: 502 })
    }
  }

  const texto = mensagemCobranca({
    destinatario: dest.destinatario,
    pedidoId,
    pet,
    exames: itens.map(i => i.nome),
    valor: Number(p.valor_total),
    link,
  })

  const enviado = await sendWhatsAppText(dest.destinatario.telefone, texto).catch(() => false)
  if (!enviado) {
    return NextResponse.json({
      error: 'O link foi gerado, mas o WhatsApp não enviou. Copie a mensagem e mande manualmente.',
      link, mensagem: texto, destinatario: dest.destinatario,
    }, { status: 502 })
  }

  await supabase
    .from('pedido_lab')
    .update({ cobranca_enviada_em: new Date().toISOString(), cobranca_telefone: dest.destinatario.telefone })
    .eq('id', pedidoId)

  return NextResponse.json({ ok: true, link, mensagem: texto, destinatario: dest.destinatario })
}
