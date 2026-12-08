import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { planoDeTubos, type ItemDoPedido } from '@/lib/lab-tubos-db'
import { montarEtiquetas } from '@/lib/lab-tubos'
import { dataSP } from '@/lib/lab-financeiro'
import { generateEtiquetasTuboPDF } from '@/lib/generate-etiqueta-tubo-pdf'

export const dynamic = 'force-dynamic'

type Rel<T> = T | T[] | null
const um = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r)

const ddmmaaaa = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}` }

// PDF das etiquetas de tubo do pedido, para a térmica 10x15.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const pedidoId = Number((await params).id)
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  const { data, error } = await supabase
    .from('pedido_lab')
    .select('id, status, tutores(nome), pets(nome, especie), pedido_lab_item(lab_exame_id, laboratorio_id, nome, lab_laboratorios(nome))')
    .eq('id', pedidoId)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 })
  if (data.status === 'cancelado') return NextResponse.json({ error: 'Pedido cancelado não tem etiqueta.' }, { status: 409 })

  const itens = ((data.pedido_lab_item ?? []) as unknown as (Omit<ItemDoPedido, 'lab_laboratorios'> & { lab_laboratorios: Rel<{ nome: string }> })[])
    .map(i => ({ ...i, lab_laboratorios: um(i.lab_laboratorios) }))
  if (itens.length === 0) return NextResponse.json({ error: 'Pedido sem exames.' }, { status: 409 })

  try {
    const recipientes = await planoDeTubos(itens)
    const pet   = um(data.pets as Rel<{ nome: string | null; especie: string | null }>)
    const tutor = um(data.tutores as Rel<{ nome: string | null }>)
    const etiquetas = montarEtiquetas(recipientes, {
      pedidoId,
      pet:     pet?.nome ?? '—',
      especie: pet?.especie ?? null,
      tutor:   tutor?.nome ?? '—',
      data:    ddmmaaaa(dataSP(new Date())),
    })
    const pdf = await generateEtiquetasTuboPDF(etiquetas)
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type':        'application/pdf',
        'Content-Disposition': `inline; filename="etiquetas-pedido-${pedidoId}.pdf"`,
        'Cache-Control':       'private, no-store',
      },
    })
  } catch (e) {
    console.error('[labs/etiquetas] erro ao gerar PDF:', e)
    return NextResponse.json({ error: 'Erro ao gerar as etiquetas.' }, { status: 500 })
  }
}
