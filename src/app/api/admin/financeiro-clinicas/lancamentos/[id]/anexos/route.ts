import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { arquivoDo, exigirAdmin, idDoParametro, texto } from '../../../_auth'
import { anexosAtivos, validarNovoAnexo, type AnexoExtra } from '@/lib/financeiro-clinicas/anexos'
import {
  apagarComprovante, lerComprovante, mimeDoArquivo, salvarComprovante, validarArquivoComprovante,
} from '@/lib/financeiro-clinicas/arquivos'

// Anexos extras de um pagamento (16.18). Num PIX dividido, a lista vale para o
// PIX inteiro: é gravada em todas as linhas do grupo.

type Props = { params: Promise<{ id: string }> }
interface Linha { id: number; cancelado_em: string | null; grupo_id: string | null; anexos: AnexoExtra[] | null }

async function carregar(request: NextRequest, props: Props) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return { resposta: auth.resposta }
  const id = idDoParametro((await props.params).id)
  if (!id) return { resposta: NextResponse.json({ error: 'Lançamento inválido.' }, { status: 400 }) }
  const { data } = await supabase.from('clinica_lancamentos')
    .select('id, cancelado_em, grupo_id, anexos').eq('id', id).maybeSingle()
  if (!data) return { resposta: NextResponse.json({ error: 'Lançamento não encontrado.' }, { status: 404 }) }
  return { l: data as Linha, userId: auth.session.userId }
}

async function gravar(l: Linha, anexos: AnexoExtra[]): Promise<string | null> {
  const q = supabase.from('clinica_lancamentos').update({ anexos })
  const { data, error } = await (l.grupo_id ? q.eq('grupo_id', l.grupo_id) : q.eq('id', l.id))
    .is('cancelado_em', null).select('id')
  if (error) return error.message
  return data?.length ? null : 'Esse pagamento foi cancelado.'
}

// GET ?arquivo=<nome> — abre o anexo, inline.
export async function GET(request: NextRequest, props: Props) {
  const r = await carregar(request, props)
  if (r.resposta) return r.resposta
  const nome = request.nextUrl.searchParams.get('arquivo')
  // Só o que está na lista deste lançamento, nunca um nome solto
  const anexo = anexosAtivos(r.l.anexos).find(a => a.arquivo === nome)
  const buf = anexo ? await lerComprovante(anexo.arquivo) : null
  if (!anexo || !buf) return NextResponse.json({ error: 'Anexo não encontrado.' }, { status: 404 })
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': anexo.mime,
      'Content-Disposition': `inline; filename="anexo-${r.l.id}.${anexo.arquivo.split('.').pop()}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// POST (multipart: arquivo, descricao, para_clinica?='1')
export async function POST(request: NextRequest, props: Props) {
  const r = await carregar(request, props)
  if (r.resposta) return r.resposta
  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })

  const descricao = texto(form.get('descricao'), 200)
  const erro = validarNovoAnexo(r.l, descricao)
  if (erro || !descricao) return NextResponse.json({ error: erro }, { status: r.l.cancelado_em ? 409 : 400 })
  const arquivo = arquivoDo(form, 'arquivo')
  if (!arquivo) return NextResponse.json({ error: 'Escolha a foto ou o PDF.' }, { status: 400 })
  const erroArq = validarArquivoComprovante(arquivo)
  if (erroArq) return NextResponse.json({ error: erroArq }, { status: 400 })

  const mime = mimeDoArquivo(arquivo)
  let nome: string
  try {
    nome = await salvarComprovante(Buffer.from(await arquivo.arrayBuffer()), mime)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao salvar o arquivo.' }, { status: 500 })
  }
  const falha = await gravar(r.l, [...(r.l.anexos ?? []), {
    arquivo: nome, mime, descricao, para_clinica: form.get('para_clinica') === '1',
    criado_em: new Date().toISOString(), criado_por: r.userId,
  }])
  if (falha) {
    await apagarComprovante(nome)
    return NextResponse.json({ error: falha }, { status: 500 })
  }
  return NextResponse.json({ ok: true, arquivo: nome }, { status: 201 })
}

// DELETE ?arquivo=<nome> — tira da lista (o arquivo e o registro ficam guardados).
export async function DELETE(request: NextRequest, props: Props) {
  const r = await carregar(request, props)
  if (r.resposta) return r.resposta
  const nome = request.nextUrl.searchParams.get('arquivo')
  if (!anexosAtivos(r.l.anexos).some(a => a.arquivo === nome)) {
    return NextResponse.json({ error: 'Anexo não encontrado.' }, { status: 404 })
  }
  const falha = await gravar(r.l, r.l.anexos!.map(a => a.arquivo === nome
    ? { ...a, removido_em: new Date().toISOString(), removido_por: r.userId } : a))
  if (falha) return NextResponse.json({ error: falha }, { status: 409 })
  return NextResponse.json({ ok: true })
}
