// Telas do Financeiro das clínicas (admin): regras de tela em funções puras
// (util.ts) e renderização dos componentes principais. Sem banco e sem dados
// reais ("Clínica Exemplo", "Pet Teste").

import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { SaldoConta, Extrato } from '@/lib/financeiro-clinicas/regras'
import type { LancamentoView } from '@/lib/financeiro-clinicas/dados'
import {
  NOTA_EXAMES_PENDENTES, abaDaUrl, acoesDoLancamento, avisosDaLeitura, blocosDeSaldo, contarAlertasFinanceiro,
  contratoVigente, controleDeRequisicoes, duplicidadeBloqueia, duplicidadeDaResposta, fmtDataHora, mesAnterior,
  mesclarLeitura, nomeMes, opcoesDaConta, periodoDoMes, prepararLancamento, progressoMes, rotuloForma,
  situacaoDoLancamento, situacaoMesExibida, textoSaldo, totaisDoResumo, urlComprovantes, urlExportar,
  urlFechamentoPdf, valorParaCampo, type FormPagamento,
} from '@/components/financeiro-clinicas/util'
import type { LeituraComprovante } from '@/lib/financeiro-clinicas/leitura-comprovante'
import { AVISO_FALHA_LEITURA, type ContextoAvaliacao } from '@/lib/financeiro-clinicas/avaliar-leitura'
import { BlocosSaldo } from '@/components/financeiro-clinicas/ui'
import ExtratoConta from '@/components/financeiro-clinicas/ExtratoConta'
import ListaLancamentos from '@/components/financeiro-clinicas/ListaLancamentos'
import AlertasFinanceiroClinicasCard from '@/components/financeiro-clinicas/AlertasFinanceiroClinicas'
import ModalRegistrarPagamento from '@/components/financeiro-clinicas/ModalRegistrarPagamento'
import AbaFechamentos from '@/components/financeiro-clinicas/AbaFechamentos'

const HOJE = '2026-12-14'
const ZERO: SaldoConta = { devido: 0, pago: 0, saldo: 0, aguardando: 0 }
const saldo = (s: Partial<SaldoConta>): SaldoConta => ({ ...ZERO, ...s })

function lanc(p: Partial<LancamentoView> = {}): LancamentoView {
  return {
    id: 1, clinica_id: 7, conta: 'repasse', tipo: 'pagamento', valor: 100, data: '2026-12-10',
    forma: 'pix', status: 'confirmado', comprovante_arquivo: 'x.pdf', observacao: null, cancelado_em: null,
    comprovante_mime: 'application/pdf', comprovante_sha256: 'abc', pix_id_transacao: null, assinado_por: null,
    leitura_ia: null, criado_por: 1, criado_em: '2026-12-10T12:00:00Z', confirmado_em: null, confirmado_por: null,
    cancelado_por: null, cancelado_motivo: null, criado_por_nome: 'Usuária Teste', cancelado_por_nome: null,
    confirmado_por_nome: null, tem_comprovante: true, anexos: [],
    ...p,
  }
}

const formBase = (p: Partial<FormPagamento> = {}): FormPagamento => ({
  opcao: 'pix', conta: 'repasse', valor: '1.500,00', data: HOJE, observacao: '', pixId: '', assinadoPor: '', temArquivo: true,
  ...p,
})

