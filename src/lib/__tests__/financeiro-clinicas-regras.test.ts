import { describe, it, expect } from 'vitest'
import {
  validarNovoLancamento, statusInicial, validarCancelamento, validarReciboAssinado,
  contaNoSaldo, ehPagamento, cobrancasDeSaldoInicial, alocarPagamentos, saldoDaConta,
  totalPago, diferencaBaixas, exameEntraNaConta, competenciasAluguel, cobrancasDeAluguel,
  situacaoAluguel, extratoDaConta, semanaDe, centavos, reais, dataValida, mesValido,
  SENTIDO_CONTA, VALOR_MAXIMO_LANCAMENTO,
  type Lancamento, type Cobranca, type ContratoAluguel, type NovoLancamentoInput,
} from '@/lib/financeiro-clinicas/regras'

// Regras puras do financeiro das clínicas (repasse, comissões, aluguel).

const HOJE = '2026-12-14' // segunda-feira

let seq = 1
function lanc(p: Partial<Lancamento>): Lancamento {
  return {
    id: seq++,
    clinica_id: 1,
    conta: 'aluguel',
    tipo: 'pagamento',
    valor: 100,
    data: '2026-12-01',
    forma: 'pix',
    status: 'confirmado',
    comprovante_arquivo: 'x.pdf',
    observacao: null,
    cancelado_em: null,
    ...p,
  }
}

function cob(chave: string, data: string, valor: number, extra: Partial<Cobranca> = {}): Cobranca {
  return { chave, data, valor, descricao: chave, ...extra }
}

function contrato(p: Partial<ContratoAluguel>): ContratoAluguel {
  return { id: seq++, valor: 1500, dia_vencimento: null, vigencia_inicio: '2026-12-01', removido_em: null, ...p }
}

// ── Lançamento novo ─────────────────────────────────────────────────────────

describe('validarNovoLancamento', () => {
  const base: NovoLancamentoInput = {
    conta: 'repasse', tipo: 'pagamento', valor: 150.5, data: '2026-12-10',
    forma: 'pix', observacao: '', temArquivo: true,
  }
  const v = (p: Partial<NovoLancamentoInput>) => validarNovoLancamento({ ...base, ...p }, HOJE)

  it('aceita PIX com comprovante', () => {
    expect(v({})).toBeNull()
  })

  it('conta e tipo inválidos', () => {
    expect(v({ conta: 'outra' })).toBe('Conta inválida.')
    expect(v({ conta: undefined })).toBe('Conta inválida.')
    expect(v({ tipo: 'estorno' })).toBe('Tipo de lançamento inválido.')
  })

  it('valor precisa ser maior que zero', () => {
    for (const valor of [0, -10, NaN, 'abc', undefined, Infinity]) {
      expect(v({ valor })).toBe('Informe um valor maior que zero.')
    }
  })

  it('valor no teto passa; acima do teto não', () => {
    expect(v({ valor: VALOR_MAXIMO_LANCAMENTO })).toBeNull()
    expect(v({ valor: VALOR_MAXIMO_LANCAMENTO + 0.01 })).toBe('Valor acima do limite de R$ 100.000,00.')
  })

  it('data inválida ou no futuro', () => {
    expect(v({ data: '2026-02-30' })).toBe('Data inválida.')
    expect(v({ data: '14/12/2026' })).toBe('Data inválida.')
    expect(v({ data: null })).toBe('Data inválida.')
    expect(v({ data: '2026-12-15' })).toBe('A data não pode ser no futuro.')
    expect(v({ data: HOJE })).toBeNull()
  })

  it('pagamento exige forma; PIX exige comprovante', () => {
    expect(v({ forma: undefined })).toBe('Escolha a forma: PIX ou dinheiro.')
    expect(v({ forma: 'cartao' })).toBe('Escolha a forma: PIX ou dinheiro.')
    expect(v({ forma: 'pix', temArquivo: false })).toBe('Anexe o comprovante do PIX.')
  })

  it('dinheiro sem arquivo passa (vai imprimir o recibo); com arquivo exige quem assinou', () => {
    expect(v({ forma: 'dinheiro', temArquivo: false })).toBeNull()
    expect(v({ forma: 'dinheiro', temArquivo: true })).toBe('Informe quem assinou o recibo pela clínica.')
    expect(v({ forma: 'dinheiro', temArquivo: true, assinado_por: '   ' })).toBe('Informe quem assinou o recibo pela clínica.')
    expect(v({ forma: 'dinheiro', temArquivo: true, assinado_por: 'Fulana Teste' })).toBeNull()
  })

  it('pagamento anterior e saldo inicial exigem observação, sem forma nem comprovante', () => {
    for (const tipo of ['pagamento_anterior', 'saldo_inicial']) {
      expect(v({ tipo, forma: undefined, temArquivo: false, observacao: '' })).toBe('Explique de onde vem esse valor (observação obrigatória).')
      expect(v({ tipo, forma: undefined, temArquivo: false, observacao: '   ' })).toBe('Explique de onde vem esse valor (observação obrigatória).')
      expect(v({ tipo, forma: undefined, temArquivo: false, observacao: 42 })).toBe('Explique de onde vem esse valor (observação obrigatória).')
      expect(v({ tipo, forma: undefined, temArquivo: false, observacao: 'Planilha de novembro' })).toBeNull()
    }
  })
})

