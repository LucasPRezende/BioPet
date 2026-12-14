// PDFs do Financeiro das clínicas (sem puppeteer: testa o HTML montado).
//  - Recibo de pagamento em dinheiro: imprimir, assinar pelos dois lados e anexar.
//  - Fechamento mensal da clínica: extrato por conta para a clínica conferir.
import { describe, it, expect } from 'vitest'
import {
  montarHtmlReciboDinheiro,
  dataBR,
  dataHoraEmissao,
  type ReciboDinheiroData,
} from '@/lib/generate-recibo-dinheiro-pdf'
import {
  montarHtmlFechamentoClinica,
  competenciaPorExtenso,
  type FechamentoClinicaData,
  type FechamentoContaData,
} from '@/lib/generate-fechamento-clinica-pdf'

const XSS = '<script>alert(1)</script>'

function recibo(p: Partial<ReciboDinheiroData> = {}): ReciboDinheiroData {
  return {
    lancamento_id: 321,
    clinica_nome: 'Clínica Exemplo',
    conta: 'repasse',
    valor: 1250.5,
    data: '2026-12-01',
    pagador: 'Clínica Exemplo',
    recebedor: 'BioPet Medicina Veterinária',
    observacao: null,
    emitido_em: '2026-12-14T13:05:00.000Z',
    ...p,
  }
}

/** Texto visível aproximado (sem tags e com espaços normalizados). */
function texto(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
}