describe('topo da clínica: dois blocos sempre com todas as contas', () => {
  it('BioPet deve: aluguel e comissões; clínica deve: repasse — mesmo zerados', () => {
    const b = blocosDeSaldo({ repasse: ZERO, comissao: ZERO, aluguel: null })
    expect(b.biopetDeve.map(l => l.conta)).toEqual(['aluguel', 'comissao'])
    expect(b.clinicaDeve.map(l => l.conta)).toEqual(['repasse'])
  })

  it('texto do saldo: devendo, em dia, crédito e sem contrato', () => {
    expect(textoSaldo(saldo({ saldo: 1500 })).tom).toBe('devendo')
    expect(textoSaldo(ZERO)).toMatchObject({ tom: 'zero', detalhe: 'Em dia' })
    const cred = textoSaldo(saldo({ saldo: -50 }))
    expect(cred.tom).toBe('credito')
    expect(cred.detalhe).toContain('pago a mais')
    expect(textoSaldo(null)).toMatchObject({ tom: 'sem', detalhe: 'Sem contrato de aluguel' })
  })

  it('renderiza os dois blocos com R$ 0,00 e o "aguardando assinatura"', () => {
    const html = renderToStaticMarkup(createElement(BlocosSaldo, {
      contas: { repasse: saldo({ saldo: 0, aguardando: 200 }), comissao: ZERO, aluguel: null },
    }))
    expect(html).toContain('BioPet deve à clínica')
    expect(html).toContain('Clínica deve à BioPet')
    expect(html).toContain('Aluguel')
    expect(html).toContain('Comissões')
    expect(html).toContain('Repasse dos exames')
    expect(html).toMatch(/R\$\s0,00/)
    expect(html).toContain('aguardando assinatura')
    expect(html).toContain('Sem contrato de aluguel')
  })

  it('totais da lista: só saldo positivo soma; crédito não abate', () => {
    const t = totaisDoResumo([
      { contas: { repasse: saldo({ saldo: 100.1 }), comissao: saldo({ saldo: 20.2 }), aluguel: saldo({ saldo: 1500 }) } },
      { contas: { repasse: saldo({ saldo: -30 }), comissao: saldo({ saldo: -5 }), aluguel: null } },
    ])
    expect(t).toEqual({ biopetDeve: 1520.2, clinicasDevem: 100.1 })
  })
})

describe('formulário Registrar pagamento (mesmas regras do servidor)', () => {
  it('PIX sem comprovante não envia', () => {
    expect(prepararLancamento(formBase({ temArquivo: false }), 7, HOJE).erro).toBe('Anexe o comprovante do PIX.')
  })

  it('PIX com comprovante: aceita "1.500,00" e manda o ID da transação', () => {
    const r = prepararLancamento(formBase({ pixId: ' E123 ' }), 7, HOJE)
    expect(r.erro).toBeNull()
    expect(r.campos).toEqual({
      clinica_id: '7', conta: 'repasse', tipo: 'pagamento', forma: 'pix', valor: '1.500,00', data: HOJE, pix_id_transacao: 'E123',
    })
  })

  it('valor inválido ou zero é barrado antes de chamar a API', () => {
    expect(prepararLancamento(formBase({ valor: 'abc' }), 7, HOJE).erro).toMatch(/Valor inválido/)
    expect(prepararLancamento(formBase({ valor: '0' }), 7, HOJE).erro).toBe('Informe um valor maior que zero.')
  })

  it('data no futuro é barrada', () => {
    expect(prepararLancamento(formBase({ data: '2026-12-15' }), 7, HOJE).erro).toBe('A data não pode ser no futuro.')
  })

  it('dinheiro sem recibo: vai sem arquivo e sem "assinado por" (nasce aguardando)', () => {
    const r = prepararLancamento(formBase({ opcao: 'dinheiro', temArquivo: false, assinadoPor: 'Fulana', pixId: 'E1' }), 7, HOJE)
    expect(r.erro).toBeNull()
    expect(r.campos).toEqual({ clinica_id: '7', conta: 'repasse', tipo: 'pagamento', forma: 'dinheiro', valor: '1.500,00', data: HOJE })
  })

  it('dinheiro com recibo assinado exige quem assinou', () => {
    expect(prepararLancamento(formBase({ opcao: 'dinheiro', temArquivo: true }), 7, HOJE).erro)
      .toBe('Informe quem assinou o recibo pela clínica.')
    const ok = prepararLancamento(formBase({ opcao: 'dinheiro', temArquivo: true, assinadoPor: ' Pessoa Teste ' }), 7, HOJE)
    expect(ok.campos?.assinado_por).toBe('Pessoa Teste')
  })

  it('pagamento anterior e saldo inicial exigem observação e não têm forma', () => {
    for (const opcao of ['pagamento_anterior', 'saldo_inicial'] as const) {
      const conta = opcao === 'saldo_inicial' ? 'aluguel' : 'repasse'
      expect(prepararLancamento(formBase({ opcao, conta, temArquivo: false }), 7, HOJE).erro).toMatch(/observação obrigatória/)
      const r = prepararLancamento(formBase({ opcao, conta, observacao: 'Antes do sistema', temArquivo: true }), 7, HOJE)
      expect(r.erro).toBeNull()
      expect(r.campos).toMatchObject({ tipo: opcao, observacao: 'Antes do sistema' })
      expect(r.campos?.forma).toBeUndefined()
    }
  })

  it('valor lido pela IA vai para o campo no formato brasileiro', () => {
    expect(valorParaCampo(1500)).toBe('1500,00')
    expect(valorParaCampo(null)).toBe('')
  })

  it('modal abre com as 4 opções e PIX pede comprovante', () => {
    const html = renderToStaticMarkup(createElement(ModalRegistrarPagamento, {
      clinicaId: 7, clinicaNome: 'Clínica Exemplo', contaInicial: 'comissao', temAluguel: false, hoje: HOJE,
      onClose: () => {}, onSalvo: () => {},
    }))
    for (const t of ['PIX', 'Dinheiro', 'Pagamento anterior ao sistema', 'Comprovante do PIX']) expect(html).toContain(t)
    expect(html).toContain(`value="${HOJE}"`)
    // Sem contrato, não oferece a conta de aluguel
    expect(html).not.toContain('value="aluguel"')
  })
})