describe('statusInicial', () => {
  it('dinheiro sem recibo assinado nasce aguardando; o resto nasce confirmado', () => {
    expect(statusInicial('pagamento', 'dinheiro', false)).toBe('aguardando_assinatura')
    expect(statusInicial('pagamento', 'dinheiro', true)).toBe('confirmado')
    expect(statusInicial('pagamento', 'pix', true)).toBe('confirmado')
    expect(statusInicial('pagamento_anterior', null, false)).toBe('confirmado')
    expect(statusInicial('saldo_inicial', null, false)).toBe('confirmado')
  })
})

describe('validarCancelamento', () => {
  it('exige motivo e não cancela duas vezes', () => {
    expect(validarCancelamento({ cancelado_em: null }, 'Lançado em duplicidade')).toBeNull()
    expect(validarCancelamento({ cancelado_em: null }, '')).toBe('Informe o motivo do cancelamento.')
    expect(validarCancelamento({ cancelado_em: null }, '  ')).toBe('Informe o motivo do cancelamento.')
    expect(validarCancelamento({ cancelado_em: null }, undefined)).toBe('Informe o motivo do cancelamento.')
    expect(validarCancelamento({ cancelado_em: '2026-12-10T10:00:00Z' }, 'x')).toBe('Esse lançamento já foi cancelado.')
  })
})

describe('validarReciboAssinado', () => {
  const aguardando = { forma: 'dinheiro' as const, status: 'aguardando_assinatura' as const, cancelado_em: null }
  it('só em dinheiro aguardando, não cancelado, com arquivo e quem assinou', () => {
    expect(validarReciboAssinado(aguardando, 'Fulana Teste', true)).toBeNull()
    expect(validarReciboAssinado({ ...aguardando, cancelado_em: '2026-12-10' }, 'Fulana', true)).toBe('Esse lançamento foi cancelado.')
    expect(validarReciboAssinado({ ...aguardando, forma: 'pix' }, 'Fulana', true)).toBe('Esse lançamento não está aguardando recibo assinado.')
    expect(validarReciboAssinado({ ...aguardando, status: 'confirmado' }, 'Fulana', true)).toBe('Esse lançamento não está aguardando recibo assinado.')
    expect(validarReciboAssinado(aguardando, 'Fulana', false)).toBe('Anexe a foto ou o PDF do recibo assinado.')
    expect(validarReciboAssinado(aguardando, ' ', true)).toBe('Informe quem assinou o recibo pela clínica.')
    expect(validarReciboAssinado(aguardando, null, true)).toBe('Informe quem assinou o recibo pela clínica.')
  })
})

// ── Saldo ───────────────────────────────────────────────────────────────────

describe('contaNoSaldo / ehPagamento', () => {
  it('cancelado e aguardando ficam fora do saldo', () => {
    expect(contaNoSaldo({ status: 'confirmado', cancelado_em: null })).toBe(true)
    expect(contaNoSaldo({ status: 'aguardando_assinatura', cancelado_em: null })).toBe(false)
    expect(contaNoSaldo({ status: 'confirmado', cancelado_em: '2026-12-10T00:00:00Z' })).toBe(false)
  })
  it('pagamento anterior abate; saldo inicial não é pagamento', () => {
    expect(ehPagamento({ tipo: 'pagamento' })).toBe(true)
    expect(ehPagamento({ tipo: 'pagamento_anterior' })).toBe(true)
    expect(ehPagamento({ tipo: 'saldo_inicial' })).toBe(false)
  })
})

