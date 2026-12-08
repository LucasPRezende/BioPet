import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import {
  podeCobrar, destinatarioCobranca, mensagemCobranca, formaPagamentoMp, pedidoIdDaReferencia,
  referenciaPedidoLab, valorDivergente,
} from '../lab-cobranca'
import { resumirExames } from '../lab-pagar-db'
import { validarCamposExame, enriquecerExame } from '../labs-catalogo'
import { colunaFaltando } from '../lab-tubos-db'
import { podeDesfazerPagamento } from '../lab-pedidos-db'
import { htmlEtiquetasTubo } from '../etiqueta-tubo-html'
import type { EtiquetaTubo } from '../lab-tubos'

describe('podeCobrar', () => {
  const base = { status: 'confirmado', forma_cobranca: 'na_hora', status_pagamento: 'pendente', valor_total: 50 }
  it('pedido na hora, pendente e com valor pode', () => expect(podeCobrar(base).ok).toBe(true))
  it.each([
    [{ status: 'cancelado' }, 'Pedido cancelado.'],
    [{ forma_cobranca: 'fatura' }, 'Pedido de fatura: a cobrança vai pela fatura.'],
    [{ status_pagamento: 'pago' }, 'Pedido não está pendente de pagamento.'],
    [{ valor_total: 0 }, 'Pedido sem valor a cobrar.'],
  ])('%o → recusa', (over, motivo) => {
    expect(podeCobrar({ ...base, ...over })).toEqual({ ok: false, motivo })
  })
})

describe('destinatarioCobranca', () => {
  const quem = {
    tutor: { nome: 'Ana', telefone: '(21) 99999-1111' },
    clinica: { nome: 'Clínica X', telefone: '21 3333-4444' },
    vet: { nome: 'Dr. Paulo', whatsapp: '+55 21 98888-7777' },
  }
  it('preço de cliente → tutor', () => {
    expect(destinatarioCobranca({ tipo_cobranca: 'cliente', clinica_id: null, vet_id: null }, quem))
      .toEqual({ ok: true, destinatario: { tipo: 'tutor', nome: 'Ana', telefone: '21999991111' } })
  })
  it('parceiro com clínica → clínica; só vet → WhatsApp do vet', () => {
    expect(destinatarioCobranca({ tipo_cobranca: 'parceiro', clinica_id: 4, vet_id: 8 }, quem))
      .toMatchObject({ ok: true, destinatario: { tipo: 'clinica', telefone: '2133334444' } })
    expect(destinatarioCobranca({ tipo_cobranca: 'parceiro', clinica_id: null, vet_id: 8 }, quem))
      .toMatchObject({ ok: true, destinatario: { tipo: 'vet', telefone: '5521988887777' } })
  })
  it('sem telefone válido → motivo para a tela', () => {
    expect(destinatarioCobranca({ tipo_cobranca: 'cliente', clinica_id: null, vet_id: null }, { tutor: { nome: 'Ana', telefone: '123' } }))
      .toEqual({ ok: false, motivo: 'Tutor sem telefone cadastrado.' })
    expect(destinatarioCobranca({ tipo_cobranca: 'parceiro', clinica_id: null, vet_id: 8 }, { vet: { nome: 'Dr', whatsapp: null } }))
      .toEqual({ ok: false, motivo: 'Veterinário sem WhatsApp cadastrado.' })
  })
})

describe('mensagemCobranca', () => {
  it('saúda pelo primeiro nome, lista exames, total e link', () => {
    const m = mensagemCobranca({
      destinatario: { tipo: 'tutor', nome: 'Ana Maria Souza', telefone: '21999991111' },
      pedidoId: 16, pet: 'Rex', exames: ['Hemograma', 'ALT'], valor: 45.5, link: 'https://mp/x',
    })
    expect(m).toMatch(/^Olá, Ana!/)
    expect(m).toContain('pedido #16')
    expect(m).toContain('• Hemograma\n• ALT')
    expect(m).toMatch(/Total: R\$\s45,50/)
    expect(m).toContain('https://mp/x')
  })
})

describe('referência e pagamento do MP', () => {
  it('referência ida e volta; agendamento não é pedido de lab', () => {
    expect(referenciaPedidoLab(16)).toBe('biopet-pedidolab-16')
    expect(pedidoIdDaReferencia('biopet-pedidolab-16')).toBe(16)
    expect(pedidoIdDaReferencia('biopet-agendamento-16')).toBeNull()
    expect(pedidoIdDaReferencia('biopet-pedidolab-abc')).toBeNull()
    expect(pedidoIdDaReferencia(null)).toBeNull()
  })
  it('forma de pagamento', () => {
    expect(formaPagamentoMp({ payment_method_id: 'pix' })).toBe('pix')
    expect(formaPagamentoMp({ payment_type_id: 'credit_card' })).toBe('cartao_credito')
    expect(formaPagamentoMp({ payment_type_id: 'debit_card' })).toBe('cartao_debito')
  })
  it('divergência com tolerância de 1 centavo', () => {
    expect(valorDivergente(59.995, 60)).toBe(false)
    expect(valorDivergente(50, 60)).toBe(true)
  })
})

