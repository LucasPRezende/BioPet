import { describe, it, expect, vi } from 'vitest'

// Só as funções puras; o módulo importa o cliente do banco, então mocka.
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => { throw new Error('sem banco') } } }))

import {
  montarItensPuro, podeDesfazerPagamento, lucroPedido,
  type LabExameLinha, type LabLaboratorioLinha,
} from '../lab-pedidos-db'

const lab: LabLaboratorioLinha = { id: 1, nome: 'Labocani', ativo: true, margem_cliente_pct: 50, margem_parceiro_pct: 30 }
const lab2: LabLaboratorioLinha = { id: 2, nome: 'Hormonalle', ativo: true, margem_cliente_pct: '80.00', margem_parceiro_pct: '10.00' }

function exame(over: Partial<LabExameLinha> = {}): LabExameLinha {
  return {
    id: 11, laboratorio_id: 1, codigo: 'A1', nome: 'Hemograma', prazo_dias_uteis: 2,
    custo: 20, preco_cliente: null, preco_parceiro: null, sob_consulta: false, ativo: true,
    ...over,
  }
}

describe('montarItensPuro', () => {
  it('calcula preço parceiro x cliente pela margem do lab', () => {
    const cli = montarItensPuro([11], [exame()], [lab], 'cliente')
    const par = montarItensPuro([11], [exame()], [lab], 'parceiro')
    expect(cli.itens?.[0].preco_snapshot).toBe(30)
    expect(par.itens?.[0].preco_snapshot).toBe(26)
    expect(cli.itens?.[0].custo_snapshot).toBe(20)
  })

  it('usa a margem de cada lab (valores numéricos vindos como texto do banco)', () => {
    const r = montarItensPuro([11, 21], [exame(), exame({ id: 21, laboratorio_id: 2, custo: '100.00', nome: 'Cortisol' })], [lab, lab2], 'cliente')
    expect(r.itens?.map(i => i.preco_snapshot)).toEqual([30, 180])
    expect(r.valorTotal).toBe(210)
    expect(r.custoTotal).toBe(120)
  })

  it('preço ajustado à mão ganha da margem', () => {
    const r = montarItensPuro([11], [exame({ preco_parceiro: '24.90' })], [lab], 'parceiro')
    expect(r.itens?.[0].preco_snapshot).toBe(24.9)
  })

  it('monta snapshot completo', () => {
    const r = montarItensPuro([11], [exame()], [lab], 'cliente')
    expect(r.itens?.[0]).toEqual({
      lab_exame_id: 11, laboratorio_id: 1, codigo: 'A1', nome: 'Hemograma',
      prazo_dias_uteis: 2, custo_snapshot: 20, preco_snapshot: 30,
    })
  })

  it('totais arredondados em centavos', () => {
    const r = montarItensPuro([1, 2, 3],
      [exame({ id: 1, custo: 0.1 }), exame({ id: 2, custo: 0.2 }), exame({ id: 3, custo: 0.7 })], [lab], 'cliente')
    expect(r.custoTotal).toBe(1)
    expect(r.valorTotal).toBe(1.5)
  })

  it.each([
    ['sob consulta', exame({ sob_consulta: true, preco_cliente: 100 }), /sob consulta/],
    ['inativo', exame({ ativo: false }), /inativo/],
    ['sem custo', exame({ custo: null, preco_cliente: 50 }), /sem custo/],
    ['custo zero', exame({ custo: 0 }), /sem custo/],
  ])('recusa exame %s', (_n, ex, motivo) => {
    const r = montarItensPuro([11], [ex], [lab], 'cliente')
    expect(r.error).toMatch(motivo)
    expect(r.itens).toBeUndefined()
  })

  it('recusa lab inativo ou inexistente', () => {
    expect(montarItensPuro([11], [exame()], [{ ...lab, ativo: false }], 'cliente').error).toMatch(/Labocani está inativo/)
    expect(montarItensPuro([11], [exame()], [], 'cliente').error).toMatch(/Laboratório/)
  })

  it('recusa exame inexistente, id inválido, duplicado e lista vazia', () => {
    expect(montarItensPuro([99], [exame()], [lab], 'cliente').error).toMatch(/não encontrado/)
    expect(montarItensPuro(['x'], [exame()], [lab], 'cliente').error).toMatch(/inválido/)
    expect(montarItensPuro([11, 11], [exame()], [lab], 'cliente').error).toMatch(/mais de uma vez/)
    expect(montarItensPuro([], [exame()], [lab], 'cliente').error).toMatch(/ao menos um/)
  })
})

describe('podeDesfazerPagamento', () => {
  it('só pedido na hora, pago e fora de fatura', () => {
    expect(podeDesfazerPagamento({ forma_cobranca: 'na_hora', status_pagamento: 'pago', fatura_id: null }).ok).toBe(true)
    expect(podeDesfazerPagamento({ forma_cobranca: 'fatura', status_pagamento: 'pago', fatura_id: 3 }).ok).toBe(false)
    expect(podeDesfazerPagamento({ forma_cobranca: 'na_hora', status_pagamento: 'pago', fatura_id: 3 }).ok).toBe(false)
    expect(podeDesfazerPagamento({ forma_cobranca: 'na_hora', status_pagamento: 'pendente', fatura_id: null }).ok).toBe(false)
  })
})

describe('lucroPedido', () => {
  it('preço − custo em centavos', () => {
    expect(lucroPedido({ valor_total: '98.25', custo_total: '65.50' })).toBe(32.75)
    expect(lucroPedido({ valor_total: 0.3, custo_total: 0.1 })).toBe(0.2)
  })
})
