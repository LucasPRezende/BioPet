import { describe, it, expect } from 'vitest'
import { idadeParaMeses, calcFaixaEtaria, type FaixaConfig } from '@/lib/faixas-etarias'

// Regra 2.5 de docs/REGRAS_DE_NEGOCIO.md

const configs: FaixaConfig[] = [
  { especie: 'Canina', filhote_ate_meses: 12, adulto_ate_meses: 84 },
  { especie: 'Aves',   filhote_ate_meses: null, adulto_ate_meses: null },
]

describe('idadeParaMeses', () => {
  it('converte anos e meses', () => {
    expect(idadeParaMeses('3 anos')).toBe(36)
    expect(idadeParaMeses('5 meses')).toBe(5)
    expect(idadeParaMeses('1 mês')).toBe(1)
    expect(idadeParaMeses('2 MESES')).toBe(2)
  })
  it('texto sem número é ilegível', () => {
    expect(idadeParaMeses('não sei')).toBeNull()
  })
})

describe('calcFaixaEtaria', () => {
  it('filhote, adulto e idoso pelos limites da espécie', () => {
    expect(calcFaixaEtaria('Canina', '6 meses', configs)).toBe('filhote')
    expect(calcFaixaEtaria('Canina', '1 ano', configs)).toBe('adulto')  // 12 meses: limite é "menor que"
    expect(calcFaixaEtaria('Canina', '6 anos', configs)).toBe('adulto')
    expect(calcFaixaEtaria('Canina', '7 anos', configs)).toBe('idoso')
  })

  it('espécie sem configuração, sem limites ou idade ilegível → todos', () => {
    expect(calcFaixaEtaria('Felina', '3 anos', configs)).toBe('todos')
    expect(calcFaixaEtaria('Aves', '3 anos', configs)).toBe('todos')
    expect(calcFaixaEtaria('Canina', '', configs)).toBe('todos')
  })
})
