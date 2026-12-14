// Arquivos do financeiro das clínicas (comprovantes de PIX, recibos de
// dinheiro assinados e fechamentos mensais assinados).
//
// Ficam no disco da VPS, numa pasta fora do código: COMPROVANTES_STORAGE_DIR
// ou, sem ela, <cwd>/storage/comprovantes. O nome é sempre gerado aqui
// (uuid + extensão pelo tipo do arquivo), nunca vem do usuário; mesmo assim a
// leitura recusa qualquer nome com caminho (proteção contra path traversal,
// como em pdf-storage.ts).

import 'server-only'
import { promises as fs } from 'fs'
import path from 'path'
import { createHash, randomUUID } from 'crypto'

export const TAMANHO_MAXIMO_COMPROVANTE = 15 * 1024 * 1024 // 15 MB

/** Tipos aceitos → extensão gravada no disco. */
export const EXTENSAO_POR_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg':      'jpg',
  'image/jpg':       'jpg',
  'image/png':       'png',
  'image/webp':      'webp',
  'image/heic':      'heic',
  'image/heif':      'heif',
}

const MIME_POR_EXTENSAO: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
}

export function resolveComprovantesDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.COMPROVANTES_STORAGE_DIR?.trim()
  return custom ? path.resolve(custom) : path.join(process.cwd(), 'storage', 'comprovantes')
}

/**
 * Tipo do arquivo enviado. Alguns navegadores (Windows) mandam foto HEIC do
 * iPhone com tipo vazio, e o Node 24 entrega esse arquivo no multipart como
 * application/octet-stream: nesses dois casos deduz pela extensão do nome.
 */
export function mimeDoArquivo(file: { type?: string | null; name?: string | null }): string {
  const tipo = (file.type ?? '').toLowerCase().split(';')[0].trim()
  if (tipo && tipo !== 'application/octet-stream') return tipo === 'image/jpg' ? 'image/jpeg' : tipo
  const ext = (file.name ?? '').toLowerCase().split('.').pop() ?? ''
  return MIME_POR_EXTENSAO[ext] ?? ''
}

/** Mensagem de erro para a usuária, ou null se o arquivo serve. */
export function validarArquivoComprovante(file: { type: string; size: number; name?: string | null }): string | null {
  const mime = mimeDoArquivo(file)
  if (!EXTENSAO_POR_MIME[mime]) return 'Formato não aceito. Envie PDF ou foto (JPG, PNG, WEBP ou HEIC).'
  if (!(file.size > 0)) return 'O arquivo está vazio.'
  if (file.size > TAMANHO_MAXIMO_COMPROVANTE) return 'Arquivo grande demais (máximo 15 MB).'
  return null
}

export function sha256(buf: Buffer | Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex')
}

/** Caminho no disco de um nome de arquivo gravado por salvarComprovante. */
export function caminhoComprovante(nome: string, env: NodeJS.ProcessEnv = process.env): string {
  const limpo = (nome ?? '').trim()
  if (
    !limpo ||
    limpo !== path.basename(limpo) ||
    limpo === '.' || limpo === '..' ||
    limpo.includes('/') || limpo.includes('\\') ||
    !/^[A-Za-z0-9._-]+$/.test(limpo)
  ) {
    throw new Error('Nome de arquivo inválido.')
  }
  return path.join(resolveComprovantesDir(env), limpo)
}

/** Tipo para servir o arquivo, pela extensão do nome gravado. */
export function mimeDoNome(nome: string): string {
  const ext = (nome ?? '').toLowerCase().split('.').pop() ?? ''
  return MIME_POR_EXTENSAO[ext] ?? 'application/octet-stream'
}

/** Grava o arquivo (escrita atômica) e devolve o nome gerado. */
export async function salvarComprovante(buf: Buffer, mime: string): Promise<string> {
  const ext = EXTENSAO_POR_MIME[(mime ?? '').toLowerCase()]
  if (!ext) throw new Error('Formato de arquivo não aceito.')
  const dir = resolveComprovantesDir()
  await fs.mkdir(dir, { recursive: true })
  const nome = `${randomUUID()}.${ext}`
  const destino = caminhoComprovante(nome)
  const tmp = `${destino}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await fs.writeFile(tmp, buf)
    await fs.rename(tmp, destino)
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    throw err
  }
  return nome
}

/** Conteúdo do arquivo, ou null se não existe (ou o nome é inválido). */
export async function lerComprovante(nome: string): Promise<Buffer | null> {
  let alvo: string
  try { alvo = caminhoComprovante(nome) } catch { return null }
  try {
    return await fs.readFile(alvo)
  } catch {
    return null
  }
}

/** Apaga um arquivo gravado (usado quando o insert no banco falha depois). */
export async function apagarComprovante(nome: string): Promise<void> {
  try { await fs.unlink(caminhoComprovante(nome)) } catch { /* já não existe */ }
}
