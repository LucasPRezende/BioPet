// Confere a leitura automática do comprovante com o que a usuária digitou e
// com a conta escolhida. Puro (sem banco, sem relógio): devolve avisos em
// português para mostrar no formulário. Aviso não bloqueia nada — quem decide
// é a usuária.

import type { LeituraComprovante } from './leitura-comprovante'
import { centavos, NOME_CONTA, SENTIDO_CONTA, type Conta } from './regras'

export interface ContextoAvaliacao {
  valorDigitado: number | null
  dataDigitada: string | null
  conta: Conta
  clinicaNome: string
  /** Hoje (YYYY-MM-DD, Brasília). Sem ele, não avisa de data no futuro. */
  hoje?: string
}

export const AVISO_FALHA_LEITURA = 'Não consegui ler o comprovante; confira os dados à mão.'
export const AVISO_ILEGIVEL = 'O arquivo não parece ser um comprovante legível; confira os dados à mão.'

// Palavras que não identificam uma clínica (aparecem no nome de quase todas).
const PALAVRAS_GENERICAS = new Set([
  'clinica', 'clinicas', 'veterinaria', 'veterinario', 'veterinarios', 'vet', 'vets',
  'hospital', 'centro', 'consultorio', 'medicina', 'medica', 'medico', 'animal', 'animais',
  'pet', 'pets', 'saude', 'servicos', 'ltda', 'eireli', 'epp', 'mei', 'sa', 'cia',
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para',
])

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function palavras(s: string): string[] {
  return normalizar(s).split(/[^a-z0-9]+/).filter(Boolean)
}

/** Palavras que identificam a clínica (sem as genéricas, 3+ letras). */
function palavrasDaClinica(nome: string): string[] {
  return palavras(nome).filter(p => p.length >= 3 && !PALAVRAS_GENERICAS.has(p) && p !== 'biopet')
}

type Parte = 'biopet' | 'clinica' | null

/** Quem é essa parte do comprovante; null quando não dá para dizer. */
function identificar(nome: string | null, daClinica: string[]): Parte {
  if (!nome) return null
  const ps = palavras(nome)
  if (ps.join('').includes('biopet')) return 'biopet'
  if (daClinica.length > 0 && daClinica.some(p => ps.includes(p))) return 'clinica'
  return null
}

function brl(v: number): string {
  const [int, dec] = Math.abs(v).toFixed(2).split('.')
  return `${v < 0 ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`
}

function dataBR(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
}

const NOME_PARTE: Record<'biopet' | 'clinica', string> = { biopet: 'a BioPet', clinica: 'a clínica' }

export function avaliarLeitura(leitura: LeituraComprovante | null, ctx: ContextoAvaliacao): string[] {
  if (!leitura) return [AVISO_FALHA_LEITURA]
  if (!leitura.legivel) return [AVISO_ILEGIVEL]

  const avisos: string[] = []

  if (leitura.valor != null && ctx.valorDigitado != null && Number.isFinite(ctx.valorDigitado)
      && Math.abs(centavos(leitura.valor) - centavos(ctx.valorDigitado)) > 1) {
    avisos.push(`O valor do comprovante (${brl(leitura.valor)}) é diferente do digitado (${brl(ctx.valorDigitado)}).`)
  }

  if (leitura.data && ctx.dataDigitada && leitura.data !== ctx.dataDigitada) {
    avisos.push(`A data do comprovante (${dataBR(leitura.data)}) é diferente da digitada (${dataBR(ctx.dataDigitada)}).`)
  }

  if (leitura.data && ctx.hoje && leitura.data > ctx.hoje) {
    avisos.push(`A data do comprovante (${dataBR(leitura.data)}) está no futuro; confira.`)
  }

  // Quem paga e quem recebe, pelo sentido da conta. Só avisa quando reconhece
  // a parte do lado errado; nome ausente ou desconhecido não gera aviso.
  const sentido = SENTIDO_CONTA[ctx.conta]
  if (sentido) {
    const pagaEsperado: 'biopet' | 'clinica' = sentido === 'clinica_para_biopet' ? 'clinica' : 'biopet'
    const recebeEsperado: 'biopet' | 'clinica' = pagaEsperado === 'clinica' ? 'biopet' : 'clinica'
    const daClinica = palavrasDaClinica(ctx.clinicaNome ?? '')
    const pagador = identificar(leitura.pagador_nome, daClinica)
    const recebedor = identificar(leitura.recebedor_nome, daClinica)
    const conta = NOME_CONTA[ctx.conta]
    if (pagador && pagador !== pagaEsperado) {
      avisos.push(`Quem pagou no comprovante parece ser ${NOME_PARTE[pagador]}, mas em "${conta}" quem paga é ${NOME_PARTE[pagaEsperado]}. Confira a conta escolhida.`)
    } else if (recebedor && recebedor !== recebeEsperado) {
      avisos.push(`Quem recebeu no comprovante parece ser ${NOME_PARTE[recebedor]}, mas em "${conta}" quem recebe é ${NOME_PARTE[recebeEsperado]}. Confira a conta escolhida.`)
    }
  }

  return avisos
}
