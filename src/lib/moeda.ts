/**
 * Converte texto monetário digitado em reais para `number` com até 2 casas decimais.
 *
 * Aceita os formatos comuns digitados ou colados pela equipe:
 *  - `"150,50"` / `"R$ 150,50"` → `150.5`
 *  - `"1.234,56"`               → `1234.56`
 *  - `"150.50"` / `"150.5"`     → `150.5` (corrige o bug em que remover `.` multiplicava por 100×)
 *  - `"1,234.56"`               → `1234.56`
 *  - `"1.500"` / `"12.000"`     → `1500` / `12000` (separador de milhar BR sem centavos)
 *
 * Devolve `NaN` para string vazia, letras ou mais de 2 casas decimais.
 */
export function parseMoeda(raw: string): number {
  const limpo = String(raw ?? '').replace(/R\$/gi, '').trim()
  if (!limpo) return NaN

  const sinal = limpo.startsWith('-') ? -1 : 1
  const corpo = limpo.replace(/^[+-]\s*/, '')
  if (!corpo || !/^[\d.,]+$/.test(corpo)) return NaN

  const temVirgula = corpo.includes(',')
  const temPonto   = corpo.includes('.')
  let normalizado: string

  if (temVirgula && temPonto) {
    // O último separador define o decimal: "1.234,56" vs "1,234.56"
    if (corpo.lastIndexOf(',') > corpo.lastIndexOf('.')) {
      if (!/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(corpo)) return NaN
      normalizado = corpo.replace(/\./g, '').replace(',', '.')
    } else {
      if (!/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(corpo)) return NaN
      normalizado = corpo.replace(/,/g, '')
    }
  } else if (temVirgula) {
    if (!/^\d+(,\d{1,2})?$/.test(corpo)) return NaN
    normalizado = corpo.replace(',', '.')
  } else if (temPonto) {
    if (/^\d{1,3}(\.\d{3})+$/.test(corpo)) {
      // Milhar brasileiro inteiro: "1.500" → 1500, "1.000.000" → 1000000
      normalizado = corpo.replace(/\./g, '')
    } else if (/^\d+\.\d{1,2}$/.test(corpo)) {
      // Decimal com ponto: "150.50" → 150.50
      normalizado = corpo
    } else {
      return NaN
    }
  } else {
    if (!/^\d+$/.test(corpo)) return NaN
    normalizado = corpo
  }

  const n = Number(normalizado) * sinal
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}
