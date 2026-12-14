// Catálogo dos Labs Parceiros sem frete. Só admin.
//
// GET  → { laboratorios, exames }. Cada exame vem com o preço final de venda
//        calculado no backend (precoVendaLab): ajuste manual do exame, se houver,
//        senão custo + margem do lab. Sob consulta → preço null (fora do pedido).
//        Filtros: ?laboratorio_id=1&q=cortisol&incluir_inativos=1
//        (sem incluir_inativos: só exames ativos de labs ativos — o que pode
//        entrar num pedido novo).
// POST → cria exame manual.

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import {
  validarCamposExame, exameSemPreco, enriquecerExame, casaBusca,
  type ExameLinha, type LabMargens,
} from '@/lib/labs-catalogo'
import { colunaFaltando } from '@/lib/lab-tubos-db'

const CAMPOS_LAB =
  'id, nome, ativo, pagamento_modo, pagamento_dia_vencimento, pagamento_prazo_dias, margem_cliente_pct, margem_parceiro_pct, contato, observacoes'
const CAMPOS_EXAME =
  'id, laboratorio_id, codigo, nome, categoria, material, prazo_dias_uteis, custo, preco_cliente, preco_parceiro, sob_consulta, ativo, atualizado_em'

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

  const sp = request.nextUrl.searchParams
  const incluirInativos = sp.get('incluir_inativos') === '1'
  const q = (sp.get('q') ?? '').trim()
  const labIdRaw = sp.get('laboratorio_id')
  let labId: number | null = null
  if (labIdRaw) {
    labId = Number(labIdRaw)
    if (!Number.isInteger(labId) || labId <= 0) {
      return NextResponse.json({ error: 'laboratorio_id inválido.' }, { status: 400 })
    }
  }

  let labsQuery = supabase.from('lab_laboratorios').select(CAMPOS_LAB).order('nome')
  if (!incluirInativos) labsQuery = labsQuery.eq('ativo', true)

  const examesQuery = (campos: string) => {
    let q2 = supabase.from('lab_exames').select(campos)
    if (labId) q2 = q2.eq('laboratorio_id', labId)
    if (!incluirInativos) q2 = q2.eq('ativo', true)
    // Por categoria e nome: a ordem de inserção do seed não é a do PDF (o banco não garante)
    return q2.order('laboratorio_id').order('categoria').order('nome')
  }

  const [labsRes, examesComTubo] = await Promise.all([labsQuery, examesQuery(`${CAMPOS_EXAME}, tubos`)])
  // Antes da v60 não existe a coluna tubos: segue só com a sugestão automática.
  const examesRes = colunaFaltando(examesComTubo.error) ? await examesQuery(CAMPOS_EXAME) : examesComTubo
  if (labsRes.error || examesRes.error) {
    console.error('[labs/exames GET]', labsRes.error ?? examesRes.error)
    return NextResponse.json({ error: 'Erro ao carregar o catálogo.' }, { status: 500 })
  }

  const laboratorios = (labsRes.data ?? []).map(l => ({
    ...l,
    margem_cliente_pct:  Number(l.margem_cliente_pct),
    margem_parceiro_pct: Number(l.margem_parceiro_pct),
  }))
  const labPorId = new Map<number, LabMargens>(laboratorios.map(l => [l.id as number, l as LabMargens]))

  const exames = ((examesRes.data ?? []) as unknown as ExameLinha[])
    // exame de lab inativo não entra em pedido novo (labPorId só tem os ativos)
    .filter(e => incluirInativos || labPorId.has(e.laboratorio_id))
    .filter(e => !q || casaBusca(e, q))
    .map(e => enriquecerExame(e, labPorId.get(e.laboratorio_id)))


  return NextResponse.json({ laboratorios, exames })
}

export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (auth.erro) return auth.erro

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  const v = validarCamposExame(body, true)
  if ('erro' in v) return NextResponse.json({ error: v.erro }, { status: 400 })
  const novo = { sob_consulta: false, ativo: true, ...v.valores }
  if (exameSemPreco({ custo: novo.custo, sob_consulta: novo.sob_consulta })) {
    return NextResponse.json({ error: 'Informe o custo do laboratório (ou marque como sob consulta).' }, { status: 400 })
  }

  const { data: lab, error: labErr } = await supabase
    .from('lab_laboratorios').select('id').eq('id', novo.laboratorio_id).maybeSingle()
  if (labErr) {
    console.error('[labs/exames POST lab]', labErr)
    return NextResponse.json({ error: 'Erro ao validar o laboratório.' }, { status: 500 })
  }
  if (!lab) return NextResponse.json({ error: 'Laboratório não encontrado.' }, { status: 404 })

  // Sem índice único no catálogo (o DEV tem nomes repetidos antigos): checa aqui.
  let dupQuery = supabase.from('lab_exames').select('id')
    .eq('laboratorio_id', novo.laboratorio_id).eq('nome', novo.nome)
  dupQuery = novo.categoria ? dupQuery.eq('categoria', novo.categoria) : dupQuery.is('categoria', null)
  const { data: dup, error: dupErr } = await dupQuery.limit(1).maybeSingle()
  if (dupErr) {
    console.error('[labs/exames POST dup]', dupErr)
    return NextResponse.json({ error: 'Erro ao validar o exame.' }, { status: 500 })
  }
  if (dup) {
    return NextResponse.json({ error: 'Já existe um exame com esse nome nessa categoria do laboratório.' }, { status: 409 })
  }

  const { data, error } = await supabase
    .from('lab_exames')
    .insert(novo)
    .select(CAMPOS_EXAME)
    .single()
  if (error) {
    console.error('[labs/exames POST]', error)
    return NextResponse.json({ error: 'Erro ao criar o exame.' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, exame: data }, { status: 201 })
}
