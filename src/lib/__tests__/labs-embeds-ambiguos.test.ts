import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

// Desde a v59, pedido_lab e lab_fatura têm DOIS caminhos no banco:
//   pedido_lab.fatura_id → lab_fatura           (fatura atual do pedido)
//   pedido_lab ↔ lab_fatura_pedido ↔ lab_fatura (histórico)
// Um embed sem dica, como `lab_fatura(id)` numa consulta de pedido_lab (ou
// `pedido_lab(id)` numa de lab_fatura), faz o PostgREST recusar a consulta com
// "more than one relationship was found". O banco falso dos testes não enxerga
// isso, então a regra é conferida no código: todo embed entre as duas tabelas
// tem que dizer o caminho, ex.: `lab_fatura!fatura_id(...)`.

const RAIZ = path.resolve(__dirname, '..', '..')

function arquivos(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' ? [] : arquivos(p)
    return /\.(ts|tsx)$/.test(e.name) ? [p] : []
  })
}

// Acha `lab_fatura(` ou `pedido_lab(` (com ou sem alias `x:`) sem `!dica` antes do parêntese.
const EMBED_SEM_DICA = /(?<![\w!'"])(lab_fatura|pedido_lab)\s*\(/g

export function embedsAmbiguos(codigo: string): string[] {
  return [...codigo.matchAll(EMBED_SEM_DICA)].map(m => m[0])
}

describe('embeds entre pedido_lab e lab_fatura', () => {
  it('detecta embed sem dica e aceita embed com dica', () => {
    expect(embedsAmbiguos("select('id, lab_fatura(id, status)')")).toEqual(['lab_fatura('])
    expect(embedsAmbiguos("select('id, fatura:lab_fatura(id)')")).toEqual(['lab_fatura('])
    expect(embedsAmbiguos("select('id, pedido_lab(id)')")).toEqual(['pedido_lab('])
    expect(embedsAmbiguos("select('id, lab_fatura!fatura_id(id)')")).toEqual([])
    expect(embedsAmbiguos("from('pedido_lab').select('id')")).toEqual([])
    expect(embedsAmbiguos("select('id, pedido_lab_item(id)')")).toEqual([])
  })

  it('nenhuma consulta do sistema usa embed ambíguo', () => {
    const achados = arquivos(path.join(RAIZ, 'app'))
      .concat(arquivos(path.join(RAIZ, 'lib')))
      .flatMap(f => embedsAmbiguos(fs.readFileSync(f, 'utf8')).map(e => `${path.relative(RAIZ, f)}: ${e}`))
    expect(achados).toEqual([])
  })
})
