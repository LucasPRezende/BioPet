import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'
import { parseMoeda } from '@/lib/moeda'
import { CONTAS, dataValida, type Conta } from '@/lib/financeiro-clinicas/regras'
import { mimeDoArquivo, sha256, validarArquivoComprovante } from '@/lib/financeiro-clinicas/arquivos'
import { lerComprovanteIA, type LeituraComprovante } from '@/lib/financeiro-clinicas/leitura-comprovante'
import { avaliarLeitura } from '@/lib/financeiro-clinicas/avaliar-leitura'

// A leitura pelo Gemini pode levar alguns segundos (PDF/foto grande).
export const maxDuration = 120

// POST (multipart: arquivo, clinica_id, conta, valor?, data?) — lê o
// comprovante pela IA, confere com o digitado e procura duplicidade. Não salva
// nada: o lançamento é gravado depois, em POST /lancamentos.
export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session) return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 })
  if (session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Envie o comprovante.' }, { status: 400 })

  const arquivo = form.get('arquivo')
  if (!(arquivo instanceof File)) return NextResponse.json({ error: 'Envie o comprovante.' }, { status: 400 })
  const erroArquivo = validarArquivoComprovante(arquivo)
  if (erroArquivo) return NextResponse.json({ error: erroArquivo }, { status: 400 })

  const clinicaId = Number(form.get('clinica_id'))
  if (!Number.isInteger(clinicaId) || clinicaId <= 0) {
    return NextResponse.json({ error: 'Clínica inválida.' }, { status: 400 })
  }
  const conta = String(form.get('conta') ?? '') as Conta
  if (!CONTAS.includes(conta)) return NextResponse.json({ error: 'Conta inválida.' }, { status: 400 })

  // Valor e data digitados são opcionais: só servem para conferir a leitura.
  const valorTexto = String(form.get('valor') ?? '').trim()
  const valorNum = valorTexto ? parseMoeda(valorTexto) : NaN
  const valorDigitado = Number.isFinite(valorNum) ? valorNum : null
  const dataTexto = String(form.get('data') ?? '').trim()
  const dataDigitada = dataValida(dataTexto) ? dataTexto : null

  const { data: clinica } = await supabase
    .from('clinicas')
    .select('id, nome')
    .eq('id', clinicaId)
    .maybeSingle()
  if (!clinica) return NextResponse.json({ error: 'Clínica não encontrada.' }, { status: 404 })

  const buf = Buffer.from(await arquivo.arrayBuffer())
  const hash = sha256(buf)

  // Mesmo arquivo já lançado (e não cancelado)? duplicado_por diz de onde
  // veio a duplicidade: a tela só deixa editar o ID quando veio do ID lido.
  let duplicadoId: number | null = null
  let duplicadoPor: 'arquivo' | 'pix_id' | null = null
  {
    const { data, error } = await supabase
      .from('clinica_lancamentos')
      .select('id')
      .eq('comprovante_sha256', hash)
      .is('cancelado_em', null)
      .limit(1)
    if (error) console.error('[comprovantes/ler] duplicidade (sha256):', error.message)
    else if (data && data.length > 0) { duplicadoId = Number(data[0].id); duplicadoPor = 'arquivo' }
  }

  // Falha da IA não é erro: a usuária preenche à mão.
  let leitura: LeituraComprovante | null = null
  try {
    leitura = await lerComprovanteIA(buf, mimeDoArquivo(arquivo))
  } catch (err) {
    console.error('[comprovantes/ler] leitura IA:', err instanceof Error ? err.message : err)
  }

  // Mesma transação PIX já lançada (outro arquivo do mesmo pagamento)?
  if (duplicadoId == null && leitura?.id_transacao) {
    const { data, error } = await supabase
      .from('clinica_lancamentos')
      .select('id')
      .eq('pix_id_transacao', leitura.id_transacao)
      .is('cancelado_em', null)
      .limit(1)
    if (error) console.error('[comprovantes/ler] duplicidade (pix):', error.message)
    else if (data && data.length > 0) { duplicadoId = Number(data[0].id); duplicadoPor = 'pix_id' }
  }

  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const avisos = avaliarLeitura(leitura, {
    valorDigitado,
    dataDigitada,
    conta,
    clinicaNome: String(clinica.nome ?? ''),
    hoje,
  })

  return NextResponse.json({ leitura, avisos, duplicado_id: duplicadoId, duplicado_por: duplicadoPor, sha256: hash })
}
