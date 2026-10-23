import { describe, it, expect } from 'vitest'
import {
  precoExame,
  precoBioquimica,
  descontoEfetivo,
  valorLiquido,
  totalAgendamento,
  formaEfetiva,
  contextoClinica,
  fromComissao,
  type PrecoExame,
} from '@/lib/pricing'

// Regras 4.2–4.7 de docs/REGRAS_DE_NEGOCIO.md

const ultra: PrecoExame = {
  varia_por_horario: true,
  valor_pix: 180, valor_cartao: 190,
  valor_especial_pix: 240, valor_especial_cartao: 250,
}

describe('precoExame', () => {
  it('exame que não varia por horário cobra o comercial mesmo em horário especial', () => {
    const p = { ...ultra, varia_por_horario: false }
    expect(precoExame(p, { forma: 'pix', especial: true })).toBe(180)
    expect(precoExame(p, { forma: 'cartao', especial: true })).toBe(190)
  })

  it('cartão sem preço próprio cai para o PIX (exame que não varia)', () => {
    const p = { ...ultra, varia_por_horario: false, valor_cartao: null }
    expect(precoExame(p, { forma: 'cartao', especial: false })).toBe(180)
  })

  it('exame que varia por horário cobra o especial fora do comercial', () => {
    expect(precoExame(ultra, { forma: 'pix', especial: true })).toBe(240)
    expect(precoExame(ultra, { forma: 'cartao', especial: true })).toBe(250)
  })

  it('exame que varia por horário cobra o comercial dentro do comercial', () => {
    expect(precoExame(ultra, { forma: 'pix', especial: false })).toBe(180)
    expect(precoExame(ultra, { forma: 'cartao', especial: false })).toBe(190)
  })

  it('sem preço especial cadastrado, cai para o comercial', () => {
    const p = { ...ultra, valor_especial_pix: null, valor_especial_cartao: null }
    expect(precoExame(p, { forma: 'pix', especial: true })).toBe(180)
    expect(precoExame(p, { forma: 'cartao', especial: true })).toBe(190)
  })

  it('sem preço nenhum dá 0, nunca NaN', () => {
    const vazio: PrecoExame = {
      varia_por_horario: true, valor_pix: null, valor_cartao: null,
      valor_especial_pix: null, valor_especial_cartao: null,
    }
    expect(precoExame(vazio, { forma: 'pix', especial: true })).toBe(0)
    expect(precoExame(vazio, { forma: 'cartao', especial: false })).toBe(0)
  })
})

describe('fromComissao', () => {
  it('mapeia as colunas de comissoes_exame para o formato de preço', () => {
    expect(fromComissao({
      varia_por_horario: true,
      preco_pix_comercial: 1, preco_cartao_comercial: 2,
      preco_pix_fora_horario: 3, preco_cartao_fora_horario: 4,
    })).toEqual({
      varia_por_horario: true, valor_pix: 1, valor_cartao: 2,
      valor_especial_pix: 3, valor_especial_cartao: 4,
    })
  })
})

describe('precoBioquimica', () => {
  const subs = [{ valor_pix: 30, valor_cartao: 35 }, { valor_pix: 25, valor_cartao: 28 }]
  it('soma os sub-exames pela forma de pagamento', () => {
    expect(precoBioquimica(subs, 'pix')).toBe(55)
    expect(precoBioquimica(subs, 'cartao')).toBe(63)
  })
  it('sem sub-exames dá 0', () => {
    expect(precoBioquimica([], 'pix')).toBe(0)
  })
})

describe('desconto e total', () => {
  it('desconto fica entre 0 e o valor do exame', () => {
    expect(descontoEfetivo(100, 30)).toBe(30)
    expect(descontoEfetivo(100, 150)).toBe(100)
    expect(descontoEfetivo(100, -20)).toBe(0)
    expect(descontoEfetivo(100)).toBe(0)
  })

  it('valor líquido nunca é negativo', () => {
    expect(valorLiquido(100, 30)).toBe(70)
    expect(valorLiquido(100, 500)).toBe(0)
  })

  it('total do agendamento soma os líquidos de cada exame', () => {
    expect(totalAgendamento([{ bruto: 180, desconto: 20 }, { bruto: 55 }, { bruto: 10, desconto: 99 }])).toBe(215)
  })
})

describe('forma de pagamento efetiva', () => {
  it('pagamento pela clínica é sempre PIX', () => {
    expect(formaEfetiva('clinica', 'cartao')).toBe('pix')
  })
  it('tutor no cartão paga preço de cartão; o resto é PIX', () => {
    expect(formaEfetiva('tutor', 'cartao')).toBe('cartao')
    expect(formaEfetiva('tutor', 'Cartao_credito')).toBe('cartao')
    expect(formaEfetiva('tutor', 'pix')).toBe('pix')
    expect(formaEfetiva('tutor', null)).toBe('pix')
    expect(formaEfetiva(null, 'a confirmar')).toBe('pix')
  })
  it('contexto da clínica: PIX e sem desconto', () => {
    expect(contextoClinica()).toEqual({ forma: 'pix', permiteDesconto: false })
  })
})
