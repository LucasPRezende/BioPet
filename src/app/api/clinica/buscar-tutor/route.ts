import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { parseClinicaSession, CLINICA_COOKIE_NAME } from '@/lib/clinica-auth'
import { sanitizeOrTerm } from '@/lib/search-utils'
import { normalizeTelefone } from '@/lib/telefone'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

// Esta rota tem DOIS ramos com escopos deliberadamente diferentes:
//
//   • Ramo NOME (?q= alfabético) — ESCOPADO na clínica da sessão: só devolve
//     tutores que já têm agendamento com ela. Antes era global, e duas letras
//     em ?q= paginavam a base inteira de clientes da BioPet (inclusive a das
//     clínicas concorrentes) varrendo o alfabeto. Decisão tomada em dez/2026
//     depois da telemetria de uso (set–dez/2026), que foi removida.
//
//   • Ramo TELEFONE/CPF (?q= numérico) — GLOBAL de propósito: é o caminho de
//     deduplicação entre clínicas (a clínica B agenda para um tutor cadastrado
//     pela clínica A sem duplicar tutor nem pet). Para não virar varredura,
//     exige o número COMPLETO e casa por IGUALDADE — nada de prefixo.
//
// Nos dois ramos o CPF nunca sai: vai só `tem_cpf`, que o formulário usa para
// travar o campo (o backend de agendamento mantém o CPF já gravado).
const MIN_DIGITOS_TELEFONE = 10

// Teto de agendamentos lidos para descobrir os tutores da clínica. O filtro por
// nome já vem aplicado no banco, então na prática isso nunca é atingido.
const MAX_AGENDAMENTOS_VARREDURA = 500
const MAX_TUTORES_ESCOPO = 200

const CAMPOS_TUTOR = 'id, nome, telefone, cpf, pets(id, nome, especie, raca, falecido)'

interface PetRow {
  id: number
  nome: string
  especie: string | null
  raca: string | null
  falecido?: boolean | null
}

interface TutorRow {
  id: number
  nome: string | null
  telefone: string
  cpf?: string | null
  pets?: PetRow[] | null
}

/**
 * O que a clínica pode ver de um tutor: sem CPF (só se ele existe) e sem pet
 * falecido. O filtro do pet é aqui, e não no select, porque o PostgREST não
 * filtra linha embutida sem !inner — o que esconderia o tutor que só tem pet
 * falecido.
 */
function mascararTutorParaClinica(t: TutorRow) {
  return {
    id:       t.id,
    nome:     t.nome,
    telefone: t.telefone,
    tem_cpf:  Boolean(t.cpf),
    pets:     (t.pets ?? [])
      .filter(p => !p.falecido)
      .map(({ id, nome, especie, raca }) => ({ id, nome, especie, raca })),
  }
}

