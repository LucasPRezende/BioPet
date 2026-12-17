import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { arquivoDo, ehDuplicidade, exigirAdmin, idDoParametro, texto } from '../../../_auth'
import { validarReciboAssinado, type Lancamento } from '@/lib/financeiro-clinicas/regras'
import {
  apagarComprovante, mimeDoArquivo, salvarComprovante, sha256, validarArquivoComprovante,
} from '@/lib/financeiro-clinicas/arquivos'
import { procurarLancamentoDuplicado, sincronizarBaixas } from '@/lib/financeiro-clinicas/dados'

const MSG_DUPLICADO = 'Esse arquivo já foi anexado em outro lançamento.'

// POST (multipart: arquivo, assinado_por) — anexa a foto/PDF do recibo de
// dinheiro assinado pela clínica. O lançamento sai de "aguardando" e passa a
// contar no saldo.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const id = idDoParametro(params.id)
  if (!id) return NextResponse.json({ error: 'Lançamento inválido.' }, { status: 400 })

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  const arquivo = arquivoDo(form, 'arquivo')
  const assinadoPor = texto(form.get('assinado_por'), 200)

  const { data: lanc } = await supabase
    .from('clinica_lancamentos')
    .select('id, clinica_id, conta, forma, status, cancelado_em')
    .eq('id', id)
    .maybeSingle()
  if (!lanc) return NextResponse.json({ error: 'Lançamento não encontrado.' }, { status: 404 })
  const l = lanc as Pick<Lancamento, 'id' | 'clinica_id' | 'conta' | 'forma' | 'status' | 'cancelado_em'>

  const erro = validarReciboAssinado(l, assinadoPor, !!arquivo)
  if (erro) return NextResponse.json({ error: erro }, { status: 400 })
  const erroArq = validarArquivoComprovante(arquivo!)
  if (erroArq) return NextResponse.json({ error: erroArq }, { status: 400 })

  const buf = Buffer.from(await arquivo!.arrayBuffer())
  const sha = sha256(buf)
  const dup = await procurarLancamentoDuplicado(sha, null)
  if (dup && dup !== id) return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: dup }, { status: 409 })

  const mime = mimeDoArquivo(arquivo!)
  let nome: string
  try {
    nome = await salvarComprovante(buf, mime)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao salvar o arquivo.' }, { status: 500 })
  }

  // Só confirma o que ainda está aguardando e não foi cancelado
  const { data, error } = await supabase
    .from('clinica_lancamentos')
    .update({
      status: 'confirmado',
      comprovante_arquivo: nome,
      comprovante_mime: mime,
      comprovante_sha256: sha,
      assinado_por: assinadoPor,
      confirmado_em: new Date().toISOString(),
      confirmado_por: auth.session.userId,
    })
    .eq('id', id)
    .eq('status', 'aguardando_assinatura')
    .is('cancelado_em', null)
    .select('id')

  if (error || !data?.length) {
    await apagarComprovante(nome)
    if (ehDuplicidade(error)) {
      return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: await procurarLancamentoDuplicado(sha, null) }, { status: 409 })
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ error: 'Esse lançamento não está mais aguardando recibo assinado.' }, { status: 409 })
  }

  let aviso: string | undefined
  if (l.conta === 'repasse' || l.conta === 'comissao') {
    try {
      await sincronizarBaixas(l.clinica_id, l.conta)
    } catch (e) {
      console.error('[financeiro-clinicas] falha ao dar baixa nos exames:', e)
      aviso = 'Recibo anexado, mas a baixa automática dos exames falhou; ela é refeita no próximo lançamento desta conta.'
    }
  }
  return NextResponse.json({ ok: true, id, status: 'confirmado', ...(aviso ? { aviso } : {}) })
}
