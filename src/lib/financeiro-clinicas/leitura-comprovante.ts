import 'server-only'
import { GoogleGenerativeAI, SchemaType, type ResponseSchema } from '@google/generative-ai'
import { getGeminiKey } from '@/lib/agente/midia'
import { parseMoeda } from '@/lib/moeda'
import { dataValida } from './regras'

// Leitura automática do comprovante de pagamento (PIX, TED, depósito) ou do
// recibo de dinheiro assinado, pelo Gemini (visão). Só ajuda a preencher o
// formulário e a apontar divergências: quem decide é a usuária, que confere
// os dados antes de salvar. Nada aqui grava no banco.

const MODELO = process.env.COMPROVANTE_GEMINI_MODELO ?? 'gemini-2.5-flash'

export type TipoComprovante = 'pix' | 'ted' | 'deposito' | 'recibo' | 'outro'
const TIPOS: readonly TipoComprovante[] = ['pix', 'ted', 'deposito', 'recibo', 'outro']

export interface LeituraComprovante {
  tipo: TipoComprovante
  valor: number | null
  data: string | null              // YYYY-MM-DD
  pagador_nome: string | null
  pagador_documento: string | null // CPF/CNPJ como aparece (pode vir mascarado)
  recebedor_nome: string | null
  recebedor_documento: string | null
  id_transacao: string | null      // ID/E2E da transação PIX
  legivel: boolean
}

const texto = { type: SchemaType.STRING, nullable: true } as const

const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    tipo:                { type: SchemaType.STRING, format: 'enum', enum: [...TIPOS] },
    valor:               { type: SchemaType.NUMBER, nullable: true },
    data:                texto,
    pagador_nome:        texto,
    pagador_documento:   texto,
    recebedor_nome:      texto,
    recebedor_documento: texto,
    id_transacao:        texto,
    legivel:             { type: SchemaType.BOOLEAN },
  },
  required: ['tipo', 'valor', 'data', 'pagador_nome', 'recebedor_nome', 'id_transacao', 'legivel'],
}

const INSTRUCAO = `Este arquivo deveria ser um comprovante de pagamento brasileiro (PIX, TED/transferência ou depósito)
ou um recibo de pagamento em dinheiro assinado. Extraia os dados exatamente como estão no documento:
- tipo: "pix", "ted", "deposito", "recibo" (recibo de dinheiro) ou "outro".
- valor: o valor pago, em reais, como número com ponto decimal (ex.: 1500.00 para "R$ 1.500,00").
- data: a data do pagamento no formato AAAA-MM-DD (ex.: "2026-12-05").
- pagador_nome / pagador_documento: quem pagou (nome e CPF/CNPJ como aparecem, mesmo mascarados).
- recebedor_nome / recebedor_documento: quem recebeu (nome e CPF/CNPJ como aparecem, mesmo mascarados).
- id_transacao: o ID da transação / código E2E / autenticação, copiado sem alterar.
- legivel: true se for um comprovante ou recibo e der para ler; false se não for comprovante ou estiver ilegível.
NÃO invente nada: o que não estiver no documento ou não der para ler vai como null.`

/** Texto limpo ou null (vazio, "null", "n/a" viram null). */
function textoOuNull(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  if (!s || /^(null|undefined|n\/?a|-+)$/i.test(s)) return null
  return s
}

/** Valor positivo com 2 casas, ou null. Aceita número ou texto ("1.500,00"). */
function valorOuNull(v: unknown): number | null {
  let n: number
  if (typeof v === 'number') n = v
  else if (typeof v === 'string') n = parseMoeda(v)
  else return null
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100) / 100
}

/** YYYY-MM-DD válida, ou null. Aceita também DD/MM/AAAA. */
function dataOuNull(v: unknown): string | null {
  const s = textoOuNull(v)
  if (!s) return null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  const d = iso ? `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
    : br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`
    : ''
  return dataValida(d) ? d : null
}

/** Normaliza o JSON devolvido pelo modelo. Exportada para teste. */
export function normalizarLeitura(bruto: unknown): LeituraComprovante {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const tipo = String(o.tipo ?? '').trim().toLowerCase()
  return {
    tipo:                TIPOS.includes(tipo as TipoComprovante) ? tipo as TipoComprovante : 'outro',
    valor:               valorOuNull(o.valor),
    data:                dataOuNull(o.data),
    pagador_nome:        textoOuNull(o.pagador_nome),
    pagador_documento:   textoOuNull(o.pagador_documento),
    recebedor_nome:      textoOuNull(o.recebedor_nome),
    recebedor_documento: textoOuNull(o.recebedor_documento),
    id_transacao:        textoOuNull(o.id_transacao),
    legivel:             o.legivel === true,
  }
}

/** Lê o comprovante (PDF ou imagem). Lança erro se a IA falhar. */
export async function lerComprovanteIA(buf: Buffer, mime: string): Promise<LeituraComprovante> {
  const key = await getGeminiKey()
  if (!key) throw new Error('Gemini não configurado (GEMINI_API_KEY / ai_gemini_key).')

  const model = new GoogleGenerativeAI(key).getGenerativeModel({
    model: MODELO,
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0 },
  })

  const result = await model.generateContent([
    { inlineData: { mimeType: mime, data: buf.toString('base64') } },
    { text: INSTRUCAO },
  ])

  let bruto: unknown
  try {
    bruto = JSON.parse(result.response.text())
  } catch {
    throw new Error('A leitura do comprovante não devolveu um JSON válido.')
  }
  return normalizarLeitura(bruto)
}
