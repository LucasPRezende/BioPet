import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { verifyAgentKey } from '@/lib/agent-auth'
import { resolverTutorDaConversa } from '@/lib/agente/tutor-da-conversa'
import { normalizarEspecie } from '@/lib/especies'

export async function POST(request: NextRequest) {
  if (!verifyAgentKey(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const { telefone, nome, raca } = body ?? {}
  const especie = normalizarEspecie(body?.especie) // "gato" -> "Felina", etc.

  if (!nome) {
    return NextResponse.json({ error: 'Campo "nome" é obrigatório.' }, { status: 400 })
  }

  // O dono do pet é o tutor do telefone da conversa; o tutor_id da IA é ignorado.
  const dono = await resolverTutorDaConversa(telefone)
  if (!dono.ok) return NextResponse.json(dono.corpo, { status: dono.status })
  const tutorId = dono.tutorId

  // Verifica se já existe pet com o mesmo nome para este tutor
  const { data: existing, error: existingError } = await supabase
    .from('pets')
    .select('id, nome, especie, raca')
    .eq('tutor_id', tutorId)
    .ilike('nome', nome)
    .maybeSingle()

  // Se essa checagem falhar, NÃO pode seguir pro insert — criaria um pet
  // duplicado caso o pet já existisse de verdade e a falha tenha escondido isso.
  if (existingError) {
    return NextResponse.json(
      { erro: true, mensagem: 'Falha ao verificar pet existente. Tente novamente em instantes.' },
      { status: 500 },
    )
  }
  if (existing) return NextResponse.json(existing, { status: 200 })

  const { data, error } = await supabase
    .from('pets')
    .insert({ tutor_id: tutorId, nome, especie: especie ?? null, raca: raca ?? null })
    .select('id, nome, especie, raca')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json(data, { status: 201 })
}
