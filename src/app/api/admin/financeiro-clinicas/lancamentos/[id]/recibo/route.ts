import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { exigirAdmin, idDoParametro } from '../../../_auth'
import { SENTIDO_CONTA, type Conta } from '@/lib/financeiro-clinicas/regras'
import { gerarReciboDinheiroPDF, type ReciboDinheiroData } from '@/lib/generate-recibo-dinheiro-pdf'

export const maxDuration = 60

const NOME_BIOPET = 'BioPet Medicina Veterinária'

// GET — PDF do recibo de um pagamento em dinheiro, para imprimir e a clínica
// assinar (aguardando ou já confirmado; cancelado não tem recibo).
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Lançamento inválido.' }, { status: 400 })

  const { data: l } = await supabase
    .from('clinica_lancamentos')
    .select('id, clinica_id, conta, tipo, valor, data, forma, observacao, cancelado_em')
    .eq('id', id)
    .maybeSingle()
  if (!l) return NextResponse.json({ error: 'Lançamento não encontrado.' }, { status: 404 })
  if (l.tipo !== 'pagamento' || l.forma !== 'dinheiro') {
    return NextResponse.json({ error: 'Recibo só existe para pagamento em dinheiro.' }, { status: 400 })
  }
  if (l.cancelado_em) return NextResponse.json({ error: 'Esse lançamento foi cancelado.' }, { status: 400 })

  const { data: clinica } = await supabase.from('clinicas').select('id, nome').eq('id', l.clinica_id).maybeSingle()
  const clinicaNome = (clinica?.nome as string | undefined) ?? 'Clínica'

  const conta = l.conta as Conta
  const clinicaPaga = SENTIDO_CONTA[conta] === 'clinica_para_biopet'
  const dados: ReciboDinheiroData = {
    lancamento_id: Number(l.id),
    clinica_nome: clinicaNome,
    conta,
    valor: Number(l.valor),
    data: String(l.data),
    pagador:   clinicaPaga ? clinicaNome : NOME_BIOPET,
    recebedor: clinicaPaga ? NOME_BIOPET : clinicaNome,
    observacao: (l.observacao as string | null) ?? null,
    emitido_em: new Date().toISOString(),
  }

  try {
    const pdf = await gerarReciboDinheiroPDF(dados)
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="recibo-${id}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao gerar o recibo.' }, { status: 500 })
  }
}