describe('centavos / reais / datas', () => {
  it('converte sem erro de ponto flutuante', () => {
    expect(centavos(0.1 + 0.2)).toBe(30)
    expect(reais(centavos(0.1) + centavos(0.2))).toBe(0.3)
  })
  it('dataValida e mesValido', () => {
    expect(dataValida('2028-02-29')).toBe(true)
    expect(dataValida('2026-02-29')).toBe(false)
    expect(dataValida('2026-13-01')).toBe(false)
    expect(dataValida(20261201)).toBe(false)
    expect(mesValido('2026-12')).toBe(true)
    expect(mesValido('2026-00')).toBe(false)
    expect(mesValido('2026-12-01')).toBe(false)
  })
})

describe('cobrancasDeSaldoInicial', () => {
  it('só saldo inicial confirmado, não cancelado, da conta pedida', () => {
    const ls = [
      lanc({ id: 1, tipo: 'saldo_inicial', conta: 'repasse', valor: 300, observacao: ' Planilha antiga ', forma: null }),
      lanc({ id: 2, tipo: 'saldo_inicial', conta: 'repasse', valor: 50, observacao: 'x', cancelado_em: '2026-12-02' }),
      lanc({ id: 3, tipo: 'saldo_inicial', conta: 'comissao', valor: 70, observacao: 'y' }),
      lanc({ id: 4, tipo: 'pagamento', conta: 'repasse', valor: 10 }),
    ]
    expect(cobrancasDeSaldoInicial(ls, 'repasse')).toEqual([
      { chave: 'saldo:1', data: '2026-12-01', valor: 300, descricao: 'Saldo inicial — Planilha antiga' },
    ])
  })
})

describe('alocarPagamentos (fila: mais antigo primeiro)', () => {
  const fila = [
    cob('ag:3', '2026-12-10', 100),
    cob('ag:1', '2026-12-01', 80),
    cob('ag:2', '2026-12-05', 50.5),
  ]

  it('quita na ordem de data, independente da ordem de entrada', () => {
    const a = alocarPagamentos(fila, 130.5)
    expect([...a.quitadas].sort()).toEqual(['ag:1', 'ag:2'])
    expect(a.pagoPorCobranca.get('ag:1')).toBe(80)
    expect(a.pagoPorCobranca.get('ag:2')).toBe(50.5)
    expect(a.pagoPorCobranca.get('ag:3')).toBe(0)
    expect(a.credito).toBe(0)
  })

  it('pagamento parcial abate o mais antigo e não quita', () => {
    const a = alocarPagamentos(fila, 100)
    expect([...a.quitadas]).toEqual(['ag:1'])
    expect(a.pagoPorCobranca.get('ag:2')).toBe(20)
    expect(a.quitadas.has('ag:2')).toBe(false)
  })

  it('excesso vira crédito', () => {
    const a = alocarPagamentos(fila, 300)
    expect(a.quitadas.size).toBe(3)
    expect(a.credito).toBe(69.5)
  })

  it('nada pago: nada quitado; sem cobrança: tudo é crédito', () => {
    expect(alocarPagamentos(fila, 0).quitadas.size).toBe(0)
    expect(alocarPagamentos([], 25.1).credito).toBe(25.1)
  })

  it('centavos sem erro de ponto flutuante (0,1 + 0,2)', () => {
    const a = alocarPagamentos([cob('ag:1', '2026-12-01', 0.3)], 0.1 + 0.2)
    expect(a.quitadas.has('ag:1')).toBe(true)
    expect(a.credito).toBe(0)
    const b = alocarPagamentos([cob('ag:1', '2026-12-01', 0.1), cob('ag:2', '2026-12-02', 0.2)], 0.3)
    expect(b.quitadas.size).toBe(2)
    expect(b.credito).toBe(0)
  })

  it('cobrança de valor zero conta como quitada', () => {
    const a = alocarPagamentos([cob('ag:9', '2026-12-01', 0)], 0)
    expect(a.quitadas.has('ag:9')).toBe(true)
  })

  it('saldo inicial é o primeiro da fila na sua data (antes do exame/aluguel do mesmo dia)', () => {
    // Bug corrigido: o desempate por chave punha "saldo:" depois de "ag:" e de
    // "aluguel:", e o pagamento quitava o mês novo deixando a dívida antiga aberta.
    const a = alocarPagamentos([
      cob('aluguel:2026-12', '2026-12-01', 1500),
      cob('saldo:7', '2026-12-01', 1500),
      cob('ag:5', '2026-12-01', 100),
    ], 1500)
    expect([...a.quitadas]).toEqual(['saldo:7'])
    expect(a.pagoPorCobranca.get('aluguel:2026-12')).toBe(0)
    expect(a.pagoPorCobranca.get('ag:5')).toBe(0)
  })

  it('saldo inicial é sempre o primeiro da fila, mesmo com data depois dos exames', () => {
    // Saldo inicial é dívida anterior ao sistema: a data digitada não o tira da frente.
    const a = alocarPagamentos([
      cob('ag:1', '2026-10-01', 100),
      cob('aluguel:2026-11', '2026-11-01', 100),
      cob('saldo:9', '2026-12-10', 100),
    ], 100)
    expect([...a.quitadas]).toEqual(['saldo:9'])
    expect(a.pagoPorCobranca.get('ag:1')).toBe(0)
    expect(a.pagoPorCobranca.get('aluguel:2026-11')).toBe(0)
  })

  it('entre saldos iniciais: por data e, no mesmo dia, pelo id (numérico)', () => {
    const fila = [
      cob('saldo:3', '2026-11-05', 50),
      cob('saldo:10', '2026-11-01', 50),
      cob('saldo:9', '2026-11-01', 50),
    ]
    expect([...alocarPagamentos(fila, 50).quitadas]).toEqual(['saldo:9'])
    expect([...alocarPagamentos(fila, 100).quitadas]).toEqual(['saldo:9', 'saldo:10'])
  })

  it('no mesmo dia, o exame de número menor vem primeiro (ag:99 antes de ag:100)', () => {
    // Bug corrigido: a comparação de texto punha "ag:100" antes de "ag:99".
    const a = alocarPagamentos([
      cob('ag:100', '2026-12-01', 50),
      cob('ag:99', '2026-12-01', 50),
    ], 50)
    expect([...a.quitadas]).toEqual(['ag:99'])
    expect(a.pagoPorCobranca.get('ag:100')).toBe(0)
  })
})