describe('recibo de pagamento em dinheiro', () => {
  it('traz título, número do lançamento, valor e valor por extenso', () => {
    const html = montarHtmlReciboDinheiro(recibo())
    const t = texto(html)
    expect(t).toContain('Recibo de pagamento em dinheiro')
    expect(t).toContain('Lançamento nº 321')
    expect(t).toMatch(/R\$\s1\.250,50/)
    expect(t).toContain('mil duzentos e cinquenta reais e cinquenta centavos')
    expect(t).toContain('Recebi(emos) de Clínica Exemplo a quantia de')
  })

  it('data do pagamento em dd/mm/aaaa sem deslocar o dia por fuso', () => {
    expect(texto(montarHtmlReciboDinheiro(recibo({ data: '2026-12-01' })))).toContain('em 01/12/2026')
    expect(dataBR('2026-01-31')).toBe('31/01/2026')
  })

  it('descrição muda conforme a conta', () => {
    expect(texto(montarHtmlReciboDinheiro(recibo({ conta: 'repasse' })))).toContain('referente a repasse de exames')
    expect(texto(montarHtmlReciboDinheiro(recibo({ conta: 'comissao' })))).toContain('referente a comissão de exames')
    expect(texto(montarHtmlReciboDinheiro(recibo({ conta: 'aluguel' })))).toContain('referente a aluguel do espaço')
  })

  it('duas assinaturas: BioPet e clínica com nome legível e data', () => {
    const html = montarHtmlReciboDinheiro(recibo())
    const biopet = html.match(/data-assinatura="biopet">([\s\S]*?)<\/div>\s*<\/div>/)?.[1] ?? ''
    const clinica = html.match(/data-assinatura="clinica">([\s\S]*?)<\/div>\s*<\/div>/)?.[1] ?? ''
    expect(biopet).toContain('Pela BioPet Medicina Veterinária')
    expect(biopet).toContain('Data: ___/___/______')
    expect(clinica).toContain('Pela clínica Clínica Exemplo')
    expect(clinica).toContain('Nome legível:')
    expect(clinica).toContain('Data: ___/___/______')
  })

  it('rodapé avisa que só vale assinado e anexado, com a emissão no horário de Brasília', () => {
    const t = texto(montarHtmlReciboDinheiro(recibo()))
    expect(t).toContain('Este recibo só vale no sistema depois de assinado e anexado.')
    expect(t).toContain('Emitido em 14/12/2026 às 10:05')
    expect(dataHoraEmissao('2026-12-15T01:30:00Z')).toBe('14/12/2026 às 22:30')
  })

  it('observação aparece só quando existe', () => {
    expect(montarHtmlReciboDinheiro(recibo())).not.toContain('data-campo="observacao"')
    expect(texto(montarHtmlReciboDinheiro(recibo({ observacao: 'Pago na recepção' })))).toContain('Pago na recepção')
  })

  it('escapa texto vindo de dados (nada de HTML injetado)', () => {
    const html = montarHtmlReciboDinheiro(recibo({
      clinica_nome: XSS, pagador: XSS, recebedor: XSS, observacao: XSS,
    }))
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})

// ── Fechamento mensal ───────────────────────────────────────────────────────

function contaRepasse(p: Partial<FechamentoContaData> = {}): FechamentoContaData {
  return {
    conta: 'repasse',
    titulo: 'Repasse dos exames',
    sentido: 'Clínica deve à BioPet',
    saldoAnterior: 100,
    linhas: [
      { data: '2026-12-02', descricao: 'Ultrassom — Pet Teste', tipo: 'cobranca', valor: 200, saldo: 300 },
      { data: '2026-12-05', descricao: 'Pagamento PIX', tipo: 'pagamento', valor: 150, saldo: 150 },
      { data: '2026-12-08', descricao: 'Pagamento em dinheiro', tipo: 'aguardando', valor: 777.77, saldo: 150 },
      { data: '2026-12-09', descricao: 'Pagamento lançado errado', tipo: 'cancelado', valor: 888.88, saldo: 150 },
    ],
    saldoFinal: 150,
    ...p,
  }
}

function fechamento(p: Partial<FechamentoClinicaData> = {}): FechamentoClinicaData {
  return {
    clinica_nome: 'Clínica Exemplo',
    competencia: '2026-12',
    contas: [
      contaRepasse(),
      {
        conta: 'comissao', titulo: 'Comissões', sentido: 'BioPet deve à clínica',
        saldoAnterior: 0, linhas: [], saldoFinal: 0,
      },
      {
        conta: 'aluguel', titulo: 'Aluguel', sentido: 'BioPet deve à clínica',
        saldoAnterior: 0,
        linhas: [{ data: '2026-12-01', descricao: 'Aluguel 12/2026', tipo: 'cobranca', valor: 1500, saldo: 1500 }],
        saldoFinal: 1500,
      },
    ],
    emitido_em: '2026-12-14T13:05:00.000Z',
    ...p,
  }
}

function linhaDoTipo(html: string, tipo: string): string {
  const m = html.match(new RegExp(`<tr[^>]*data-tipo="${tipo}"[^>]*>([\\s\\S]*?)</tr>`))
  if (!m) throw new Error(`linha ${tipo} não encontrada`)
  return m[0]
}

describe('fechamento mensal da clínica', () => {
  it('a linha "Emitido em" fica no mesmo bloco inquebrável das assinaturas (não sobra sozinha numa página)', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    const fim = html.match(/<section class="fim">([\s\S]*?)<\/section>\s*<\/article>/)?.[1] ?? ''
    expect(fim).toContain('data-assinatura="clinica"')
    expect(fim).toContain('data-assinatura="biopet"')
    expect(fim).toContain('Emitido em')
    expect(html).toMatch(/\.fim\{[^}]*break-inside:avoid/)
  })

  it('cabeçalho com clínica e competência por extenso', () => {
    const t = texto(montarHtmlFechamentoClinica(fechamento()))
    expect(t).toContain('Fechamento mensal')
    expect(t).toContain('Clínica Exemplo')
    expect(t).toContain('Dezembro de 2026')
    expect(competenciaPorExtenso('2026-03')).toBe('Março de 2026')
  })

  it('um bloco por conta, com título, sentido e saldo anterior', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    for (const c of ['repasse', 'comissao', 'aluguel']) expect(html).toContain(`data-conta="${c}"`)
    const t = texto(html)
    expect(t).toContain('Repasse dos exames Clínica deve à BioPet')
    expect(t).toContain('Comissões BioPet deve à clínica')
    expect(t).toMatch(/Saldo anterior\s+R\$\s100,00/)
    expect(t).toContain('Nenhum lançamento nesta competência.')
  })

  it('cobrança e pagamento caem cada um na sua coluna', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    const cob = linhaDoTipo(html, 'cobranca')
    expect(cob).toMatch(/data-col="cobranca">R\$\s200,00</)
    expect(cob).toMatch(/data-col="pagamento"><\/td>/)
    const pag = linhaDoTipo(html, 'pagamento')
    expect(pag).toMatch(/data-col="cobranca"><\/td>/)
    expect(pag).toMatch(/data-col="pagamento">R\$\s150,00</)
  })

  it('aguardando e cancelado aparecem marcados, sem saldo próprio', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    const ag = linhaDoTipo(html, 'aguardando')
    expect(ag).toContain('class="inativa aguardando"')
    expect(ag).toContain('(aguardando recibo assinado)')
    expect(ag).toMatch(/R\$\s777,77/)
    expect(ag).toContain('data-saldo="fora">—<')
    expect(ag).not.toContain('data-col="cobranca"')
    expect(ag).not.toContain('data-col="pagamento"')
    // valor do dinheiro aguardando fica na coluna Pagamento (não entre Cobrança e Pagamento)
    expect(ag).toMatch(/data-col-inativo="pagamento"><span class="valor-inativo">R\$\s777,77/)

    const can = linhaDoTipo(html, 'cancelado')
    expect(can).toContain('class="inativa cancelado"')
    expect(can).toContain('(cancelado)')
    expect(can).toContain('data-saldo="fora">—<')
  })

  it('saldo final destacado é o informado (aguardando/cancelado não entram)', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    const bloco = html.match(/data-conta="repasse"[\s\S]*?<\/section>/)?.[0] ?? ''
    expect(bloco).toContain('<tr class="final">')
    expect(bloco).toMatch(/Saldo final — Clínica deve à BioPet[\s\S]*?data-saldo-final>R\$\s150,00</)
    expect(bloco).not.toMatch(/R\$\s(?:927,77|1\.038,88|-738,88)/)
  })

  it('saldo negativo vira crédito e zero vira quitado', () => {
    const t = texto(montarHtmlFechamentoClinica(fechamento({
      contas: [
        contaRepasse({ saldoFinal: -40, linhas: [] }),
        { conta: 'comissao', titulo: 'Comissões', sentido: 'BioPet deve à clínica', saldoAnterior: 0, linhas: [], saldoFinal: 0 },
      ],
    })))
    expect(t).toContain('Saldo final — Crédito (pago a mais)')
    expect(t).toContain('Saldo final — Quitado')
  })

  it('resumo lista só as contas em aberto e avisa dos recibos pendentes', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    const resumo = texto(html.match(/data-bloco="resumo">[\s\S]*?<\/section>/)?.[0] ?? '')
    expect(resumo).toContain('Repasse dos exames')
    expect(resumo).toContain('Aluguel')
    expect(resumo).toMatch(/R\$\s1\.500,00/)
    expect(resumo).not.toContain('Comissões')
    expect(resumo).toContain('1 pagamento(s) em dinheiro aguarda o recibo assinado')

    const quitado = montarHtmlFechamentoClinica(fechamento({ contas: [contaRepasse({ saldoFinal: 0, linhas: [] })] }))
    expect(texto(quitado)).toContain('Nenhuma conta em aberto.')
  })

  it('duas assinaturas com nome legível e data', () => {
    const t = texto(montarHtmlFechamentoClinica(fechamento()))
    expect(t).toContain('Conferido e de acordo — pela clínica Clínica Exemplo')
    expect(t).toContain('Pela BioPet Medicina Veterinária')
    expect(t.match(/Nome legível:/g)).toHaveLength(2)
    expect(t.match(/Data: ___\/___\/______/g)).toHaveLength(2)
  })

  it('tabela não corta valor na impressão: largura fixa e valores sem quebra', () => {
    const html = montarHtmlFechamentoClinica(fechamento())
    expect(html).toContain('table-layout:fixed')
    expect(html).toMatch(/\.c-data, \.c-valor, \.c-saldo\{ white-space:nowrap; \}/)
    expect(html).toMatch(/\.c-desc\{ overflow-wrap:anywhere/)
    expect(html).not.toMatch(/overflow:\s*hidden/)
  })

  it('conta longa depois da primeira começa em página nova', () => {
    const muitas = Array.from({ length: 13 }, (_, i) => ({
      data: '2026-12-10', descricao: `Exame ${i}`, tipo: 'cobranca' as const, valor: 10, saldo: 10 * (i + 1),
    }))
    const html = montarHtmlFechamentoClinica(fechamento({
      contas: [contaRepasse({ linhas: muitas }), contaRepasse({ conta: 'aluguel', titulo: 'Aluguel', linhas: muitas })],
    }))
    expect(html).toContain('class="conta" data-conta="repasse"')
    expect(html).toContain('class="conta conta-longa" data-conta="aluguel"')
  })

  it('escapa texto vindo de dados', () => {
    const html = montarHtmlFechamentoClinica(fechamento({
      clinica_nome: XSS,
      contas: [contaRepasse({
        titulo: XSS, sentido: XSS,
        linhas: [{ data: '2026-12-02', descricao: XSS, tipo: 'cobranca', valor: 1, saldo: 1 }],
      })],
    }))
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})
