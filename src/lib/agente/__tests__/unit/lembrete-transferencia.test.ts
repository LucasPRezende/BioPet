import { describe, it, expect } from 'vitest'
import { comLembreteDeResposta, recuperarValorPerdido, LEMBRETE_TRANSFERENCIA } from '@/lib/agente/lembrete-transferencia'

describe('comLembreteDeResposta', () => {
  it('transferência que deu certo ganha o lembrete e mantém o resto', () => {
    expect(comLembreteDeResposta({ sucesso: true })).toEqual({ sucesso: true, lembrete: LEMBRETE_TRANSFERENCIA })
  })

  it('o lembrete diz que o texto anterior não foi enviado', () => {
    expect(LEMBRETE_TRANSFERENCIA).toMatch(/NÃO foi enviado/)
  })

  it('falha na transferência passa como veio (sem fingir que um atendente vai responder)', () => {
    expect(comLembreteDeResposta({ erro: true, mensagem: 'x' })).toEqual({ erro: true, mensagem: 'x' })
    expect(comLembreteDeResposta({ error: 'x' })).toEqual({ error: 'x' })
    expect(comLembreteDeResposta({ sucesso: false })).toEqual({ sucesso: false })
  })

  it('resultado que não é objeto não quebra', () => {
    expect(comLembreteDeResposta(null)).toBeNull()
    expect(comLembreteDeResposta('ok')).toBe('ok')
  })
})

describe('recuperarValorPerdido', () => {
  const antes = 'Fazemos sim! PCR de Babesia: R$ 360 no PIX ou R$ 380 no cartão.'
  const final = 'Um atendente responde em breve! 😊'

  it('preço escrito antes da transferência volta para a resposta', () => {
    expect(recuperarValorPerdido(antes, final)).toBe(`${antes}\n\n${final}`)
  })

  it('resposta final que já tem valor não é mexida (sem repetir preço)', () => {
    const comValor = 'PCR de Babesia: R$ 360 no PIX. Um atendente continua.'
    expect(recuperarValorPerdido(antes, comValor)).toBe(comValor)
  })

  it('texto anterior sem preço (ou vazio) não é recuperado', () => {
    expect(recuperarValorPerdido('Vou verificar com a equipe.', final)).toBe(final)
    expect(recuperarValorPerdido('', final)).toBe(final)
  })
})
