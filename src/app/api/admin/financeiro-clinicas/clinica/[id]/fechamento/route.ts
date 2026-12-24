import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { arquivoDo, ehDuplicidade, exigirAdmin, idDoParametro, texto } from '../../../_auth'
import { NOME_CONTA, SENTIDO_CONTA, mesValido, type Conta } from '@/lib/financeiro-clinicas/regras'
import {
  apagarComprovante, lerComprovante, mimeDoArquivo, mimeDoNome, salvarComprovante, sha256, validarArquivoComprovante,
} from '@/lib/financeiro-clinicas/arquivos'
import {
  carregarFinanceiroClinica, hojeBrasilia, periodoDoMes, type ContaExtrato,
} from '@/lib/financeiro-clinicas/dados'
import { numerarPagamentos, type PagamentoNumerado } from '@/lib/financeiro-clinicas/pagamentos-numerados'
import { extratoParaClinica, type LancamentoDescricao } from '@/lib/financeiro-clinicas/portal'
import {
  gerarFechamentoClinicaPDF, type FechamentoClinicaData, type FechamentoContaData,
} from '@/lib/generate-fechamento-clinica-pdf'

export const maxDuration = 60

const MSG_DUPLICADO = 'Já existe um fechamento assinado desse mês para a clínica.'
const SENTIDO_TEXTO = {
  clinica_para_biopet: 'Clínica deve à BioPet',
  biopet_para_clinica: 'BioPet deve à clínica',
} as const

// O PDF vai para a clínica assinar: descrições sem a observação interna
// (mesma regra do portal, 16.15) e sem os lançamentos cancelados, que só
// confundem quem vai assinar (16.17). Cada pagamento leva o número dele.
function contaDoFechamento(
  conta: Conta, c: ContaExtrato, lancamentos: LancamentoDescricao[], pagamentos: PagamentoNumerado[],
): FechamentoContaData {
  const doLancamento = new Map(pagamentos.flatMap(p => p.lancamentoIds.map(id => [id, p] as const)))
  const extrato = extratoParaClinica(c.extrato, lancamentos)
  return {
    conta,
    titulo: NOME_CONTA[conta],
    sentido: SENTIDO_TEXTO[SENTIDO_CONTA[conta]],
    saldoAnterior: extrato.saldoAnterior,
    linhas: extrato.linhas.flatMap(l => {
      if (l.tipo === 'cancelado') return []
      const pagamento = l.lancamento_id != null ? doLancamento.get(l.lancamento_id) : undefined
      // "Pagamento" + "PIX nº 3", sem repetir a palavra PIX
      const descricao = pagamento?.forma === 'pix' && !l.descricao.startsWith('Desconto') ? 'Pagamento' : l.descricao
      return [{ data: l.data, descricao, tipo: l.tipo, valor: l.valor, saldo: l.saldo, ...(pagamento ? { pagamento } : {}) }]
    }),
    saldoFinal: extrato.saldoFinal,
  }
}

// GET ?mes=YYYY-MM (padrão: mês corrente) — PDF do fechamento do mês para a
// clínica conferir e assinar (repasse, comissões e, se houver, aluguel).
// Com ?comprovantes=1, leva junto o quadro dos pagamentos e os comprovantes.
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const clinicaId = idDoParametro(params.id)
  if (!clinicaId) return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })

  const hoje = hojeBrasilia()
  const mes = request.nextUrl.searchParams.get('mes') || hoje.slice(0, 7)
  const comComprovantes = request.nextUrl.searchParams.get('comprovantes') === '1'
  if (!mesValido(mes) || mes > hoje.slice(0, 7)) return NextResponse.json({ error: 'Mês inválido.' }, { status: 400 })

  try {
    const fin = await carregarFinanceiroClinica(clinicaId, hoje, periodoDoMes(mes))
    if (!fin) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

    const pagamentos = numerarPagamentos(fin.lancamentos, periodoDoMes(mes))
    const contas: FechamentoContaData[] = [
      contaDoFechamento('repasse', fin.contas.repasse, fin.lancamentos, pagamentos),
      contaDoFechamento('comissao', fin.contas.comissao, fin.lancamentos, pagamentos),
    ]
    if (fin.contas.aluguel) contas.push(contaDoFechamento('aluguel', fin.contas.aluguel, fin.lancamentos, pagamentos))

    const dados: FechamentoClinicaData = {
      clinica_nome: fin.clinica.nome,
      competencia: mes,
      contas,
      emitido_em: new Date().toISOString(),
    }
    const comprovantes = comComprovantes
      ? await Promise.all(pagamentos.flatMap(pagamento => [
          { arquivo: pagamento.arquivo, extra: undefined },
          ...pagamento.anexos.map(a => ({ arquivo: a.arquivo, extra: a.descricao })),
        ].map(async ({ arquivo, extra }) => ({
          pagamento,
          conteudo: arquivo ? await lerComprovante(arquivo) : null,
          mime: mimeDoNome(arquivo ?? ''),
          extra,
        }))))
      : undefined
    const pdf = await gerarFechamentoClinicaPDF(dados, comprovantes)
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="fechamento-${mes}${comComprovantes ? '-com-comprovantes' : ''}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao gerar o fechamento.' }, { status: 500 })
  }
}

// POST (multipart: mes, arquivo, assinado_por, observacao?) — guarda o
// fechamento do mês assinado pela clínica.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const clinicaId = idDoParametro(params.id)
  if (!clinicaId) return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })

  const hoje = hojeBrasilia()
  const mes = String(form.get('mes') ?? '').trim()
  if (!mesValido(mes) || mes > hoje.slice(0, 7)) return NextResponse.json({ error: 'Mês inválido.' }, { status: 400 })

  const arquivo = arquivoDo(form, 'arquivo')
  if (!arquivo) return NextResponse.json({ error: 'Anexe a foto ou o PDF do fechamento assinado.' }, { status: 400 })
  const erroArq = validarArquivoComprovante(arquivo)
  if (erroArq) return NextResponse.json({ error: erroArq }, { status: 400 })

  const assinadoPor = texto(form.get('assinado_por'), 200)
  if (!assinadoPor) return NextResponse.json({ error: 'Informe quem assinou pela clínica.' }, { status: 400 })

  const { data: clinica } = await supabase.from('clinicas').select('id').eq('id', clinicaId).maybeSingle()
  if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

  const competencia = `${mes}-01`
  const { data: existente } = await supabase.from('clinica_fechamentos').select('id')
    .eq('clinica_id', clinicaId).eq('competencia', competencia).is('removido_em', null)
    .limit(1).maybeSingle()
  if (existente) return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: existente.id }, { status: 409 })

  const buf = Buffer.from(await arquivo.arrayBuffer())
  const mime = mimeDoArquivo(arquivo)
  let nome: string
  try {
    nome = await salvarComprovante(buf, mime)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao salvar o arquivo.' }, { status: 500 })
  }

  const { data, error } = await supabase
    .from('clinica_fechamentos')
    .insert({
      clinica_id: clinicaId,
      competencia,
      arquivo_assinado: nome,
      arquivo_mime: mime,
      arquivo_sha256: sha256(buf),
      assinado_por: assinadoPor,
      observacao: texto(form.get('observacao')),
      criado_por: auth.session.userId,
    })
    .select('id')
    .single()

  if (error || !data) {
    await apagarComprovante(nome)
    if (ehDuplicidade(error)) return NextResponse.json({ error: MSG_DUPLICADO }, { status: 409 })
    return NextResponse.json({ error: error?.message ?? 'Erro ao salvar.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
