// O que a clínica vê do próprio financeiro no portal (puro).
//
// Lista BRANCA: só sai o que está aqui. Ficam de fora a leitura da IA, os
// nomes e ids das usuárias da BioPet (quem lançou/confirmou/cancelou), o
// sha256 e o nome interno do arquivo do comprovante, o ID da transação, a
// observação interna e o motivo de cancelamento (regra 16.15). As descrições
// do extrato são remontadas só com a forma ("Pagamento PIX", "Saldo inicial").
// Exceção: o motivo do DESCONTO aparece, porque a clínica precisa saber o que
// foi abatido do que ela recebe (16.16; o formulário avisa quem lança).

import {
  descricaoBaseLancamento,
  type Conta, type Extrato, type FormaPagamento, type Lancamento, type StatusLancamento, type TipoLancamento,
} from './regras'
import type { ContaAluguelView, ContaExtrato, FinanceiroClinica, LancamentoView, Periodo } from './dados'

export interface LancamentoPortal {
  id:               number
  conta:            Conta
  tipo:             TipoLancamento
  forma:            FormaPagamento | null
  valor:            number
  data:             string
  status:           StatusLancamento
  assinado_por:     string | null
  tem_comprovante:  boolean
  cancelado:        boolean
}

export interface FechamentoPortal {
  id:           number
  competencia:  string
  assinado_por: string | null
  criado_em:    string
}

export interface FinanceiroPortal {
  clinica: { id: number; nome: string }
  hoje:    string
  periodo: Periodo
  contas: {
    repasse:  ContaExtrato
    comissao: ContaExtrato
    aluguel:  ContaAluguelView | null
  }
  lancamentos: LancamentoPortal[]
  fechamentos: FechamentoPortal[]
}

export function lancamentoParaPortal(l: LancamentoView): LancamentoPortal {
  return {
    id:               l.id,
    conta:            l.conta,
    tipo:             l.tipo,
    forma:            l.forma,
    valor:            Number(l.valor),
    data:             l.data,
    status:           l.status,
    assinado_por:     l.assinado_por,
    tem_comprovante:  !!l.tem_comprovante,
    cancelado:        !!l.cancelado_em,
  }
}

/** O que extratoParaClinica usa de cada lançamento. */
export type LancamentoDescricao = Pick<Lancamento, 'id' | 'tipo' | 'forma' | 'grupo_id'> & { observacao?: string | null }

function descricaoParaClinica(l: LancamentoDescricao): string {
  const base = descricaoBaseLancamento(l)
  return l.tipo === 'desconto' && l.observacao?.trim() ? `${base} — ${l.observacao.trim()}` : base
}

/**
 * Extrato sem a observação interna: linha de lançamento vira só a forma
 * ("Pagamento PIX", "Pagamento em dinheiro", "Pagamento anterior ao
 * sistema", "Saldo inicial") e a cobrança de saldo inicial vira "Saldo
 * inicial". O desconto leva o motivo (16.16). Cobrança de exame e mês de aluguel não têm texto interno.
 * Usado no portal e no PDF de fechamento (que vai para a clínica).
 */
export function extratoParaClinica(
  e: Extrato,
  lancamentos: LancamentoDescricao[],
): Extrato {
  const porId = new Map(lancamentos.map(l => [l.id, l]))
  return {
    saldoAnterior: e.saldoAnterior,
    saldoFinal:    e.saldoFinal,
    linhas: e.linhas.map(l => {
      let descricao = l.descricao
      if (l.chave.startsWith('saldo:')) descricao = 'Saldo inicial'
      else if (l.lancamento_id != null) {
        const lanc = porId.get(l.lancamento_id)
        // Sem o lançamento não dá para remontar: não arrisca vazar a observação.
        descricao = lanc ? descricaoParaClinica(lanc) : 'Lançamento'
      }
      return { ...l, descricao }
    }),
  }
}

function contaParaClinica(c: ContaExtrato, lancamentos: LancamentoView[]): ContaExtrato {
  return { saldo: c.saldo, extrato: extratoParaClinica(c.extrato, lancamentos) }
}

export function financeiroParaPortal(d: FinanceiroClinica): FinanceiroPortal {
  return {
    clinica: { id: d.clinica.id, nome: d.clinica.nome },
    hoje:    d.hoje,
    periodo: { inicio: d.periodo.inicio, fim: d.periodo.fim },
    // Saldos e meses de aluguel são calculados (sem texto interno); o extrato
    // sai com as descrições remontadas, sem a observação interna.
    contas: {
      repasse:  contaParaClinica(d.contas.repasse, d.lancamentos),
      comissao: contaParaClinica(d.contas.comissao, d.lancamentos),
      aluguel:  d.contas.aluguel
        ? {
            ...contaParaClinica(d.contas.aluguel, d.lancamentos),
            situacao:  d.contas.aluguel.situacao,
            contratos: d.contas.aluguel.contratos.map(c => ({
              id: c.id, valor: c.valor, dia_vencimento: c.dia_vencimento, vigencia_inicio: c.vigencia_inicio,
            })),
          }
        : null,
    },
    lancamentos: d.lancamentos.map(lancamentoParaPortal),
    fechamentos: d.fechamentos.map(f => ({
      id: f.id, competencia: f.competencia, assinado_por: f.assinado_por, criado_em: f.criado_em,
    })),
  }
}