describe('desfazer pagamento', () => {
  it('pago pelo Mercado Pago não se desfaz pelo sistema', () => {
    expect(podeDesfazerPagamento({ forma_cobranca: 'na_hora', status_pagamento: 'pago', fatura_id: null, mp_payment_id: '9' }))
      .toEqual({ ok: false, motivo: 'Pago pelo Mercado Pago: o estorno é feito no painel do Mercado Pago.' })
    expect(podeDesfazerPagamento({ forma_cobranca: 'na_hora', status_pagamento: 'pago', fatura_id: null, mp_payment_id: null }).ok).toBe(true)
  })
})

describe('pagar labs: exames feitos', () => {
  it('junta os iguais, soma o custo e ordena pelos mais feitos', () => {
    expect(resumirExames([
      { nome: 'ALT', custo_snapshot: '11.00' },
      { nome: 'Hemograma', custo_snapshot: 20 },
      { nome: 'Hemograma', custo_snapshot: 20 },
      { nome: null, custo_snapshot: 5 },
    ])).toEqual([
      { nome: 'Hemograma', qtd: 2, custo_total: 40 },
      { nome: 'ALT', qtd: 1, custo_total: 11 },
      { nome: 'Exame sem nome', qtd: 1, custo_total: 5 },
    ])
  })
})

describe('catálogo: tubo do exame', () => {
  it('aceita lista de tubos válida (sem repetir) ou null para voltar ao automático', () => {
    expect(validarCamposExame({ tubos: ['edta', 'soro', 'edta'] }, false)).toEqual({ valores: { tubos: ['edta', 'soro'] } })
    expect(validarCamposExame({ tubos: null }, false)).toEqual({ valores: { tubos: null } })
    expect(validarCamposExame({ tubos: [] }, false)).toEqual({ valores: { tubos: null } })
    expect(validarCamposExame({ tubos: ['roxo'] }, false)).toEqual({ erro: 'Tubo inválido.' })
    expect(validarCamposExame({ tubos: 'edta' }, false)).toEqual({ erro: 'Tubo inválido.' })
  })

  it('exame do catálogo vem com a sugestão de tubo', () => {
    const e = enriquecerExame(
      { id: 1, laboratorio_id: 3, nome: 'Coagulograma', categoria: 'HEMATOLOGIA', custo: 80, preco_cliente: null, preco_parceiro: null, sob_consulta: false },
      { id: 3, margem_cliente_pct: 50, margem_parceiro_pct: 30 },
    )
    expect(e.tubo_sugerido).toEqual({ tubos: ['citrato'], origem: 'nome' })
  })

  it('reconhece a coluna tubos ausente (v60 não rodada) na leitura e na gravação', () => {
    expect(colunaFaltando({ code: '42703', message: 'column lab_exames.tubos does not exist' })).toBe(true)
    expect(colunaFaltando({ code: 'PGRST204', message: "Could not find the 'tubos' column of 'lab_exames' in the schema cache" })).toBe(true)
    expect(colunaFaltando({ code: '42703', message: 'column lab_exames.outra does not exist' })).toBe(false)
    expect(colunaFaltando(null)).toBe(false)
  })
})

describe('HTML das etiquetas', () => {
  const et = (n: number, over: Partial<EtiquetaTubo> = {}): EtiquetaTubo => ({
    pedidoId: 16, lab: 'Labocani', tubo: 'Tubo roxo (EDTA)', amostra: null, numero: n, total: 9,
    pet: 'Rex', especie: 'Cão', tutor: 'Ana', data: '08/12/2026', exames: ['Hemograma'], ...over,
  })

  it('7 faixas por folha, linha de corte antes de cada uma e depois da última', () => {
    const html = htmlEtiquetasTubo(Array.from({ length: 9 }, (_, i) => et(i + 1)))
    expect(html.match(/class="folha"/g)).toHaveLength(2)
    expect(html.match(/class="etiqueta"/g)).toHaveLength(9)
    expect(html.match(/class="corte"/g)).toHaveLength(9 + 2)
    expect(html).toContain('LABOCANI')
    expect(html).toContain('Pedido #16 · 1/9')
    expect(html).toContain('size: 100mm 150mm')
  })

  it('mostra a amostra e escapa HTML', () => {
    const html = htmlEtiquetasTubo([et(1, { amostra: 'T0H', pet: '<b>Rex</b>' })])
    expect(html).toContain('Amostra T0H')
    expect(html).toContain('&lt;b&gt;Rex&lt;/b&gt;')
    expect(html).not.toContain('<b>Rex</b>')
  })
})
