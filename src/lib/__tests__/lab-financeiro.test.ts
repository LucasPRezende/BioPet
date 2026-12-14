import { describe, it, expect } from 'vitest'
import {
  round2, precoPorMargem, precoVendaLab, tipoCobrancaFromOrigem, formaCobrancaPedido,
  transicaoValida, podeCancelar, podeMarcarPago, dataSP, competencia,
  vencimentoFatura, vencimentoPagamentoLab, agruparAPagar, agruparAFaturar,
  pagadorDoPedido, faturaVencida, resumoLucro, erroFuncaoFatura, type LabConfig,
} from '../lab-financeiro'

const LAB_PADRAO = { margem_cliente_pct: 50, margem_parceiro_pct: 30 }

const labMensal: LabConfig = {
  id: 1, margem_cliente_pct: 50, margem_parceiro_pct: 30,
  pagamento_modo: 'mensal', pagamento_dia_vencimento: 10, pagamento_prazo_dias: 0,
}
const labPorPedido: LabConfig = {
  id: 2, margem_cliente_pct: 50, margem_parceiro_pct: 30,
  pagamento_modo: 'por_pedido', pagamento_dia_vencimento: null, pagamento_prazo_dias: 5,
}

describe('preço de venda (15.1–15.3)', () => {
  it('cliente = custo + 50%, parceiro = custo + 30%', () => {
    const ex = { custo: 20, preco_cliente: null, preco_parceiro: null, sob_consulta: false }
    expect(precoVendaLab(ex, LAB_PADRAO, 'cliente')).toBe(30)
    expect(precoVendaLab(ex, LAB_PADRAO, 'parceiro')).toBe(26)
  })

  it('arredonda em centavos', () => {
    expect(precoPorMargem(9, 30)).toBe(11.7)
    expect(precoPorMargem(1190, 50)).toBe(1785)
    expect(round2(1.005)).toBe(1.01)
  })

  it('usa a margem configurada no lab', () => {
    const ex = { custo: 100, preco_cliente: null, preco_parceiro: null, sob_consulta: false }
    expect(precoVendaLab(ex, { margem_cliente_pct: 80, margem_parceiro_pct: 10 }, 'cliente')).toBe(180)
    expect(precoVendaLab(ex, { margem_cliente_pct: 80, margem_parceiro_pct: 10 }, 'parceiro')).toBe(110)
  })

  it('preço ajustado à mão ganha da margem (só na tabela ajustada)', () => {
    const ex = { custo: 20, preco_cliente: 35, preco_parceiro: null, sob_consulta: false }
    expect(precoVendaLab(ex, LAB_PADRAO, 'cliente')).toBe(35)
    expect(precoVendaLab(ex, LAB_PADRAO, 'parceiro')).toBe(26)
  })

  it('sob consulta ou sem custo não tem preço', () => {
    expect(precoVendaLab({ custo: 100, preco_cliente: 200, preco_parceiro: null, sob_consulta: true }, LAB_PADRAO, 'cliente')).toBeNull()
    expect(precoVendaLab({ custo: null, preco_cliente: null, preco_parceiro: null, sob_consulta: false }, LAB_PADRAO, 'cliente')).toBeNull()
  })

  it('origem define a tabela', () => {
    expect(tipoCobrancaFromOrigem('admin')).toBe('cliente')
    expect(tipoCobrancaFromOrigem('clinica')).toBe('parceiro')
    expect(tipoCobrancaFromOrigem('vet')).toBe('parceiro')
  })
})

describe('forma de cobrança (15.4)', () => {
  it('tutor sempre na hora, mesmo sem pagador', () => {
    expect(formaCobrancaPedido('admin', { lab_cobranca: 'fatura' })).toBe('na_hora')
  })
  it('clínica/vet seguem o cadastro', () => {
    expect(formaCobrancaPedido('clinica', { lab_cobranca: 'fatura' })).toBe('fatura')
    expect(formaCobrancaPedido('vet', { lab_cobranca: 'na_hora' })).toBe('na_hora')
    expect(formaCobrancaPedido('clinica', null)).toBe('na_hora')
  })
})

