import { describe, it, expect } from 'vitest'
import { precisaRepor } from '@/lib/estoque'

// Regra 10.5 de docs/REGRAS_DE_NEGOCIO.md

describe('precisaRepor', () => {
  it('vai faltar para os agendados → repor', () => {
    expect(precisaRepor({ disponivel: -1, estoque_minimo: 0 })).toBe(true)
  })

  it('sobra no mínimo ou abaixo dele → repor', () => {
    expect(precisaRepor({ disponivel: 5, estoque_minimo: 5 })).toBe(true)
    expect(precisaRepor({ disponivel: 3, estoque_minimo: 5 })).toBe(true)
  })

  it('acima do mínimo → não repor', () => {
    expect(precisaRepor({ disponivel: 6, estoque_minimo: 5 })).toBe(false)
  })

  it('sem mínimo configurado só alerta quando vai faltar', () => {
    expect(precisaRepor({ disponivel: 0, estoque_minimo: 0 })).toBe(false)
  })
})
