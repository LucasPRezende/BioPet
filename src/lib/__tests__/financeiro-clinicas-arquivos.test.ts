import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import {
  caminhoComprovante, lerComprovante, mimeDoArquivo, resolveComprovantesDir, salvarComprovante,
  sha256, validarArquivoComprovante, apagarComprovante, TAMANHO_MAXIMO_COMPROVANTE,
} from '@/lib/financeiro-clinicas/arquivos'

// Comprovantes do financeiro das clínicas: tipos aceitos, tamanho, nome seguro.

let dir = ''
const anterior = process.env.COMPROVANTES_STORAGE_DIR

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'biopet-comprovantes-'))
  process.env.COMPROVANTES_STORAGE_DIR = dir
})

afterEach(async () => {
  if (anterior !== undefined) process.env.COMPROVANTES_STORAGE_DIR = anterior
  else delete process.env.COMPROVANTES_STORAGE_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

describe('validarArquivoComprovante', () => {
  it('aceita PDF e fotos (jpg, png, webp, heic/heif)', () => {
    for (const type of ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']) {
      expect(validarArquivoComprovante({ type, size: 1000 })).toBeNull()
    }
  })

  it('recusa outros formatos, arquivo vazio e acima de 15 MB', () => {
    expect(validarArquivoComprovante({ type: 'text/html', size: 10 })).toMatch(/Formato/)
    expect(validarArquivoComprovante({ type: 'application/zip', size: 10 })).toMatch(/Formato/)
    expect(validarArquivoComprovante({ type: 'image/png', size: 0 })).toMatch(/vazio/)
    expect(validarArquivoComprovante({ type: 'image/png', size: TAMANHO_MAXIMO_COMPROVANTE })).toBeNull()
    expect(validarArquivoComprovante({ type: 'image/png', size: TAMANHO_MAXIMO_COMPROVANTE + 1 })).toMatch(/15 MB/)
  })

  it('foto HEIC sem tipo (Windows) ou como octet-stream (Node 24): decide pela extensão do nome', () => {
    expect(mimeDoArquivo({ type: '', name: 'IMG_0001.HEIC' })).toBe('image/heic')
    expect(mimeDoArquivo({ type: 'application/octet-stream', name: 'IMG_0001.heic' })).toBe('image/heic')
    expect(validarArquivoComprovante({ type: 'application/octet-stream', size: 500, name: 'foto.heic' })).toBeNull()
    expect(validarArquivoComprovante({ type: 'application/octet-stream', size: 500, name: 'comprovante.pdf' })).toBeNull()
    // octet-stream sem extensão conhecida continua recusado
    expect(validarArquivoComprovante({ type: 'application/octet-stream', size: 500, name: 'arquivo.exe' })).toMatch(/Formato/)
    expect(validarArquivoComprovante({ type: 'application/octet-stream', size: 500 })).toMatch(/Formato/)
  })

  it('image/jpg vira image/jpeg', () => {
    expect(mimeDoArquivo({ type: 'image/jpg' })).toBe('image/jpeg')
  })
})

describe('salvar e ler comprovante', () => {
  it('usa COMPROVANTES_STORAGE_DIR ou <cwd>/storage/comprovantes', () => {
    expect(resolveComprovantesDir({ COMPROVANTES_STORAGE_DIR: '/srv/x' } as NodeJS.ProcessEnv)).toBe(path.resolve('/srv/x'))
    expect(resolveComprovantesDir({} as NodeJS.ProcessEnv)).toBe(path.join(process.cwd(), 'storage', 'comprovantes'))
  })

  it('grava com nome gerado (uuid + extensão pelo tipo) e lê de volta', async () => {
    const buf = Buffer.from('%PDF-1.4 teste')
    const nome = await salvarComprovante(buf, 'application/pdf')
    expect(nome).toMatch(/^[0-9a-f-]{36}\.pdf$/)
    expect(await lerComprovante(nome)).toEqual(buf)
    // Sem sobra de arquivo temporário
    expect(await fs.readdir(dir)).toEqual([nome])
    await apagarComprovante(nome)
    expect(await lerComprovante(nome)).toBeNull()
  })

  it('recusa tipo não aceito ao salvar', async () => {
    await expect(salvarComprovante(Buffer.from('x'), 'text/html')).rejects.toThrow()
  })

  it('nome com caminho é recusado (path traversal)', async () => {
    for (const nome of ['../segredo.pdf', '..\\x.pdf', 'a/b.pdf', '..', '', 'nome com espaço.pdf']) {
      expect(() => caminhoComprovante(nome)).toThrow()
      expect(await lerComprovante(nome)).toBeNull()
    }
  })

  it('sha256 identifica o mesmo arquivo', () => {
    expect(sha256(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256(Buffer.from('abc'))).not.toBe(sha256(Buffer.from('abd')))
  })
})