describe('saldo inicial só na conta de aluguel', () => {
  it('repasse e comissões não oferecem saldo inicial (exames pendentes já entram sozinhos)', () => {
    expect(opcoesDaConta('repasse')).toEqual(['pix', 'dinheiro', 'pagamento_anterior'])
    expect(opcoesDaConta('comissao')).toEqual(['pix', 'dinheiro', 'pagamento_anterior'])
    expect(opcoesDaConta('aluguel')).toEqual(['pix', 'dinheiro', 'pagamento_anterior', 'saldo_inicial'])
  })

  it('saldo inicial em repasse/comissão é barrado antes de chamar a API', () => {
    for (const conta of ['repasse', 'comissao'] as const) {
      const r = prepararLancamento(formBase({ opcao: 'saldo_inicial', conta, observacao: 'Antes do sistema', temArquivo: false }), 7, HOJE)
      expect(r.erro).toMatch(/Saldo inicial só existe na conta de aluguel/)
    }
    expect(prepararLancamento(formBase({ opcao: 'saldo_inicial', conta: 'aluguel', observacao: 'Antes do sistema', temArquivo: false }), 7, HOJE).erro).toBeNull()
  })

  const modal = (contaInicial: 'repasse' | 'comissao' | 'aluguel') => renderToStaticMarkup(createElement(ModalRegistrarPagamento, {
    clinicaId: 7, clinicaNome: 'Clínica Exemplo', contaInicial, temAluguel: true, hoje: HOJE, onClose: () => {}, onSalvo: () => {},
  }))

  it('modal em comissão: sem o botão de saldo inicial e com a nota dos exames pendentes', () => {
    const html = modal('comissao')
    expect(html).not.toContain('Saldo inicial')
    expect(html).toContain(NOTA_EXAMES_PENDENTES)
  })

  it('modal em aluguel: oferece saldo inicial e não mostra a nota', () => {
    const html = modal('aluguel')
    expect(html).toContain('Saldo inicial')
    expect(html).not.toContain(NOTA_EXAMES_PENDENTES)
  })
})

