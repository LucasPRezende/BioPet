/**
 * Exames que a BioPet REALIZA mas que a IA NÃO agenda — só o atendente marca:
 * teste rápido, PCR e bioquímica. A IA precisa SABER que a BioPet faz cada um
 * (e quanto custa), mesmo sem poder agendar.
 *
 * Os três saem da tabela de preços com o mesmo formato, para valer a mesma regra:
 *  - está na lista  → a BioPet faz, e a IA informa o valor da lista;
 *  - valor 0/vazio  → a BioPet faz, mas "valor_definido: false" (a equipe informa);
 *  - não está na lista → a BioPet não faz.
 *
 * Histórico: 30/10/2026 a IA disse que a BioPet não fazia FIV/FeLV (teste
 * rápido, R$160); 11/11/2026 disse que não constava PCR de Babesia (faz, R$360).
 * Nos dois casos o exame não estava onde a IA olhava.
 */

export interface LinhaPreco {
  nome: string
  codigo?: string | null
  preco_pix: number | null
  preco_cartao: number | null
}

export function montarFamilia(linhas: LinhaPreco[]) {
  return linhas.map(t => {
    const base = { nome: t.nome, ...(t.codigo ? { codigo: t.codigo } : {}) }
    const definido = Number(t.preco_pix ?? 0) > 0
    return definido
      ? { ...base, valor_definido: true, pix: Number(t.preco_pix), cartao_total: Number(t.preco_cartao ?? t.preco_pix) }
      : { ...base, valor_definido: false }
  })
}

/** Nome antigo (só teste rápido), mantido para quem já importava. */
export const montarTestesRapidos = montarFamilia

const NOTA_COMUM =
  'A marcação é feita por um atendente — você NÃO agenda: informe o valor desta lista e use transferir_humano. ' +
  'Exame com "valor_definido": false: a BioPet faz, a equipe informa o valor. ' +
  'Prazo de entrega e coleta/amostra também são com o atendente: não invente.'

export interface LinhasPorFamilia {
  testesRapidos: LinhaPreco[]
  pcr: LinhaPreco[]
  bioquimica: LinhaPreco[]
}

export type Familia = 'testes_rapidos' | 'pcr' | 'bioquimica'

const AVISO_FALHA =
  'A consulta desta lista FALHOU: NÃO diga que a BioPet não faz estes exames. Diga que vai confirmar o valor e use transferir_humano.'

function bloco(descricao: string, linhas: LinhaPreco[], falhou: boolean) {
  return falhou
    ? { descricao: `${descricao} ${AVISO_FALHA}`, consulta_falhou: true, exames: [] as ReturnType<typeof montarFamilia> }
    : { descricao: `${descricao} ${NOTA_COMUM}`, exames: montarFamilia(linhas) }
}

/**
 * Quando mais de um PCR atende "doença do carrapato" (há dois painéis), a IA
 * informava só o primeiro. O aviso vai no próprio resultado da consulta.
 */
function avisoPaineisCarrapato(pcr: LinhaPreco[]): string | null {
  const paineis = pcr.filter(p => /carrapato|hemoparasit/i.test(p.nome))
  if (paineis.length < 2) return null
  const lista = paineis
    .map(p => Number(p.preco_pix ?? 0) > 0 ? `${p.nome} (R$ ${Number(p.preco_pix)} no PIX)` : p.nome)
    .join('; ')
  return `Se o cliente perguntar por doença do carrapato ou hemoparasitas, há ${paineis.length} painéis: informe TODOS — ${lista}.`
}

/**
 * Os três blocos do consultar_precos, no mesmo formato. `falhas` marca a família
 * cuja consulta ao banco deu erro: lista vazia por falha NÃO pode virar "a
 * BioPet não faz" (a IA é avisada).
 */
export function montarExamesPorAtendente(
  { testesRapidos, pcr, bioquimica }: LinhasPorFamilia,
  falhas: Partial<Record<Familia, boolean>> = {},
) {
  const aviso = falhas.pcr ? null : avisoPaineisCarrapato(pcr)
  return {
    testes_rapidos: bloco('Testes rápidos que a BioPet realiza (valor por teste, igual em qualquer horário).', testesRapidos, !!falhas.testes_rapidos),
    pcr: {
      ...bloco('PCRs que a BioPet realiza (valor por PCR, igual em qualquer horário; painéis têm valor próprio).', pcr, !!falhas.pcr),
      ...(aviso ? { atencao: aviso } : {}),
    },
    bioquimica: bloco('Exames de bioquímica que a BioPet realiza (preço fixo por exame, independente do horário).', bioquimica, !!falhas.bioquimica),
  }
}