describe('saldoDaConta / totalPago', () => {
  it('soma cobranças e pagamentos confirmados da conta; aguardando à parte; cancelado fora', () => {
    const cobs = [cob('ag:1', '2026-12-01', 100.1), cob('ag:2', '2026-12-02', 200.2)]
    const ls = [
      lanc({ conta: 'repasse', valor: 50.05 }),
      lanc({ conta: 'repasse', tipo: 'pagamento_anterior', forma: null, valor: 0.1, observacao: 'antes' }),
      lanc({ conta: 'repasse', forma: 'dinheiro', status: 'aguardando_assinatura', valor: 30, comprovante_arquivo: null }),
      lanc({ conta: 'repasse', valor: 999, cancelado_em: '2026-12-03' }),
      lanc({ conta: 'repasse', forma: 'dinheiro', status: 'aguardando_assinatura', valor: 7, cancelado_em: '2026-12-03' }),
      lanc({ conta: 'comissao', valor: 1000 }),
      lanc({ conta: 'repasse', tipo: 'saldo_inicial', forma: null, valor: 500, observacao: 'x' }),
    ]
    expect(saldoDaConta(cobs, ls, 'repasse')).toEqual({ devido: 300.3, pago: 50.15, saldo: 250.15, aguardando: 30 })
    expect(totalPago(ls, 'repasse')).toBe(50.15)
    expect(totalPago(ls, 'comissao')).toBe(1000)
  })

  it('pago a mais dá saldo negativo (crédito)', () => {
    const s = saldoDaConta([cob('ag:1', '2026-12-01', 100)], [lanc({ conta: 'comissao', valor: 120 })], 'comissao')
    expect(s.saldo).toBe(-20)
  })
})

// ── Baixa dos exames ────────────────────────────────────────────────────────