describe('ciclo do pedido (15.5–15.6)', () => {
  it('segue a ordem confirmado → coletado → enviado → concluído', () => {
    expect(transicaoValida('confirmado', 'coleta_agendada')).toBe(true)
    expect(transicaoValida('confirmado', 'coletado')).toBe(true)
    expect(transicaoValida('coletado', 'enviado')).toBe(true)
    expect(transicaoValida('enviado', 'concluido')).toBe(true)
    expect(transicaoValida('confirmado', 'enviado')).toBe(false)
    expect(transicaoValida('concluido', 'enviado')).toBe(false)
    expect(transicaoValida('xyz', 'enviado')).toBe(false)
  })

  it('não cancela depois de enviado, pago ou faturado', () => {
    expect(podeCancelar({ status: 'coletado', status_pagamento: 'pendente', fatura_id: null }).ok).toBe(true)
    expect(podeCancelar({ status: 'enviado', status_pagamento: 'pendente', fatura_id: null }).ok).toBe(false)
    expect(podeCancelar({ status: 'confirmado', status_pagamento: 'pago', fatura_id: null }).ok).toBe(false)
    expect(podeCancelar({ status: 'confirmado', status_pagamento: 'faturado', fatura_id: 3 }).ok).toBe(false)
  })

  it('marcar pago direto só na cobrança na hora', () => {
    expect(podeMarcarPago({ status: 'confirmado', forma_cobranca: 'na_hora', status_pagamento: 'pendente' }).ok).toBe(true)
    expect(podeMarcarPago({ status: 'confirmado', forma_cobranca: 'fatura', status_pagamento: 'pendente' }).ok).toBe(false)
    expect(podeMarcarPago({ status: 'cancelado', forma_cobranca: 'na_hora', status_pagamento: 'pendente' }).ok).toBe(false)
    expect(podeMarcarPago({ status: 'enviado', forma_cobranca: 'na_hora', status_pagamento: 'pago' }).ok).toBe(false)
  })
})

describe('datas em Brasília', () => {
  it('meia-noite UTC ainda é o dia anterior em SP', () => {
    expect(dataSP('2026-12-01T02:00:00Z')).toBe('2026-11-30')
    expect(competencia('2026-12-01T02:00:00Z')).toBe('2026-11')
    expect(competencia('2026-12-01T03:30:00Z')).toBe('2026-12')
  })
})

describe('vencimento da fatura de clínica/vet (15.7)', () => {
  it('próximo dia configurado, este mês se ainda não passou', () => {
    expect(vencimentoFatura('2026-12-08', 15)).toBe('2026-12-15')
  })
  it('se já passou (ou é hoje), vai para o mês seguinte, virando o ano', () => {
    expect(vencimentoFatura('2026-12-08', 8)).toBe('2027-01-08')
    expect(vencimentoFatura('2026-12-20', 5)).toBe('2027-01-05')
  })
  it('sem dia configurado: hoje + 7', () => {
    expect(vencimentoFatura('2026-12-28', null)).toBe('2027-01-04')
  })
})

describe('pagamento ao lab (15.8–15.9)', () => {
  it('mensal vence no dia configurado do mês seguinte à competência', () => {
    expect(vencimentoPagamentoLab(labMensal, '2026-12-15T15:00:00Z')).toBe('2027-01-10')
    expect(vencimentoPagamentoLab({ ...labMensal, pagamento_dia_vencimento: null }, '2026-11-15T15:00:00Z')).toBe('2026-12-10')
  })
  it('por pedido vence N dias após o envio', () => {
    expect(vencimentoPagamentoLab(labPorPedido, '2026-12-29T15:00:00Z')).toBe('2027-01-03')
    expect(vencimentoPagamentoLab({ ...labPorPedido, pagamento_prazo_dias: 0 }, '2026-12-29T15:00:00Z')).toBe('2026-12-29')
  })

  it('agrupa mensal por competência e por_pedido por pedido', () => {
    const grupos = agruparAPagar([
      { id: 1, pedido_id: 10, laboratorio_id: 1, custo_snapshot: 20, enviado_em: '2026-11-20T15:00:00Z' },
      { id: 2, pedido_id: 11, laboratorio_id: 1, custo_snapshot: 9.1, enviado_em: '2026-11-28T15:00:00Z' },
      { id: 3, pedido_id: 12, laboratorio_id: 1, custo_snapshot: 30, enviado_em: '2026-12-02T15:00:00Z' },
      { id: 4, pedido_id: 13, laboratorio_id: 2, custo_snapshot: 154, enviado_em: '2026-12-02T15:00:00Z' },
      { id: 5, pedido_id: 13, laboratorio_id: 2, custo_snapshot: 135, enviado_em: '2026-12-02T15:00:00Z' },
      { id: 6, pedido_id: 14, laboratorio_id: 2, custo_snapshot: 60, enviado_em: '2026-12-03T15:00:00Z' },
      { id: 7, pedido_id: 15, laboratorio_id: 99, custo_snapshot: 1, enviado_em: '2026-12-03T15:00:00Z' },
    ], [labMensal, labPorPedido])

    expect(grupos.map(g => [g.laboratorio_id, g.referencia, g.vencimento, g.valor_previsto, g.item_ids])).toEqual([
      [2, 'pedido:13', '2026-12-07', 289, [4, 5]],
      [2, 'pedido:14', '2026-12-08', 60, [6]],
      [1, '2026-11', '2026-12-10', 29.1, [1, 2]],
      [1, '2026-12', '2027-01-10', 30, [3]],
    ])
    expect(grupos[2].pedido_ids).toEqual([10, 11])
  })
})

