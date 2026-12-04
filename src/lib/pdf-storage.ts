import 'server-only'
import { promises as fs } from 'fs'
import path from 'path'

export function resolveStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.LAUDOS_STORAGE_DIR?.trim() || env.STORAGE_PATH?.trim()
  return custom ? path.resolve(custom) : path.join(process.cwd(), 'storage', 'laudos')
}

export function safePdfPath(filename: string, env: NodeJS.ProcessEnv = process.env): string {
  const clean = (filename ?? '').trim()
  const base = path.basename(clean)
  if (
    !clean ||
    base !== clean ||
    clean === '.' ||
    clean === '..' ||
    clean.includes('/') ||
    clean.includes('\\')
  ) {
    throw new Error('Nome de arquivo PDF inválido.')
  }
  return path.join(resolveStorageDir(env), base)
}

async function ensureStorageDir(): Promise<string> {
  const dir = resolveStorageDir()
  await fs.mkdir(dir, { recursive: true })
  return dir
}

async function writeAtomic(targetPath: string, buffer: Buffer): Promise<void> {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await fs.writeFile(tmpPath, buffer)
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {})
    throw err
  }
}

export async function savePdf(filename: string, buffer: Buffer) {
  await ensureStorageDir()
  const targetPath = safePdfPath(filename)
  await writeAtomic(targetPath, buffer)
}

export async function replacePdf(filename: string, buffer: Buffer) {
  const dir = await ensureStorageDir()
  const targetPath = safePdfPath(filename)

  const existe = await fs.stat(targetPath).then(() => true).catch(() => false)
  if (existe) {
    const archiveDir = path.join(dir, 'archive')
    await fs.mkdir(archiveDir, { recursive: true })
    const ext = path.extname(path.basename(targetPath)) || '.pdf'
    const stem = path.basename(targetPath, ext)
    const isoSafe = new Date().toISOString().replace(/[:.]/g, '-')
    const archivePath = path.join(archiveDir, `${stem}_${isoSafe}${ext}`)
    await fs.copyFile(targetPath, archivePath)
  }

  await writeAtomic(targetPath, buffer)
}

export async function deletePdf(filename: string) {
  try {
    await fs.unlink(safePdfPath(filename))
  } catch (err) {
    if (err instanceof Error && err.message === 'Nome de arquivo PDF inválido.') {
      throw err
    }
    // ignora se não existir
  }
}

export async function readPdf(filename: string): Promise<Buffer | null> {
  const targetPath = safePdfPath(filename)
  try {
    return await fs.readFile(targetPath)
  } catch {
    return null
  }
}

export function getPdfPublicUrl(token: string): string {
  const base = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_URL ||
    'https://biopetvet.com'
  ).replace(/\/+$/, '')
  return `${base}/api/pdf/${token}`
}
