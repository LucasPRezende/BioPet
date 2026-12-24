import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseMoeda } from '@/lib/moeda'
import { arquivoDo, ehDuplicidade, exigirAdmin, texto } from '../../_auth'
import type { Conta } from '@/lib/financeiro-clinicas/regras'
import {
  linhasDoPixDividido, validarPixDividido, type DescontoPix, type PartePix,
} from '@/lib/financeiro-clinicas/pix-dividido'
import {
  apagarComprovante, mimeDoArquivo, salvarComprovante, sha256, validarArquivoComprovante,
} from '@/lib/financeiro-clinicas/arquivos'
import { hojeBrasilia, procurarLancamentoDuplicado, sincronizarBaixas } from '@/lib/financeiro-clinicas/dados'

const MSG_DUPLICADO = 'Esse comprovante já foi lançado.'

/** Lista de objetos num campo JSON do formulário (null se vier quebrado). */
function listaJson(v: FormDataEntryValue | null): Record<string, unknown>[] | null {
  if (typeof v !== 'string' || !v.trim()) return []
  try {
    const j = JSON.parse(v)
    return Array.isArray(j) && j.every(x => x && typeof x === 'object') ? j : null
  } catch {
    return null
  }
}

const moeda = (v: unknown) => (typeof v === 'string' ? parseMoeda(v) : NaN)

// POST (multipart) — registra um PIX que paga mais de uma conta e/ou tem
// descontos (regra 16.16). Grava o grupo inteiro num insert só (ou tudo, ou nada).
//   clinica_id, valor (total do PIX, texto), data, arquivo (File),
//   partes: JSON [{ conta, valor }], descontos?: JSON [{ conta, valor, motivo }],
//   observacao?, pix_id_transacao?, leitura_ia? (JSON)
export async function POST(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })

  const clinicaId = Number(form.get('clinica_id'))
  if (!Number.isInteger(clinicaId) || clinicaId <= 0) {
    return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })
  }

  const partesJson = listaJson(form.get('partes'))
  const descontosJson = listaJson(form.get('descontos'))
  if (!partesJson || !descontosJson) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 })
  const partes: PartePix[] = partesJson.map(p => ({ conta: p.conta as Conta, valor: moeda(p.valor) }))
  const descontos: DescontoPix[] = descontosJson.map(d => ({
    conta: d.conta as Conta, valor: moeda(d.valor), motivo: texto(d.motivo) ?? '',
  }))

  const valorPix = moeda(form.get('valor'))
  const data = String(form.get('data') ?? '').trim()
  const observacao = texto(form.get('observacao'))
  const pix = texto(form.get('pix_id_transacao'), 200)
  const arquivo = arquivoDo(form, 'arquivo')

  let leituraIa: unknown = null
  const leituraTxt = form.get('leitura_ia')
  if (typeof leituraTxt === 'string' && leituraTxt.trim()) {
    try { leituraIa = JSON.parse(leituraTxt) } catch { leituraIa = null }
  }

  const erro = validarPixDividido({ partes, descontos, valorPix, data, temArquivo: !!arquivo }, hojeBrasilia())
  if (erro || !arquivo) return NextResponse.json({ error: erro ?? 'Anexe o comprovante do PIX.' }, { status: 400 })
  const erroArq = validarArquivoComprovante(arquivo)
  if (erroArq) return NextResponse.json({ error: erroArq }, { status: 400 })

  const { data: clinica } = await supabase.from('clinicas').select('id').eq('id', clinicaId).maybeSingle()
  if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

  if (partes.some(p => p.conta === 'aluguel')) {
    const { data: contrato } = await supabase.from('clinica_aluguel').select('id')
      .eq('clinica_id', clinicaId).is('removido_em', null).limit(1).maybeSingle()
    if (!contrato) {
      return NextResponse.json({ error: 'Essa clínica não tem contrato de aluguel cadastrado.' }, { status: 400 })
    }
  }

  const buf = Buffer.from(await arquivo.arrayBuffer())
  const sha = sha256(buf)
  const duplicado = await procurarLancamentoDuplicado(sha, pix)
  if (duplicado) return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: duplicado }, { status: 409 })

  const mime = mimeDoArquivo(arquivo)
  let nomeArquivo: string
  try {
    nomeArquivo = await salvarComprovante(buf, mime)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao salvar o arquivo.' }, { status: 500 })
  }

  const grupoId = randomUUID()
  const agora = new Date().toISOString()
  const linhas = linhasDoPixDividido({ partes, descontos }).map((l, i) => ({
    clinica_id: clinicaId,
    conta: l.conta,
    tipo: l.tipo,
    valor: l.valor,
    data,
    forma: l.tipo === 'pagamento' ? 'pix' : null,
    status: 'confirmado',
    comprovante_arquivo: nomeArquivo,
    comprovante_mime: mime,
    // Só a primeira linha leva hash e ID: os índices únicos barram repetição
    comprovante_sha256: i === 0 ? sha : null,
    pix_id_transacao: i === 0 ? pix : null,
    leitura_ia: i === 0 ? leituraIa : null,
    observacao: l.tipo === 'desconto' ? l.motivo : observacao,
    criado_por: auth.session.userId,
    confirmado_em: agora,
    confirmado_por: auth.session.userId,
    grupo_id: grupoId,
    grupo_total: valorPix,
  }))

  const { data: inseridos, error } = await supabase.from('clinica_lancamentos').insert(linhas).select('id')
  if (error || !inseridos) {
    await apagarComprovante(nomeArquivo)
    if (ehDuplicidade(error)) {
      const dup = await procurarLancamentoDuplicado(sha, pix)
      return NextResponse.json({ error: MSG_DUPLICADO, duplicado_id: dup }, { status: 409 })
    }
    return NextResponse.json({ error: error?.message ?? 'Erro ao registrar.' }, { status: 500 })
  }

  let aviso: string | undefined
  for (const { conta } of partes) {
    if (conta === 'aluguel') continue
    try {
      await sincronizarBaixas(clinicaId, conta)
    } catch (e) {
      console.error('[financeiro-clinicas] falha ao dar baixa nos exames (PIX dividido):', e)
      aviso = 'PIX registrado, mas a baixa automática dos exames falhou; ela é refeita no próximo lançamento desta conta.'
    }
  }

  return NextResponse.json({
    ok: true, grupo_id: grupoId, ids: (inseridos as { id: number }[]).map(l => l.id), ...(aviso ? { aviso } : {}),
  }, { status: 201 })
}