describe('leitura do comprovante não apaga o que a usuária digitou', () => {
  const leitura = (p: Partial<LeituraComprovante> = {}): LeituraComprovante => ({
    tipo: 'pix', valor: 150, data: '2026-12-12', pagador_nome: null, pagador_documento: null,
    recebedor_nome: null, recebedor_documento: null, id_transacao: 'E999', legivel: true, ...p,
  })
  const ctx = (valor: number | null, data: string | null = '2026-12-12'): ContextoAvaliacao => ({
    valorDigitado: valor, dataDigitada: data, conta: 'repasse', clinicaNome: 'Clínica Exemplo', hoje: HOJE,
  })

  it('campos vazios (e data ainda no padrão) recebem a leitura', () => {
    const r = mesclarLeitura({ valor: '', data: HOJE, pixId: '' }, {}, leitura())
    expect(r).toEqual({ valor: '150,00', data: '2026-12-12', pixId: 'E999' })
  })

  it('digitou R$ 1.500,00 e a IA leu R$ 150,00: o campo fica 1.500,00 e aparece o aviso de valor diferente', () => {
    const l = leitura()
    const r = mesclarLeitura({ valor: '1.500,00', data: HOJE, pixId: '' }, { valor: true }, l)
    expect(r.valor).toBe('1.500,00')
    expect(r.data).toBe('2026-12-12')
    const avisos = avisosDaLeitura({ leitura: l, avisosApi: [], envio: ctx(1500, HOJE), agora: ctx(1500) })
    expect(avisos).toEqual(['O valor do comprovante (R$ 150,00) é diferente do digitado (R$ 1.500,00).'])
  })

  it('data e ID editados pela usuária ficam; campo editado e apagado volta a receber a leitura', () => {
    const r = mesclarLeitura({ valor: '', data: '2026-12-10', pixId: 'MEU-ID' }, { valor: true, data: true, pixId: true }, leitura())
    expect(r).toEqual({ valor: '150,00', data: '2026-12-10', pixId: 'MEU-ID' })
  })

  it('sem leitura (IA falhou) não mexe em nada', () => {
    const atual = { valor: '10,00', data: HOJE, pixId: '' }
    expect(mesclarLeitura(atual, {}, null)).toBe(atual)
  })

  it('avisos da API ficam junto com os locais, sem repetir texto igual', () => {
    const l = leitura()
    const apiValor = 'O valor do comprovante (R$ 150,00) é diferente do digitado (R$ 1.500,00).'
    const soDoServidor = 'Aviso que só o servidor sabe.'
    const avisos = avisosDaLeitura({ leitura: l, avisosApi: [apiValor, soDoServidor], envio: ctx(1500), agora: ctx(1500) })
    expect(avisos).toEqual([soDoServidor, apiValor])
  })

  it('aviso velho da API some quando a usuária corrige o valor', () => {
    const l = leitura()
    const apiValor = 'O valor do comprovante (R$ 150,00) é diferente do digitado (R$ 1.500,00).'
    expect(avisosDaLeitura({ leitura: l, avisosApi: [apiValor], envio: ctx(1500), agora: ctx(150) })).toEqual([])
  })

  it('falha da leitura vira um aviso só', () => {
    expect(avisosDaLeitura({ leitura: null, avisosApi: [AVISO_FALHA_LEITURA], envio: null, agora: ctx(null) }))
      .toEqual([AVISO_FALHA_LEITURA])
  })
})

