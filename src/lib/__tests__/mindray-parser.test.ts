import { describe, it, expect } from 'vitest'
import AdmZip from 'adm-zip'
import { parseMindrayXPS } from '@/lib/mindray-parser'

// O XPS da Mindray BS-200 é um zip; a página vem num .fpage com <Glyphs>.
// Este teste garante que a leitura do zip continua funcionando com o adm-zip 0.6.
function glyph(x: number, y: number, text: string) {
  return `<Glyphs OriginX="${x}" OriginY="${y}" UnicodeString="${text}" />`
}

function xpsFalso(fpage: string | null): Buffer {
  const zip = new AdmZip()
  zip.addFile('[Content_Types].xml', Buffer.from('<Types/>'))
  if (fpage !== null) zip.addFile('Documents/1/Pages/1.fpage', Buffer.from(fpage, 'utf-8'))
  return zip.toBuffer()
}

describe('parseMindrayXPS — leitura do XPS (zip) da bioquímica', () => {
  it('extrai paciente, data e resultados da página do XPS', () => {
    const fpage = `<FixedPage>
      ${glyph(20, 60, 'ID amost:')}${glyph(120, 60, '0042')}
      ${glyph(20, 120, 'GUERREIROMasc10Ano')}
      ${glyph(20, 220, 'TGP')}${glyph(300, 220, '1071H')}
      ${glyph(20, 240, 'UREIA')}${glyph(300, 240, '39Normal')}
      ${glyph(20, 480, 'Data teste:')}${glyph(120, 480, '16/12/2026')}
    </FixedPage>`

    const r = parseMindrayXPS(xpsFalso(fpage))

    expect(r.paciente).toBe('GUERREIRO')
    expect(r.sexo).toBe('Macho')
    expect(r.idade).toBe('10 Ano')
    expect(r.sample_id).toBe('0042')
    expect(r.data_exame).toBe('16/12/2026')
    expect(r.resultados.map(x => [x.codigo, x.valor, x.status])).toEqual([
      ['TGP', '1071', 'H'],
      ['UREIA', '39', 'N'],
    ])
  })

  it('recusa arquivo sem página .fpage', () => {
    expect(() => parseMindrayXPS(xpsFalso(null))).toThrow('nenhuma página')
  })
})
