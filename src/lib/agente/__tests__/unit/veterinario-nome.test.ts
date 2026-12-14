import { describe, it, expect } from 'vitest'
import { vetCasaComNome } from '@/lib/agente/veterinario-nome'

describe('vetCasaComNome — o id escolhido é mesmo quem o cliente citou?', () => {
  it('nome parcial/apelido do cliente casa com o nome completo do cadastro', () => {
    expect(vetCasaComNome('YVES DE ALMEIDA ROQUE', 'Dr. Yves')).toBe(true)
    expect(vetCasaComNome('THAYNARA', 'Dra. Thaynara de Mello dos Santos')).toBe(true)
  })

  it('ignora acento, maiúscula e título', () => {
    expect(vetCasaComNome('JÉSSICA RODRIGUES DA SILVA', 'dra jessica rodrigues')).toBe(true)
  })

  it('outra pessoa NÃO casa (caso 817: Yves virou o id da Andreza)', () => {
    expect(vetCasaComNome('ANDREZA CARVALHO', 'Dr. Yves')).toBe(false)
  })

  // Caso 904 (11/11/2026): cliente escreveu "Dr. Ives", cadastro tem "YVES" — o
  // sistema recusou, o agendamento saiu sem veterinário e a IA disse que ele
  // "não foi localizado".
  it('variação de grafia que soa igual casa (Ives/Yves, Thainara/Thaynara, Filipe/Philipe)', () => {
    expect(vetCasaComNome('YVES', 'Dr. Ives')).toBe(true)
    expect(vetCasaComNome('YVES DE ALMEIDA ROQUE', 'dr ives')).toBe(true)
    expect(vetCasaComNome('THAYNARA', 'Dra. Thainara')).toBe(true)
    expect(vetCasaComNome('PHILIPE LIMA', 'Dr. Filipe')).toBe(true)
    expect(vetCasaComNome('JESSICA RODRIGUES', 'Dra Jesica Rodrigues')).toBe(true)
  })

  it('a tolerância de grafia não faz outra pessoa casar', () => {
    expect(vetCasaComNome('ANDREZA CARVALHO', 'Dr. Ives')).toBe(false)
    expect(vetCasaComNome('YVES', 'Dr. Ivo')).toBe(false)
    expect(vetCasaComNome('MARIA', 'Dra. Mariana')).toBe(false)
  })

  it('só título/ligação no nome citado não casa com nada', () => {
    expect(vetCasaComNome('YVES DE ALMEIDA ROQUE', 'Dr. de')).toBe(false)
    expect(vetCasaComNome('YVES DE ALMEIDA ROQUE', '')).toBe(false)
  })
})