describe('comprovante duplicado', () => {
  const l = { id_transacao: 'E999' } as LeituraComprovante

  it('arquivo repetido (sha256) trava sempre, mesmo trocando o ID', () => {
    const d = duplicidadeDaResposta({ duplicado_id: 4, duplicado_por: 'arquivo' }, l)
    expect(d).toEqual({ id: 4, por: 'arquivo', pixId: null })
    expect(duplicidadeBloqueia(d, 'E999')).toBe(true)
    expect(duplicidadeBloqueia(d, '')).toBe(true)
  })

  it('ID PIX repetido trava só enquanto o campo tem aquele ID', () => {
    const d = duplicidadeDaResposta({ duplicado_id: 4, duplicado_por: 'pix_id' }, l)
    expect(d).toEqual({ id: 4, por: 'pix_id', pixId: 'E999' })
    expect(duplicidadeBloqueia(d, ' E999 ')).toBe(true)
    expect(duplicidadeBloqueia(d, 'E998')).toBe(false)
    expect(duplicidadeBloqueia(d, '')).toBe(false)
  })

  it('sem duplicidade não trava; resposta sem a origem trata como arquivo', () => {
    expect(duplicidadeDaResposta({ duplicado_id: null }, l)).toBeNull()
    expect(duplicidadeBloqueia(null, 'E999')).toBe(false)
    expect(duplicidadeDaResposta({ duplicado_id: 4 }, l)?.por).toBe('arquivo')
    // Origem "pix_id" sem ID lido não tem o que liberar: trava como arquivo
    expect(duplicidadeDaResposta({ duplicado_id: 4, duplicado_por: 'pix_id' }, null)?.por).toBe('arquivo')
  })
})

describe('datas com hora no fuso de Brasília', () => {
  it('lançado à noite em Brasília não vira o dia seguinte', () => {
    // 01:30 UTC do dia 2 = 22:30 do dia 1 em Brasília
    expect(fmtDataHora('2026-12-02T01:30:00Z')).toBe('01/12/2026 22:30')
    expect(fmtDataHora('2026-12-02T01:30:00.123456+00:00')).toBe('01/12/2026 22:30')
  })

  it('data pura continua convertida por texto; vazio vira traço', () => {
    expect(fmtDataHora('2026-12-02')).toBe('02/12/2026')
    expect(fmtDataHora(null)).toBe('—')
  })

  it('lista de lançamentos mostra "lançado em" e "cancelado em" em Brasília', () => {
    const html = renderToStaticMarkup(createElement(ListaLancamentos, {
      itens: [lanc({ id: 21, criado_em: '2026-12-02T01:30:00Z', cancelado_em: '2026-12-03T02:00:00Z', cancelado_motivo: 'Valor errado' })],
      onAtualizado: () => {},
    }))
    expect(html).toContain('01/12/2026 22:30')
    expect(html).toContain('Cancelado em 02/12/2026 23:00')
  })
})

describe('respostas fora de ordem', () => {
  it('só a requisição mais nova vale', () => {
    const c = controleDeRequisicoes()
    const primeira = c.iniciar()
    expect(primeira()).toBe(true)
    const segunda = c.iniciar()
    expect(primeira()).toBe(false)
    expect(segunda()).toBe(true)
  })

  it('páginas usam o contador nas cargas', () => {
    const ler = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8')
    for (const arq of ['app/admin/financeiro-clinicas/[id]/page.tsx', 'app/clinica/financeiro/page.tsx', 'app/admin/financeiro-clinicas/page.tsx']) {
      expect(ler(arq)).toContain('controleDeRequisicoes()')
    }
  })
})

describe('portal da clínica não mostra dados internos', () => {
  it('sem observação nem motivo de cancelamento', () => {
    const src = readFileSync(fileURLToPath(new URL('../../app/clinica/financeiro/page.tsx', import.meta.url)), 'utf8')
    expect(src).not.toMatch(/\.observacao\b/)
    expect(src).not.toMatch(/cancelado_motivo/)
    expect(src).not.toContain("'Observação'")
  })
})