describe('diferencaBaixas', () => {
  it('marca quitados ainda não confirmados e desmarca só o que o extrato marcou', () => {
    const r = diferencaBaixas([
      { agendamento_id: 1, confirmado: false, via_extrato: false }, // quitado → marcar
      { agendamento_id: 2, confirmado: true,  via_extrato: true },  // quitado e já marcado → nada
      { agendamento_id: 3, confirmado: true,  via_extrato: true },  // não quitado → desmarcar
      { agendamento_id: 4, confirmado: true,  via_extrato: false }, // fora do extrato → nunca desmarca
      { agendamento_id: 5, confirmado: false, via_extrato: false }, // não quitado → nada
      { agendamento_id: 6, confirmado: true,  via_extrato: false }, // quitado mas confirmado por fora → nada
    ], new Set(['ag:1', 'ag:2', 'ag:6']))
    expect(r).toEqual({ marcar: [1], desmarcar: [3] })
  })
})

describe('exameEntraNaConta', () => {
  it('confirmado fora do extrato não entra; o resto entra', () => {
    expect(exameEntraNaConta({ confirmado: true, via_extrato: false })).toBe(false)
    expect(exameEntraNaConta({ confirmado: true, via_extrato: true })).toBe(true)
    expect(exameEntraNaConta({ confirmado: false, via_extrato: false })).toBe(true)
  })
})

// ── Aluguel ─────────────────────────────────────────────────────────────────

