import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseMoeda } from '@/lib/moeda'
import { ehDuplicidade, exigirAdmin, idDoParametro, texto } from '../../../_auth'
import { VALOR_MAXIMO_LANCAMENTO, mesValido } from '@/lib/financeiro-clinicas/regras'

const MSG_DUPLICADO = 'Já existe um contrato de aluguel começando nesse mês. Remova o antigo antes de cadastrar outro.'

// POST — cadastra um contrato de aluguel (ou reajuste: contrato novo a partir
// do mês do novo valor). JSON { valor, dia_vencimento: number|null,
// vigencia_inicio: 'YYYY-MM', observacao? }.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const clinicaId = idDoParametro(params.id)
  if (!clinicaId) return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })

  const valor = typeof body.valor === 'number' ? Math.round(body.valor * 100) / 100 : parseMoeda(String(body.valor ?? ''))
  if (!Number.isFinite(valor) || valor <= 0) return NextResponse.json({ error: 'Informe um valor maior que zero.' }, { status: 400 })
  if (valor > VALOR_MAXIMO_LANCAMENTO) return NextResponse.json({ error: 'Valor acima do limite de R$ 100.000,00.' }, { status: 400 })

  let dia: number | null = null
  if (body.dia_vencimento !== null && body.dia_vencimento !== undefined && body.dia_vencimento !== '') {
    dia = Number(body.dia_vencimento)
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
      return NextResponse.json({ error: 'Dia de vencimento deve ser de 1 a 31 (ou vazio para o último dia do mês).' }, { status: 400 })
    }
  }

  const mes = body.vigencia_inicio
  if (!mesValido(mes)) return NextResponse.json({ error: 'Informe o mês em que o valor começa a valer.' }, { status: 400 })
  const vigencia = `${mes}-01`

  const { data: clinica } = await supabase.from('clinicas').select('id').eq('id', clinicaId).maybeSingle()
  if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

  const { data: existente } = await supabase
    .from('clinica_aluguel').select('id')
    .eq('clinica_id', clinicaId).eq('vigencia_inicio', vigencia).is('removido_em', null)
    .limit(1).maybeSingle()
  if (existente) return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: existente.id }, { status: 409 })

  const { data, error } = await supabase
    .from('clinica_aluguel')
    .insert({
      clinica_id: clinicaId,
      valor,
      dia_vencimento: dia,
      vigencia_inicio: vigencia,
      observacao: texto(body.observacao),
      criado_por: auth.session.userId,
    })
    .select('id')
    .single()

  if (error) {
    if (ehDuplicidade(error)) return NextResponse.json({ error: MSG_DUPLICADO }, { status: 409 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
