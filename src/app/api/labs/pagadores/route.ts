// Como cada clínica / vet parceiro paga os pedidos de Labs Parceiros:
// 'na_hora' (paga cada pedido, como o tutor) ou 'fatura' (acumula e recebe
// fatura com vencimento no dia lab_dia_vencimento). Só admin.
//
// Mudar a configuração NÃO mexe em pedidos já criados: a forma de cobrança é
// gravada no pedido quando ele nasce e vale só para os próximos.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

async function exigirAdmin(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') {
    return { erro: NextResponse.json({ error: 'Acesso negado.' }, { status: 403 }) }
  }
  return { session }
}

export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  const [clinicasRes, vetsRes] = await Promise.all([
    supabase.from('clinicas')
      .select('id, nome, ativo, lab_cobranca, lab_dia_vencimento')
      .order('nome'),
    supabase.from('veterinarios')
      .select('id, nome, clinica_id, lab_cobranca, lab_dia_vencimento')
      .order('nome'),
  ])
  if (clinicasRes.error || vetsRes.error) {
    console.error('[labs/pagadores GET]', clinicasRes.error ?? vetsRes.error)
    return NextResponse.json({ error: 'Erro ao carregar clínicas e veterinários.' }, { status: 500 })
  }

  return NextResponse.json({
    clinicas: clinicasRes.data ?? [],
    vets:     vetsRes.data ?? [],
  })
}

/** Valida o corpo do PATCH. Devolve a mensagem de erro ou os valores limpos. */
function validarConfig(body: Record<string, unknown>):
  | { erro: string }
  | { tabela: 'clinicas' | 'veterinarios'; id: number; lab_cobranca: 'na_hora' | 'fatura'; lab_dia_vencimento: number | null } {
  const tipo = body.tipo
  if (tipo !== 'clinica' && tipo !== 'vet') return { erro: 'Tipo inválido (clinica ou vet).' }

  const id = Number(body.id)
  if (!Number.isInteger(id) || id <= 0) return { erro: 'ID inválido.' }

  const cobranca = body.lab_cobranca
  if (cobranca !== 'na_hora' && cobranca !== 'fatura') {
    return { erro: 'Forma de cobrança inválida (na_hora ou fatura).' }
  }

  const diaRaw = body.lab_dia_vencimento
  let dia: number | null = null
  if (diaRaw !== null && diaRaw !== undefined && diaRaw !== '') {
    dia = Number(diaRaw)
    if (!Number.isInteger(dia) || dia < 1 || dia > 28) {
      return { erro: 'Dia de vencimento deve ser um número de 1 a 28.' }
    }
  }

  return {
    tabela: tipo === 'clinica' ? 'clinicas' : 'veterinarios',
    id,
    lab_cobranca: cobranca,
    lab_dia_vencimento: dia,
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  const v = validarConfig(body)
  if ('erro' in v) return NextResponse.json({ error: v.erro }, { status: 400 })

  const { data, error } = await supabase
    .from(v.tabela)
    .update({ lab_cobranca: v.lab_cobranca, lab_dia_vencimento: v.lab_dia_vencimento })
    .eq('id', v.id)
    .select('id, nome, lab_cobranca, lab_dia_vencimento')

  if (error) {
    console.error('[labs/pagadores PATCH]', error)
    return NextResponse.json({ error: 'Erro ao salvar.' }, { status: 500 })
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: v.tabela === 'clinicas' ? 'Clínica não encontrada.' : 'Veterinário não encontrado.' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, pagador: data[0] })
}