describe('lançamentos: situação e ações', () => {
  it('situação: cancelado > aguardando > confirmado', () => {
    expect(situacaoDoLancamento(lanc())).toBe('confirmado')
    expect(situacaoDoLancamento(lanc({ status: 'aguardando_assinatura' }))).toBe('aguardando')
    expect(situacaoDoLancamento(lanc({ status: 'aguardando_assinatura', cancelado_em: '2026-12-11T00:00:00Z' }))).toBe('cancelado')
  })

  it('forma em português', () => {
    expect(rotuloForma(lanc())).toBe('PIX')
    expect(rotuloForma(lanc({ forma: 'dinheiro' }))).toBe('Dinheiro')
    expect(rotuloForma(lanc({ tipo: 'pagamento_anterior', forma: null }))).toBe('Pagamento anterior ao sistema')
    expect(rotuloForma(lanc({ tipo: 'saldo_inicial', forma: null }))).toBe('Saldo inicial')
  })

  it('recibo e "anexar assinado" só em dinheiro; anexar só aguardando; cancelado não tem ação', () => {
    expect(acoesDoLancamento(lanc())).toEqual({ verComprovante: true, imprimirRecibo: false, anexarAssinado: false, anexarExtra: true, cancelar: true })
    const din = lanc({ forma: 'dinheiro', status: 'aguardando_assinatura', tem_comprovante: false, comprovante_arquivo: null })
    expect(acoesDoLancamento(din)).toEqual({ verComprovante: false, imprimirRecibo: true, anexarAssinado: true, anexarExtra: true, cancelar: true })
    expect(acoesDoLancamento({ ...din, status: 'confirmado' }).anexarAssinado).toBe(false)
    expect(acoesDoLancamento({ ...din, cancelado_em: '2026-12-11T00:00:00Z' }))
      .toEqual({ verComprovante: false, imprimirRecibo: false, anexarAssinado: false, anexarExtra: false, cancelar: false })
  })

  it('lista mostra o anexo extra com link e se é interno; no cancelado dá para abrir, mas não remover', () => {
    const anexos = [{ arquivo: 'c.jpg', mime: 'image/jpeg', descricao: 'Conta combinada', para_clinica: false, criado_em: '2026-12-24T14:00:00Z', criado_por: 1 }]
    const render = (p: object) => renderToStaticMarkup(createElement(ListaLancamentos, { itens: [lanc({ id: 9, anexos, ...p })], onAtualizado: () => {} }))
    const ativo = render({})
    expect(ativo).toContain('/lancamentos/9/anexos?arquivo=c.jpg')
    expect(ativo).toMatch(/Conta combinada<\/a> · interno/)
    expect(ativo).toContain('remover')
    const cancelado = render({ cancelado_em: '2026-12-24T15:00:00Z' })
    expect(cancelado).toContain('Conta combinada')
    expect(cancelado).not.toMatch(/remover|Anexo extra/)
    expect(render({ tipo: 'desconto', forma: null, observacao: 'Sabonete' })).not.toContain('Conta combinada')
  })

  it('lista mostra "Anexar recibo assinado" só no dinheiro aguardando e risca o cancelado', () => {
    const html = renderToStaticMarkup(createElement(ListaLancamentos, {
      itens: [
        { ...lanc({ id: 11, forma: 'dinheiro', status: 'aguardando_assinatura', tem_comprovante: false }), clinica_nome: 'Clínica Exemplo' },
        { ...lanc({ id: 12, cancelado_em: '2026-12-11T00:00:00Z', cancelado_motivo: 'Valor errado' }), clinica_nome: 'Clínica Exemplo' },
      ],
      mostrarClinica: true,
      onAtualizado: () => {},
    }))
    expect(html.match(/Anexar recibo assinado/g)?.length).toBe(1)
    expect(html).toContain('/api/admin/financeiro-clinicas/lancamentos/11/recibo')
    expect(html).toContain('/api/admin/financeiro-clinicas/lancamentos/12/comprovante')
    expect(html).toContain('line-through')
    expect(html).toContain('Valor errado')
    expect(html).toContain('/admin/financeiro-clinicas/7')
  })
})