export async function GET(request: NextRequest) {
  const token = (await cookies()).get(CLINICA_COOKIE_NAME)?.value
  if (!token) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
  const session = await parseClinicaSession(token)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })

  // A busca dinâmica do formulário dispara a cada pausa na digitação (350ms):
  // 40/min por clínica cobre o uso normal e corta varredura automatizada.
  const rl = checkRateLimit(`clinica-buscar-tutor:${session.clinicaId}`, 40, 60_000)
  if (!rl.allowed) {
    return rateLimitResponse('Muitas buscas em sequência. Aguarde alguns segundos.', rl.retryAfterSeconds)
  }

  // Suporte a busca dinâmica por nome ou telefone (?q=) e busca direta por telefone (?telefone=)
  const q        = request.nextUrl.searchParams.get('q')?.trim() ?? ''
  const telParam = request.nextUrl.searchParams.get('telefone')?.trim() ?? ''
  const termo    = q || telParam

  if (!termo) return NextResponse.json([])

  const digits  = termo.replace(/\D/g, '')
  const telNorm = normalizeTelefone(digits)
  // 8 dígitos já é "cara de telefone" (número sem DDD); a partir daí o termo
  // nunca cai no ramo de nome — telefone incompleto simplesmente não acha nada.
  const isPhone = digits.length >= 8

  // Busca dinâmica — retorna lista
  if (q) {
    if (isPhone) {
      // Telefone incompleto: não devolve nada. Evita varredura por prefixo.
      if (digits.length < MIN_DIGITOS_TELEFONE) return NextResponse.json([])

      const orParts = [`telefone.eq.${digits}`, `telefone.eq.${telNorm}`]
      if (digits.length === 11) orParts.push(`cpf.eq.${digits}`)

      const { data, error } = await supabase
        .from('tutores')
        .select(CAMPOS_TUTOR)
        .or(orParts.join(','))
        .order('nome')
        .limit(8)

      if (error) return NextResponse.json({ error: 'Erro ao buscar tutor.' }, { status: 500 })
      return NextResponse.json(((data ?? []) as TutorRow[]).map(mascararTutorParaClinica))
    }

    const qSafe = sanitizeOrTerm(q)
    if (!qSafe) return NextResponse.json([])

    // Ramo de nome: só os tutores que já passaram por esta clínica.
    //
    // O vínculo tutor↔clínica NÃO existe em `tutores` — ele é sempre derivado
    // de um agendamento, e por três caminhos diferentes:
    //
    //   1. clinica_id          — a clínica originou o agendamento, ou cobra do
    //                            tutor e repassa à BioPet.
    //   2. comissao_clinica_id — a BioPet recebeu direto do tutor, mas a
    //                            clínica coletou o material (ver v43).
    //   3. veterinario_id      — o tutor procurou a BioPet direto, mas o vet
    //                            responsável é da clínica: o encaminhamento é
    //                            dela, então o paciente é dela.
    //
    // Olhar só o (1) esconderia da clínica pacientes que são dela.
    // session.clinicaId e os ids dos vets vêm do banco/sessão — não é texto cru.
    const { data: vetsDaClinica, error: errVets } = await supabase
      .from('veterinarios')
      .select('id')
      .eq('clinica_id', session.clinicaId)
    if (errVets) return NextResponse.json({ error: 'Erro ao buscar tutor.' }, { status: 500 })

    const vetIds = (vetsDaClinica ?? [])
      .map(v => Number(v.id))
      .filter(id => Number.isInteger(id) && id > 0)

    const condicoesDeVinculo = [
      `clinica_id.eq.${session.clinicaId}`,
      `comissao_clinica_id.eq.${session.clinicaId}`,
    ]
    if (vetIds.length > 0) condicoesDeVinculo.push(`veterinario_id.in.(${vetIds.join(',')})`)

    const { data: vinculos, error: errVinc } = await supabase
      .from('agendamentos')
      .select('tutor_id, tutores!inner(nome)')
      .or(condicoesDeVinculo.join(','))
      .ilike('tutores.nome', `%${qSafe}%`)
      .limit(MAX_AGENDAMENTOS_VARREDURA)
    if (errVinc) return NextResponse.json({ error: 'Erro ao buscar tutor.' }, { status: 500 })

    const idsDaClinica = Array.from(
      new Set((vinculos ?? []).map(v => v.tutor_id).filter(Boolean)),
    ).slice(0, MAX_TUTORES_ESCOPO)

    if (idsDaClinica.length === 0) return NextResponse.json([])

    const { data, error } = await supabase
      .from('tutores')
      .select(CAMPOS_TUTOR)
      .in('id', idsDaClinica)
      .order('nome')
      .limit(8)

    if (error) return NextResponse.json({ error: 'Erro ao buscar tutor.' }, { status: 500 })
    return NextResponse.json(((data ?? []) as TutorRow[]).map(mascararTutorParaClinica))
  }

  // Busca direta por telefone — retorna { tutor, pets } (compatibilidade)
  if (digits.length < MIN_DIGITOS_TELEFONE) {
    return NextResponse.json({ tutor: null, pets: [] })
  }

  const { data: tutor, error: errTutor } = await supabase
    .from('tutores')
    .select(CAMPOS_TUTOR)
    .or(`telefone.eq.${telNorm},telefone.eq.${digits}`)
    .maybeSingle()

  if (errTutor) return NextResponse.json({ error: 'Erro ao buscar tutor.' }, { status: 500 })
  if (!tutor) return NextResponse.json({ tutor: null, pets: [] })

  const { pets, ...dadosDoTutor } = mascararTutorParaClinica(tutor as TutorRow)
  return NextResponse.json({ tutor: dadosDoTutor, pets })
}
