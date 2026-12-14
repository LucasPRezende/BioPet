import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseMoeda } from '@/lib/moeda'
import { arquivoDo, ehDuplicidade, exigirAdmin, texto } from '../_auth'
import {
  FORMAS_PAGAMENTO, statusInicial, validarNovoLancamento,
  type Conta, type FormaPagamento, type TipoLancamento,
} from '@/lib/financeiro-clinicas/regras'
import {
  apagarComprovante, mimeDoArquivo, salvarComprovante, sha256, validarArquivoComprovante,
} from '@/lib/financeiro-clinicas/arquivos'
import { hojeBrasilia, procurarLancamentoDuplicado, sincronizarBaixas } from '@/lib/financeiro-clinicas/dados'

const MSG_DUPLICADO = 'Esse comprovante já foi lançado.'

// POST (multipart) — registra um lançamento numa conta da clínica.
//   clinica_id, conta, tipo, forma?, valor (texto), data, observacao?,
//   assinado_por?, pix_id_transacao?, leitura_ia? (JSON), arquivo? (File)
// PIX exige comprovante; dinheiro sem arquivo nasce aguardando o recibo
// assinado; pagamento anterior / saldo inicial exigem observação.
export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })

  const clinicaId = Number(form.get('clinica_id'))
  if (!Number.isInteger(clinicaId) || clinicaId <= 0) {
    return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })
  }

  const conta = String(form.get('conta') ?? '') as Conta
  const tipo = String(form.get('tipo') ?? '') as TipoLancamento
  const formaTxt = String(form.get('forma') ?? '').trim()
  // Saldo inicial não tem forma; pagamento anterior pode dizer como foi pago.
  const forma: FormaPagamento | null = tipo !== 'saldo_inicial' && FORMAS_PAGAMENTO.includes(formaTxt as FormaPagamento)
    ? formaTxt as FormaPagamento
    : null
  const valor = parseMoeda(String(form.get('valor') ?? ''))
  const data = String(form.get('data') ?? '').trim()
  const observacao = texto(form.get('observacao'))
  const assinadoPor = texto(form.get('assinado_por'), 200)
  const pixId = texto(form.get('pix_id_transacao'), 200)
  const arquivo = arquivoDo(form, 'arquivo')

  let leituraIa: unknown = null
  const leituraTxt = form.get('leitura_ia')
  if (typeof leituraTxt === 'string' && leituraTxt.trim()) {
    try { leituraIa = JSON.parse(leituraTxt) } catch { leituraIa = null }
  }

  const hoje = hojeBrasilia()
  const erro = validarNovoLancamento({
    conta, tipo, valor, data,
    forma: tipo === 'pagamento' ? formaTxt : forma,
    observacao, temArquivo: !!arquivo, assinado_por: assinadoPor,
  }, hoje)
  if (erro) return NextResponse.json({ error: erro }, { status: 400 })

  if (arquivo) {
    const erroArq = validarArquivoComprovante(arquivo)
    if (erroArq) return NextResponse.json({ error: erroArq }, { status: 400 })
  }

  const { data: clinica } = await supabase.from('clinicas').select('id').eq('id', clinicaId).maybeSingle()
  if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

  if (conta === 'aluguel') {
    const { data: contrato } = await supabase.from('clinica_aluguel').select('id')
      .eq('clinica_id', clinicaId).is('removido_em', null).limit(1).maybeSingle()
    if (!contrato) {
      return NextResponse.json({ error: 'Essa clínica não tem contrato de aluguel cadastrado.' }, { status: 400 })
    }
  }

  const buf = arquivo ? Buffer.from(await arquivo.arrayBuffer()) : null
  const sha = buf ? sha256(buf) : null
  const pix = forma === 'pix' ? pixId : null

  const duplicado = await procurarLancamentoDuplicado(sha, pix)
  if (duplicado) return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: duplicado }, { status: 409 })

  const mime = arquivo ? mimeDoArquivo(arquivo) : null
  let nomeArquivo: string | null = null
  if (buf && mime) {
    try {
      nomeArquivo = await salvarComprovante(buf, mime)
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao salvar o arquivo.' }, { status: 500 })
    }
  }

  const status = statusInicial(tipo, forma, !!arquivo)
  const agora = new Date().toISOString()
  const { data: inserido, error } = await supabase
    .from('clinica_lancamentos')
    .insert({
      clinica_id: clinicaId,
      conta,
      tipo,
      valor,
      data,
      forma,
      status,
      comprovante_arquivo: nomeArquivo,
      comprovante_mime: nomeArquivo ? mime : null,
      comprovante_sha256: sha,
      pix_id_transacao: pix,
      // Quem assinou só faz sentido no recibo de dinheiro já assinado
      assinado_por: forma === 'dinheiro' && arquivo ? assinadoPor : null,
      leitura_ia: leituraIa,
      observacao,
      criado_por: auth.session.userId,
      confirmado_em: status === 'confirmado' ? agora : null,
      confirmado_por: status === 'confirmado' ? auth.session.userId : null,
    })
    .select('id')
    .single()

  if (error || !inserido) {
    if (nomeArquivo) await apagarComprovante(nomeArquivo)
    if (ehDuplicidade(error)) {
      const dup = await procurarLancamentoDuplicado(sha, pix)
      return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: dup }, { status: 409 })
    }
    return NextResponse.json({ error: error?.message ?? 'Erro ao registrar.' }, { status: 500 })
  }

  // Pagamento (ou saldo inicial, que entra na fila) confirmado em repasse /
  // comissão muda quais exames estão quitados.
  let aviso: string | undefined
  if (status === 'confirmado' && (conta === 'repasse' || conta === 'comissao')) {
    try {
      await sincronizarBaixas(clinicaId, conta)
    } catch (e) {
      console.error('[financeiro-clinicas] falha ao dar baixa nos exames:', e)
      aviso = 'Pagamento registrado, mas a baixa automática dos exames falhou; ela é refeita no próximo lançamento desta conta.'
    }
  }

  return NextResponse.json({ ok: true, id: inserido.id, status, ...(aviso ? { aviso } : {}) }, { status: 201 })
}