describe('extrato', () => {
  it('saldo anterior, cancelado riscado e aguardando fora do saldo', () => {
    const extrato: Extrato = {
      saldoAnterior: 100,
      linhas: [
        { data: '2026-12-02', descricao: 'Pet Teste — Ultrassom', tipo: 'cobranca', valor: 200, saldo: 300, chave: 'ag:1' },
        { data: '2026-12-03', descricao: 'Pagamento em dinheiro', tipo: 'aguardando', valor: 50, saldo: 300, chave: 'lanc:2' },
        { data: '2026-12-04', descricao: 'Pagamento PIX', tipo: 'cancelado', valor: 80, saldo: 300, chave: 'lanc:3' },
        { data: '2026-12-05', descricao: 'Pagamento PIX', tipo: 'pagamento', valor: 100, saldo: 200, chave: 'lanc:4' },
      ],
      saldoFinal: 200,
    }
    const html = renderToStaticMarkup(createElement(ExtratoConta, { extrato }))
    expect(html).toContain('Saldo anterior')
    expect(html).toContain('Pet Teste — Ultrassom')
    expect(html).toContain('line-through')
    expect(html).toContain('Aguardando assinatura · fora do saldo')
    expect(html).toContain('Cancelado · fora do saldo')
    expect(html).toContain('Saldo no fim do período')
  })
})

describe('aluguel', () => {
  it('vencido tem prioridade; quitado é quitado', () => {
    expect(situacaoMesExibida({ situacao: 'parcial', vencido: true })).toBe('vencido')
    expect(situacaoMesExibida({ situacao: 'em_aberto', vencido: false })).toBe('em_aberto')
    expect(situacaoMesExibida({ situacao: 'quitado', vencido: false })).toBe('quitado')
  })

  it('barra de progresso entre 0 e 100', () => {
    expect(progressoMes({ valor: 1500, pago: 375 })).toBe(25)
    expect(progressoMes({ valor: 1500, pago: 2000 })).toBe(100)
    expect(progressoMes({ valor: 1500, pago: 0 })).toBe(0)
  })

  it('contrato vigente: o mais recente que já começou (reajuste = contrato novo)', () => {
    const cs = [
      { id: 1, valor: 1000, dia_vencimento: 10, vigencia_inicio: '2026-01-01', removido_em: null },
      { id: 2, valor: 1200, dia_vencimento: 10, vigencia_inicio: '2026-07-01', removido_em: null },
      { id: 3, valor: 1500, dia_vencimento: null, vigencia_inicio: '2027-01-01', removido_em: null },
      { id: 4, valor: 9999, dia_vencimento: null, vigencia_inicio: '2026-11-01', removido_em: '2026-11-02T00:00:00Z' },
    ]
    expect(contratoVigente(cs, '2026-12')?.id).toBe(2)
    expect(contratoVigente(cs, '2027-02')?.id).toBe(3)
    // Só contrato futuro: mostra ele
    expect(contratoVigente([cs[2]], '2026-12')?.id).toBe(3)
    expect(contratoVigente([], '2026-12')).toBeNull()
  })
})

describe('fechamentos', () => {
  it('cada fechamento guardado tem "Abrir arquivo" e "Remover"', () => {
    const html = renderToStaticMarkup(createElement(AbaFechamentos, {
      clinicaId: 7, hoje: HOJE, onAtualizado: () => {},
      fechamentos: [{ id: 3, competencia: '2026-11', assinado_por: 'Pessoa Teste', observacao: null, criado_em: '2026-12-02T10:00:00Z', criado_por_nome: null }],
    }))
    expect(html).toContain('/api/admin/financeiro-clinicas/fechamentos/3/arquivo')
    expect(html).toContain('>Remover<')
    // Mês padrão = mês passado, já guardado
    expect(html).toContain('já está guardado')
  })
})