describe('a faturar (15.10)', () => {
  it('pagador é a clínica; sem clínica, o vet', () => {
    expect(pagadorDoPedido({ clinica_id: 3, vet_id: 7 })).toEqual({ clinica_id: 3, vet_id: null })
    expect(pagadorDoPedido({ clinica_id: null, vet_id: 7 })).toEqual({ clinica_id: null, vet_id: 7 })
    expect(pagadorDoPedido({ clinica_id: null, vet_id: null })).toBeNull()
  })

  it('agrupa por pagador e soma', () => {
    const g = agruparAFaturar([
      { id: 1, clinica_id: 3, vet_id: null, valor_total: 100.1 },
      { id: 2, clinica_id: 3, vet_id: null, valor_total: 50.2 },
      { id: 3, clinica_id: null, vet_id: 7, valor_total: 80 },
      { id: 4, clinica_id: null, vet_id: null, valor_total: 999 },
    ])
    expect(g).toEqual([
      { clinica_id: 3, vet_id: null, valor_total: 150.3, pedido_ids: [1, 2] },
      { clinica_id: null, vet_id: 7, valor_total: 80, pedido_ids: [3] },
    ])
  })

  it('fatura aberta com vencimento passado está vencida', () => {
    expect(faturaVencida({ status: 'aberta', vencimento: '2026-12-07' }, '2026-12-08')).toBe(true)
    expect(faturaVencida({ status: 'aberta', vencimento: '2026-12-08' }, '2026-12-08')).toBe(false)
    expect(faturaVencida({ status: 'paga', vencimento: '2026-12-01' }, '2026-12-08')).toBe(false)
  })
})

describe('lucro (15.11)', () => {
  it('ignora cancelados e separa recebido de a receber', () => {
    const r = resumoLucro([
      { status: 'enviado',   status_pagamento: 'pago',     valor_total: 130, custo_total: 100 },
      { status: 'coletado',  status_pagamento: 'faturado', valor_total: 26,  custo_total: 20 },
      { status: 'cancelado', status_pagamento: 'pendente', valor_total: 500, custo_total: 400 },
    ])
    expect(r).toEqual({
      pedidos: 2, receita: 156, custo: 120, lucro: 36, margem_pct: 23.08, recebido: 130, a_receber: 26,
    })
  })
  it('sem receita, margem nula', () => {
    expect(resumoLucro([]).margem_pct).toBeNull()
  })
})

describe('erros das funções de fatura (15.15)', () => {
  it('traduz os códigos do banco', () => {
    expect(erroFuncaoFatura('LAB_PEDIDO_INELEGIVEL').status).toBe(409)
    expect(erroFuncaoFatura('LAB_FATURA_STATUS:paga')).toEqual({ status: 409, error: 'A fatura está paga: recarregue a página.' })
    expect(erroFuncaoFatura('LAB_FATURA_NAO_ENCONTRADA').status).toBe(404)
    expect(erroFuncaoFatura('LAB_SEM_PEDIDOS').status).toBe(400)
    expect(erroFuncaoFatura('LAB_PAGADOR_INVALIDO').status).toBe(400)
  })
  it('erro desconhecido ou função ausente (v59 não rodada) → 500', () => {
    expect(erroFuncaoFatura('Could not find the function public.lab_gerar_fatura').status).toBe(500)
    expect(erroFuncaoFatura(undefined).status).toBe(500)
  })
})
