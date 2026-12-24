import 'server-only'
import { PDFDocument, degrees } from 'pdf-lib'
import type { PagamentoNumerado } from './financeiro-clinicas/pagamentos-numerados'

// Comprovantes anexados ao PDF de fechamento. Cada comprovante vira uma ou mais
// FOLHAS (uma por página do PDF final), sempre as últimas do documento. Foto
// entra no próprio HTML; comprovante em PDF deixa a folha em branco no HTML e é
// desenhado nela depois (desenharComprovantesPdf), sem perder os links internos.

export interface ComprovanteAnexo {
  pagamento: PagamentoNumerado
  /** null = arquivo não encontrado no disco. */
  conteudo:  Buffer | null
  mime:      string
  /** Descrição, quando é um anexo extra e não o comprovante. */
  extra?:    string
}

export interface FolhaComprovante {
  pagamento: PagamentoNumerado
  pagina:    number
  paginas:   number
  extra?:    string
  /** data: URI da foto. */
  imagem?:   string
  /** Página do comprovante em PDF a desenhar nesta folha. */
  pdf?:      { conteudo: Buffer; indice: number }
  /** Por que o comprovante não pôde ser incluído. */
  aviso?:    string
}

/** Comprovante de PIX tem 1 ou 2 páginas; o limite evita anexar um extrato inteiro. */
export const MAX_PAGINAS_COMPROVANTE = 10

const IMAGENS = ['image/jpeg', 'image/png', 'image/webp']

export const AVISO_COMPROVANTE = {
  ausente:   'O arquivo deste comprovante não foi encontrado.',
  heic:      'Este comprovante está em formato HEIC (foto de iPhone), que não pode ser incluído aqui. Abra pelo sistema.',
  ilegivel:  'Não foi possível incluir este arquivo aqui. Abra o comprovante pelo sistema.',
  truncado:  `Comprovante longo: aqui estão só as ${MAX_PAGINAS_COMPROVANTE} primeiras páginas.`,
} as const

export async function prepararFolhas(anexos: ComprovanteAnexo[]): Promise<FolhaComprovante[]> {
  const folhas: FolhaComprovante[] = []
  for (const { pagamento, conteudo, mime, extra } of anexos) {
    const base = { pagamento, ...(extra ? { extra } : {}) }
    const uma = (f: Partial<FolhaComprovante>) => folhas.push({ ...base, pagina: 1, paginas: 1, ...f })
    if (!conteudo) { uma({ aviso: AVISO_COMPROVANTE.ausente }); continue }
    if (IMAGENS.includes(mime)) { uma({ imagem: `data:${mime};base64,${conteudo.toString('base64')}` }); continue }
    if (mime !== 'application/pdf') {
      uma({ aviso: /hei[cf]/.test(mime) ? AVISO_COMPROVANTE.heic : AVISO_COMPROVANTE.ilegivel })
      continue
    }
    try {
      const doc = await PDFDocument.load(conteudo) // protegido por senha ou corrompido: lança
      const total = doc.getPageCount()
      const n = Math.min(total, MAX_PAGINAS_COMPROVANTE)
      // pdf-lib não desenha página sem conteúdo
      if (!n || doc.getPages().slice(0, n).some(p => !p.node.Contents())) throw new Error('página vazia')
      for (let i = 0; i < n; i++) {
        folhas.push({
          ...base, pagina: i + 1, paginas: n, pdf: { conteudo, indice: i },
          ...(i === 0 && total > n ? { aviso: AVISO_COMPROVANTE.truncado } : {}),
        })
      }
    } catch {
      uma({ aviso: AVISO_COMPROVANTE.ilegivel })
    }
  }
  return folhas
}

const MM = 72 / 25.4
/** Área livre da folha, abaixo do cabeçalho do comprovante (mm, A4). */
const AREA = { x: 12, base: 18, largura: 186, topo: 297 - 12 - 32 }

/**
 * Desenha os comprovantes em PDF nas folhas deles. As folhas são as últimas
 * páginas de `pdf`, na mesma ordem de `folhas`.
 */
export async function desenharComprovantesPdf(pdf: Buffer, folhas: FolhaComprovante[]): Promise<Buffer> {
  if (!folhas.some(f => f.pdf)) return pdf
  const doc = await PDFDocument.load(pdf)
  const primeira = doc.getPageCount() - folhas.length
  for (const [i, folha] of folhas.entries()) {
    if (!folha.pdf) continue
    const fonte = await PDFDocument.load(folha.pdf.conteudo)
    const paginaFonte = fonte.getPage(folha.pdf.indice)
    // Página escaneada pode vir "deitada" com /Rotate; o pdf-lib ignora, então gira aqui.
    const giro = ((paginaFonte.getRotation().angle % 360) + 360) % 360
    const origem = await doc.embedPage(paginaFonte)
    const w = AREA.largura * MM
    const h = (AREA.topo - AREA.base) * MM
    const deitada = giro === 90 || giro === 270
    const escala = Math.min(
      w / (deitada ? origem.height : origem.width),
      h / (deitada ? origem.width : origem.height),
    )
    const width = origem.width * escala
    const height = origem.height * escala
    const [largura, altura] = deitada ? [height, width] : [width, height]
    const x = AREA.x * MM + (w - largura) / 2
    const y = AREA.topo * MM - altura
    doc.getPage(primeira + i).drawPage(origem, {
      // drawPage gira em torno do canto: desloca para o desenho cair dentro da área
      x: x + (giro === 180 || giro === 270 ? largura : 0),
      y: y + (giro === 90 || giro === 180 ? altura : 0),
      width, height, rotate: degrees(-giro),
    })
  }
  return Buffer.from(await doc.save())
}
