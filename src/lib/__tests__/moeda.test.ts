import { describe, it, expect } from 'vitest'
import { parseMoeda } from '@/lib/moeda'

describe('parseMoeda — conversão monetária segura (sem bug 100×)', () => {
  it('interpreta ponto decimal sem multiplicar por 100× (regressão "150.50" → 150.5)', () => {
    expect(parseMoeda('150.50')).toBe(150.5)
    expect(parseMoeda('150.5')).toBe(150.5)
    expect(parseMoeda('0.99')).toBe(0.99)
  })

  it('interpreta formato brasileiro com vírgula, prefixo R$ e separador de milhar', () => {
    expect(parseMoeda('150,50')).toBe(150.5)
    expect(parseMoeda('R$ 150,50')).toBe(150.5)
    expect(parseMoeda('1.234,56')).toBe(1234.56)
    expect(parseMoeda('12.345.678,90')).toBe(12345678.9)
    expect(parseMoeda('0,05')).toBe(0.05)
    expect(parseMoeda('-25,90')).toBe(-25.9)
  })

  it('interpreta formato americano com vírgula de milhar e milhar brasileiro inteiro', () => {
    expect(parseMoeda('1,234.56')).toBe(1234.56)
    expect(parseMoeda('1.500')).toBe(1500)
    expect(parseMoeda('12.000')).toBe(12000)
    expect(parseMoeda('1.000.000')).toBe(1000000)
    expect(parseMoeda('250')).toBe(250)
  })

  it.each([
    '',
    '   ',
    'abc',
    'R$',
    '12,345',
    '12.3456',
    '1.23.45',
    '100,20,10',
  ])('rejeita formato inválido ou ambíguo ("%s") retornando NaN', entrada => {
    expect(Number.isNaN(parseMoeda(entrada))).toBe(true)
  })
})