describe('meses, abas e endereços', () => {
  it('mês', () => {
    expect(nomeMes('2026-12')).toBe('dezembro/2026')
    expect(mesAnterior('2026-01')).toBe('2025-12')
    expect(periodoDoMes('2026-02')).toEqual({ inicio: '2026-02-01', fim: '2026-02-28' })
  })

  it('aba pela URL, padrão repasse', () => {
    expect(abaDaUrl('aluguel')).toBe('aluguel')
    expect(abaDaUrl('qualquer')).toBe('repasse')
    expect(abaDaUrl(null)).toBe('repasse')
  })

  it('filtros vazios não vão para a URL', () => {
    expect(urlComprovantes({ clinica_id: '', conta: '', inicio: '2026-12-01', fim: '2026-12-31', situacao: 'aguardando' }))
      .toBe('/api/admin/financeiro-clinicas/comprovantes?inicio=2026-12-01&fim=2026-12-31&situacao=aguardando')
    expect(urlExportar('2026-12-01', '2026-12-31')).toBe('/api/admin/financeiro-clinicas/exportar?inicio=2026-12-01&fim=2026-12-31')
    expect(urlExportar('2026-12-01', '2026-12-31', 7)).toContain('clinica_id=7')
    expect(urlFechamentoPdf(7, '2026-11')).toBe('/api/admin/financeiro-clinicas/clinica/7/fechamento?mes=2026-11')
  })
})

describe('alertas do dashboard', () => {
  const alertas = {
    aguardando_assinatura: [{ id: 5, clinica_id: 7, clinica_nome: 'Clínica Exemplo', valor: 300, data: '2026-12-10', dias: 4 }],
    aluguel_em_aberto: [{ clinica_id: 7, clinica_nome: 'Clínica Exemplo', competencia: '2026-12', falta: 750, vencimento: '2026-12-10', vencido: true }],
    fechamento_pendente: [{ clinica_id: 8, clinica_nome: 'Clínica Teste', competencia: '2026-11' }],
  }

  it('conta os três tipos (entra em hasAlertas)', () => {
    expect(contarAlertasFinanceiro(alertas)).toBe(3)
    expect(contarAlertasFinanceiro(undefined)).toBe(0)
    expect(contarAlertasFinanceiro({ aguardando_assinatura: [], aluguel_em_aberto: [], fechamento_pendente: [] })).toBe(0)
  })

  it('card com links para a clínica; sem alertas não aparece', () => {
    const html = renderToStaticMarkup(createElement(AlertasFinanceiroClinicasCard, { alertas, inicialAberto: true }))
    expect(html).toContain('Financeiro das clínicas')
    expect(html).toContain('/admin/financeiro-clinicas/7?aba=comprovantes')
    expect(html).toContain('/admin/financeiro-clinicas/7?aba=aluguel')
    expect(html).toContain('/admin/financeiro-clinicas/8?aba=fechamentos')
    expect(html).toContain('1 aluguel vencido')
    expect(renderToStaticMarkup(createElement(AlertasFinanceiroClinicasCard, { alertas: undefined }))).toBe('')
  })
})

describe('telas antigas não chamam as rotas desligadas', () => {
  const ler = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8')

  it('dashboard não confirma mais repasse/comissão pela rota antiga e leva ao financeiro', () => {
    const src = ler('app/admin/dashboard/page.tsx')
    expect(src).not.toMatch(/\/api\/admin\/clinicas\/\$\{[^}]+\}\/(repasse|comissao)/)
    expect(src).toContain('/admin/financeiro-clinicas/${clinica.clinica_id}')
  })

  it('agenda manda exame pago pela clínica para o financeiro (não chama confirmar-pagamento)', () => {
    const src = ler('app/admin/agenda/page.tsx')
    expect(src).toMatch(/pagamento_responsavel === 'clinica' \? \(\s*<Link href=\{ag\.clinica_id \? `\/admin\/financeiro-clinicas\//)
  })

  it('menu e middleware: rota só de admin', () => {
    expect(ler('middleware.ts')).toMatch(/ADMIN_ONLY = \[[^\]]*'\/admin\/financeiro-clinicas'/)
    expect(ler('components/Sidebar.tsx')).toMatch(/href: '\/admin\/financeiro-clinicas', adminOnly: true/)
  })
})
