// Edita um exame do catálogo dos Labs Parceiros. Só admin.
//
// preco_cliente / preco_parceiro: número = preço ajustado à mão; null = volta a
// usar custo + margem do lab. Mudar custo/preço vale para os PRÓXIMOS pedidos
// (o pedido grava snapshot quando nasce).

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { validarCamposExame, exameSemPreco } from '@/lib/labs-catalogo'
import { colunaFaltando } from '@/lib/lab-tubos-db'

const CAMPOS_EXAME =
  'id, laboratorio_id, codigo, nome, categoria, material, prazo_dias_uteis, custo, preco_cliente, preco_parceiro, sob_consulta, ativo, atualizado_em'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 })

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
  }

  // Trocar o exame de laboratório não é edição: é outro exame (custo e regra de pagamento mudam).
  const { laboratorio_id: _ignorado, ...semLab } = body
  void _ignorado
  const v = validarCamposExame(semLab, false)
  if ('erro' in v) return NextResponse.json({ error: v.erro }, { status: 400 })

  const { data: atual, error: atualErr } = await supabase
    .from('lab_exames').select('id, custo, sob_consulta').eq('id', id).maybeSingle()
  if (atualErr) {
    console.error('[labs/exames PATCH ler]', atualErr)
    return NextResponse.json({ error: 'Erro ao carregar o exame.' }, { status: 500 })
  }
  if (!atual) return NextResponse.json({ error: 'Exame não encontrado.' }, { status: 404 })

  const final = {
    custo:        'custo' in v.valores ? v.valores.custo : (atual.custo as number | null),
    sob_consulta: 'sob_consulta' in v.valores ? v.valores.sob_consulta : (atual.sob_consulta as boolean),
  }
  if (exameSemPreco(final)) {
    return NextResponse.json({ error: 'Exame sem custo precisa ficar como sob consulta.' }, { status: 400 })
  }

  const gravar = (campos: string) => supabase
    .from('lab_exames')
    .update({ ...v.valores, atualizado_em: new Date().toISOString() })
    .eq('id', id)
    .select(campos)
  let { data, error } = await gravar(`${CAMPOS_EXAME}, tubos`)
  if (colunaFaltando(error)) {
    if ('tubos' in v.valores) {
      return NextResponse.json({ error: 'Para corrigir o tubo, rode antes a migration v60 no banco.' }, { status: 409 })
    }
    ;({ data, error } = await gravar(CAMPOS_EXAME))
  }
  if (error) {
    console.error('[labs/exames PATCH]', error)
    return NextResponse.json({ error: 'Erro ao salvar o exame.' }, { status: 500 })
  }
  if (!data || data.length === 0) return NextResponse.json({ error: 'Exame não encontrado.' }, { status: 404 })

  return NextResponse.json({ ok: true, exame: data[0] })
}
