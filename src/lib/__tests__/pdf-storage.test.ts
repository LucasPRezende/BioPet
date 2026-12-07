import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import {
  resolveStorageDir,
  safePdfPath,
  savePdf,
  replacePdf,
  readPdf,
  deletePdf,
} from '@/lib/pdf-storage'

let tmpDir = ''
const prevLaudosDir = process.env.LAUDOS_STORAGE_DIR
const prevStoragePath = process.env.STORAGE_PATH

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'biopet-pdf-storage-'))
  process.env.LAUDOS_STORAGE_DIR = tmpDir
  delete process.env.STORAGE_PATH
})

afterEach(async () => {
  if (prevLaudosDir !== undefined) process.env.LAUDOS_STORAGE_DIR = prevLaudosDir
  else delete process.env.LAUDOS_STORAGE_DIR

  if (prevStoragePath !== undefined) process.env.STORAGE_PATH = prevStoragePath
  else delete process.env.STORAGE_PATH

  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

describe('pdf-storage — armazenamento externo, escrita atômica e arquivamento', () => {
  it('resolve LAUDOS_STORAGE_DIR ou STORAGE_PATH quando definidos', () => {
    expect(resolveStorageDir({ LAUDOS_STORAGE_DIR: '/var/lib/biopet/laudos' } as NodeJS.ProcessEnv))
      .toBe(path.resolve('/var/lib/biopet/laudos'))
    expect(resolveStorageDir({ STORAGE_PATH: '/srv/laudos' } as NodeJS.ProcessEnv))
      .toBe(path.resolve('/srv/laudos'))
  })

  it('salva, lê e remove PDFs sem deixar arquivos .tmp residuais', async () => {
    const buf = Buffer.from('%PDF-1.4 conteudo v1')
    await savePdf('laudo-1.pdf', buf)

    const lido = await readPdf('laudo-1.pdf')
    expect(lido?.toString()).toBe('%PDF-1.4 conteudo v1')

    const arquivos = await fs.readdir(tmpDir)
    expect(arquivos).toEqual(['laudo-1.pdf'])

    await deletePdf('laudo-1.pdf')
    expect(await readPdf('laudo-1.pdf')).toBeNull()
  })

  it('arquiva a versão anterior em archive/ ao executar replacePdf', async () => {
    await savePdf('laudo-2.pdf', Buffer.from('%PDF-1.4 versao-antiga'))
    await replacePdf('laudo-2.pdf', Buffer.from('%PDF-1.4 versao-nova'))

    const atual = await readPdf('laudo-2.pdf')
    expect(atual?.toString()).toBe('%PDF-1.4 versao-nova')

    const archived = await fs.readdir(path.join(tmpDir, 'archive'))
    expect(archived.length).toBe(1)
    expect(archived[0]).toMatch(/^laudo-2_.*\.pdf$/)

    const oldCopy = await fs.readFile(path.join(tmpDir, 'archive', archived[0]))
    expect(oldCopy.toString()).toBe('%PDF-1.4 versao-antiga')
  })

  it('rejeita tentativas de path traversal', async () => {
    expect(() => safePdfPath('../segredo.pdf')).toThrow(/inválido/i)
    expect(() => safePdfPath('sub/arquivo.pdf')).toThrow(/inválido/i)
    expect(() => safePdfPath('..')).toThrow(/inválido/i)
    expect(() => safePdfPath('')).toThrow(/inválido/i)
    await expect(savePdf('../segredo.pdf', Buffer.from('x'))).rejects.toThrow(/inválido/i)
  })
})