describe('competenciasAluguel', () => {
  it('do primeiro contrato até o mês de hoje, inclusive; vencimento no último dia quando dia é nulo', () => {
    const r = competenciasAluguel([contrato({ id: 1, vigencia_inicio: '2026-10-01' })], HOJE)
    expect(r).toEqual([
      { competencia: '2026-10', valor: 1500, vencimento: '2026-10-31', contrato_id: 1 },
      { competencia: '2026-11', valor: 1500, vencimento: '2026-11-30', contrato_id: 1 },
      { competencia: '2026-12', valor: 1500, vencimento: '2026-12-31', contrato_id: 1 },
    ])
  })

  it('mês de hoje entra mesmo no primeiro dia', () => {
    expect(competenciasAluguel([contrato({ vigencia_inicio: '2026-12-01' })], '2026-12-01').map(c => c.competencia)).toEqual(['2026-12'])
  })

  it('reajuste no meio: cada mês usa o contrato vigente mais recente', () => {
    const r = competenciasAluguel([
      contrato({ id: 2, valor: 1800, vigencia_inicio: '2026-11-01', dia_vencimento: 10 }),
      contrato({ id: 1, valor: 1500, vigencia_inicio: '2026-09-01', dia_vencimento: 5 }),
    ], HOJE)
    expect(r.map(c => [c.competencia, c.valor, c.vencimento, c.contrato_id])).toEqual([
      ['2026-09', 1500, '2026-09-05', 1],
      ['2026-10', 1500, '2026-10-05', 1],
      ['2026-11', 1800, '2026-11-10', 2],
      ['2026-12', 1800, '2026-12-10', 2],
    ])
  })

  it('dia de vencimento 31 cai no último dia de fevereiro (inclusive bissexto)', () => {
    const r = competenciasAluguel([contrato({ dia_vencimento: 31, vigencia_inicio: '2027-01-01' })], '2027-03-02')
    expect(r.map(c => c.vencimento)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
    const b = competenciasAluguel([contrato({ dia_vencimento: 31, vigencia_inicio: '2028-02-01' })], '2028-02-10')
    expect(b[0].vencimento).toBe('2028-02-29')
  })

  it('contrato removido não cobra', () => {
    expect(competenciasAluguel([contrato({ removido_em: '2026-12-02T10:00:00Z' })], HOJE)).toEqual([])
    const r = competenciasAluguel([
      contrato({ id: 1, valor: 1500, vigencia_inicio: '2026-10-01' }),
      contrato({ id: 2, valor: 9999, vigencia_inicio: '2026-11-01', removido_em: '2026-11-03' }),
    ], HOJE)
    expect(r.map(c => c.valor)).toEqual([1500, 1500, 1500])
  })

  it('contrato futuro não cobra (nem antes, nem no mês de hoje)', () => {
    expect(competenciasAluguel([contrato({ vigencia_inicio: '2027-01-01' })], HOJE)).toEqual([])
    const r = competenciasAluguel([
      contrato({ id: 1, valor: 1500, vigencia_inicio: '2026-11-01' }),
      contrato({ id: 2, valor: 2000, vigencia_inicio: '2027-01-01' }),
    ], HOJE)
    expect(r.map(c => [c.competencia, c.valor])).toEqual([['2026-11', 1500], ['2026-12', 1500]])
  })

  it('vira o ano', () => {
    const r = competenciasAluguel([contrato({ vigencia_inicio: '2026-12-01' })], '2027-01-15')
    expect(r.map(c => c.competencia)).toEqual(['2026-12', '2027-01'])
  })
})

describe('cobrancasDeAluguel', () => {
  it('uma cobrança por mês, no dia 1', () => {
    expect(cobrancasDeAluguel([{ competencia: '2026-12', valor: 1500, vencimento: '2026-12-31', contrato_id: 1 }])).toEqual([
      { chave: 'aluguel:2026-12', data: '2026-12-01', valor: 1500, descricao: 'Aluguel 12/2026', competencia: '2026-12' },
    ])
  })
})

describe('situacaoAluguel', () => {
  it('cenário real: R$ 1.500 desde dez/2026, R$ 500 pagos antes do sistema → dezembro parcial, falta 1.000', () => {
    const s = situacaoAluguel(
      [contrato({ id: 1, valor: 1500, vigencia_inicio: '2026-12-01' })],
      [lanc({ conta: 'aluguel', tipo: 'pagamento_anterior', forma: null, valor: 500, data: '2026-12-05', observacao: 'Pago antes do sistema' })],
      HOJE,
    )
    expect(s.meses).toHaveLength(1)
    expect(s.meses[0]).toMatchObject({ competencia: '2026-12', valor: 1500, pago: 500, falta: 1000, situacao: 'parcial', vencido: false })
    expect(s.saldo).toEqual({ devido: 1500, pago: 500, saldo: 1000, aguardando: 0 })
    expect(s.credito).toBe(0)
    expect(s.semana).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' })
    expect(s.pagoNaSemana).toBe(0)
  })

  it('pagamentos semanais abatem o mês mais antigo; aguardando e cancelado não contam', () => {
    const c = [contrato({ valor: 1500, vigencia_inicio: '2026-11-01', dia_vencimento: 10 })]
    const ls = [
      lanc({ valor: 400, data: '2026-11-02' }),
      lanc({ valor: 400, data: '2026-11-09' }),
      lanc({ valor: 400, data: '2026-11-16' }),
      lanc({ valor: 400, data: '2026-11-23' }),
      lanc({ valor: 500, data: '2026-12-07' }),
      lanc({ valor: 500, data: '2026-12-14' }),
      lanc({ valor: 300, data: '2026-12-14', forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null }),
      lanc({ valor: 700, data: '2026-12-14', cancelado_em: '2026-12-14T12:00:00Z' }),
      lanc({ conta: 'repasse', valor: 5000, data: '2026-12-14' }),
    ]
    const s = situacaoAluguel(c, ls, HOJE)
    expect(s.meses.map(m => [m.competencia, m.pago, m.falta, m.situacao, m.vencido])).toEqual([
      ['2026-11', 1500, 0, 'quitado', false],
      ['2026-12', 1100, 400, 'parcial', true], // venceu dia 10
    ])
    expect(s.pagoNaSemana).toBe(500)
    expect(s.saldo).toEqual({ devido: 3000, pago: 2600, saldo: 400, aguardando: 300 })
    expect(s.credito).toBe(0)
  })

  it('excesso vira crédito e quita o mês seguinte quando ele chega', () => {
    const c = [contrato({ valor: 1500, vigencia_inicio: '2026-12-01' })]
    const ls = [lanc({ valor: 1500, data: '2026-12-10' }), lanc({ valor: 1500, data: '2026-12-18' })]
    const dez = situacaoAluguel(c, ls, '2026-12-20')
    expect(dez.meses.map(m => m.situacao)).toEqual(['quitado'])
    expect(dez.credito).toBe(1500)
    expect(dez.saldo.saldo).toBe(-1500)
    expect(dez.pagoNaSemana).toBe(1500) // 18/12 está na semana 14–20/12

    const jan = situacaoAluguel(c, ls, '2027-01-05')
    expect(jan.meses.map(m => [m.competencia, m.situacao, m.falta])).toEqual([['2026-12', 'quitado', 0], ['2027-01', 'quitado', 0]])
    expect(jan.credito).toBe(0)
    expect(jan.pagoNaSemana).toBe(0)
  })

  it('mês sem pagamento fica em aberto e vencido depois do vencimento', () => {
    const s = situacaoAluguel([contrato({ valor: 1000, vigencia_inicio: '2026-11-01' })], [], HOJE)
    expect(s.meses.map(m => [m.competencia, m.situacao, m.vencido])).toEqual([
      ['2026-11', 'em_aberto', true],
      ['2026-12', 'em_aberto', false],
    ])
  })

  it('pagoNaSemana vai de segunda a domingo', () => {
    const c = [contrato({ valor: 5000, vigencia_inicio: '2026-12-01' })]
    const ls = [
      lanc({ valor: 1, data: '2026-12-13' }), // domingo anterior: fora
      lanc({ valor: 10, data: '2026-12-14' }), // segunda
      lanc({ valor: 100, data: '2026-12-20' }), // domingo
    ]
    expect(situacaoAluguel(c, ls, '2026-12-17').pagoNaSemana).toBe(110)
    expect(situacaoAluguel(c, ls, '2026-12-20').pagoNaSemana).toBe(110)
    expect(situacaoAluguel(c, ls, '2026-12-13').pagoNaSemana).toBe(1)
  })

  it('saldo inicial de aluguel entra antes do mês do contrato no mesmo dia', () => {
    const c = [contrato({ valor: 1500, vigencia_inicio: '2026-12-01' })]
    const ls = [
      lanc({ tipo: 'saldo_inicial', forma: null, valor: 1500, data: '2026-12-01', observacao: 'Aluguel de novembro em aberto' }),
      lanc({ valor: 1500, data: '2026-12-10' }),
    ]
    const s = situacaoAluguel(c, ls, HOJE)
    expect(s.meses[0]).toMatchObject({ competencia: '2026-12', pago: 0, falta: 1500, situacao: 'em_aberto' })
    expect(s.saldo.saldo).toBe(1500)
  })
})

// ── Extrato ─────────────────────────────────────────────────────────────────

describe('extratoDaConta', () => {
  const cobs = [
    cob('ag:1', '2026-11-20', 200, { agendamento_id: 1 }),
    cob('ag:2', '2026-12-05', 150, { agendamento_id: 2 }),
    cob('ag:3', '2026-12-10', 100, { agendamento_id: 3 }),
    cob('ag:4', '2027-01-02', 999, { agendamento_id: 4 }),
  ]
  const ls = [
    lanc({ id: 501, conta: 'repasse', valor: 50, data: '2026-11-25' }),
    lanc({ id: 502, conta: 'repasse', valor: 120, data: '2026-12-05', observacao: ' semana 1 ' }),
    lanc({ id: 503, conta: 'repasse', valor: 80, data: '2026-12-08', forma: 'dinheiro', status: 'aguardando_assinatura', comprovante_arquivo: null }),
    lanc({ id: 504, conta: 'repasse', valor: 70, data: '2026-12-09', cancelado_em: '2026-12-09T15:00:00Z' }),
    lanc({ id: 505, conta: 'repasse', tipo: 'pagamento_anterior', forma: null, valor: 30, data: '2026-12-12', observacao: 'acerto' }),
    lanc({ id: 506, conta: 'comissao', valor: 1000, data: '2026-12-06' }),
    lanc({ id: 507, conta: 'repasse', tipo: 'saldo_inicial', forma: null, valor: 777, data: '2026-12-06', observacao: 'x' }),
    lanc({ id: 508, conta: 'repasse', valor: 40, data: '2027-01-03' }),
  ]
  const ex = extratoDaConta(cobs, ls, 'repasse', { inicio: '2026-12-01', fim: '2026-12-31' })

  it('saldo anterior soma tudo antes do início', () => {
    expect(ex.saldoAnterior).toBe(150) // 200 − 50
  })

  it('lista o período em ordem, cobrança antes de pagamento no mesmo dia', () => {
    expect(ex.linhas.map(l => [l.data, l.tipo, l.valor, l.saldo, l.chave])).toEqual([
      ['2026-12-05', 'cobranca', 150, 300, 'ag:2'],
      ['2026-12-05', 'pagamento', 120, 180, 'lanc:502'],
      ['2026-12-08', 'aguardando', 80, 180, 'lanc:503'],
      ['2026-12-09', 'cancelado', 70, 180, 'lanc:504'],
      ['2026-12-10', 'cobranca', 100, 280, 'ag:3'],
      ['2026-12-12', 'pagamento', 30, 250, 'lanc:505'],
    ])
    expect(ex.saldoFinal).toBe(250)
  })

  it('descrições e vínculos', () => {
    expect(ex.linhas[0].agendamento_id).toBe(2)
    expect(ex.linhas[1]).toMatchObject({ descricao: 'Pagamento PIX — semana 1', lancamento_id: 502 })
    expect(ex.linhas[2].descricao).toBe('Pagamento em dinheiro')
    expect(ex.linhas[5].descricao).toBe('Pagamento anterior ao sistema — acerto')
  })

  it('o que vem depois do fim fica de fora, inclusive do saldo final', () => {
    expect(ex.linhas.some(l => l.data > '2026-12-31')).toBe(false)
  })

  it('período sem nada antes: saldo anterior zero', () => {
    const e = extratoDaConta(cobs, ls, 'repasse', { inicio: '2026-11-01', fim: '2026-11-30' })
    expect(e.saldoAnterior).toBe(0)
    expect(e.linhas.map(l => l.saldo)).toEqual([200, 150])
    expect(e.saldoFinal).toBe(150)
  })

  it('centavos no saldo corrido sem erro de ponto flutuante', () => {
    const e = extratoDaConta(
      [cob('ag:1', '2026-12-01', 0.1), cob('ag:2', '2026-12-01', 0.2)],
      [lanc({ conta: 'repasse', valor: 0.3, data: '2026-12-02' })],
      'repasse', { inicio: '2026-12-01', fim: '2026-12-31' },
    )
    expect(e.linhas.map(l => l.saldo)).toEqual([0.1, 0.3, 0])
    expect(e.saldoFinal).toBe(0)
  })
  it('saldo inicial cancelado aparece como cancelado, sem mexer no saldo (16.9)', () => {
    const cancelado = lanc({
      id: 601, conta: 'aluguel', tipo: 'saldo_inicial', forma: null, valor: 500, data: '2026-12-03',
      observacao: 'Planilha antiga', comprovante_arquivo: null, cancelado_em: '2026-12-04T10:00:00Z',
    })
    const ativo = lanc({
      id: 602, conta: 'aluguel', tipo: 'saldo_inicial', forma: null, valor: 200, data: '2026-12-03',
      observacao: 'Acerto', comprovante_arquivo: null,
    })
    const ls2 = [cancelado, ativo]
    const e = extratoDaConta(cobrancasDeSaldoInicial(ls2, 'aluguel'), ls2, 'aluguel', { inicio: '2026-12-01', fim: '2026-12-31' })
    expect(e.linhas.map(l => [l.tipo, l.valor, l.saldo, l.chave])).toEqual([
      ['cobranca', 200, 200, 'saldo:602'],
      ['cancelado', 500, 200, 'lanc:601'],
    ])
    expect(e.linhas[1]).toMatchObject({ descricao: 'Saldo inicial — Planilha antiga', lancamento_id: 601 })
    expect(e.saldoFinal).toBe(200)
  })

  it('saldo inicial cancelado de outra conta não aparece', () => {
    const outro = lanc({ conta: 'comissao', tipo: 'saldo_inicial', forma: null, valor: 10, observacao: 'x', cancelado_em: '2026-12-02T00:00:00Z' })
    expect(extratoDaConta([], [outro], 'aluguel', { inicio: '2026-12-01', fim: '2026-12-31' }).linhas).toEqual([])
  })
})

describe('semanaDe', () => {
  it('segunda a domingo', () => {
    expect(semanaDe('2026-12-14')).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' }) // segunda
    expect(semanaDe('2026-12-17')).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' })
    expect(semanaDe('2026-12-20')).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' }) // domingo
  })
  it('atravessa mês e ano', () => {
    expect(semanaDe('2026-12-31')).toEqual({ inicio: '2026-12-28', fim: '2027-01-03' })
    expect(semanaDe('2027-01-03')).toEqual({ inicio: '2026-12-28', fim: '2027-01-03' })
  })
})

describe('SENTIDO_CONTA', () => {
  it('repasse é da clínica para a BioPet; comissão e aluguel o contrário', () => {
    expect(SENTIDO_CONTA).toEqual({ repasse: 'clinica_para_biopet', comissao: 'biopet_para_clinica', aluguel: 'biopet_para_clinica' })
  })
})
