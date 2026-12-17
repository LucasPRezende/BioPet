import { describe, it, expect } from 'vitest'
import { classificarMidia, montarTextoMidia } from '@/lib/agente/midia-texto'

describe('classificarMidia — linha "TIPO:" do Gemini', () => {
  it('lê os quatro tipos e tira a linha do corpo', () => {
    expect(classificarMidia('TIPO: ENCAMINHAMENTO\nUltrassom abdominal')).toEqual({
      tipo: 'ENCAMINHAMENTO',
      corpo: 'Ultrassom abdominal',
    })
    expect(classificarMidia('TIPO: COMPROVANTE\nPix de R$ 180').tipo).toBe('COMPROVANTE')
    expect(classificarMidia('tipo: resultado\nHemograma do Anakin').tipo).toBe('RESULTADO')
    expect(classificarMidia('TIPO: OUTRO\nFoto do pet').tipo).toBe('OUTRO')
  })

  it('sem a linha TIPO assume ENCAMINHAMENTO (comportamento anterior)', () => {
    expect(classificarMidia('Ultrassom abdominal total').tipo).toBe('ENCAMINHAMENTO')
  })
})

describe('montarTextoMidia — o que a IA lê para cada tipo de arquivo', () => {
  // Caso Quezia/Anakin (13/11/2026): hemograma e bioquímica anexados como
  // contexto viraram "pedido de bioquímica" e a IA escalou sem responder o ultrassom.
  it('RESULTADO de exame já feito NÃO é pedido de agendamento', () => {
    const t = montarTextoMidia(
      'PDF',
      'TIPO: RESULTADO\nResultado de exame laboratorial (Hemograma) do pet Anakin.',
      'P24-Hemog_35200_Anakin.pdf',
    )
    expect(t).toMatch(/RESULTADO de exame já realizado/)
    expect(t).toMatch(/NÃO é um pedido de agendamento nem de bioquímica/)
    expect(t).toMatch(/NÃO interprete o resultado/)
    expect(t).toMatch(/Hemograma/)
    expect(t).toMatch(/P24-Hemog_35200_Anakin\.pdf/)
    expect(t).not.toMatch(/para AGENDAR o\(s\) exame/)
  })

  it('ENCAMINHAMENTO continua sendo pedido de agendamento', () => {
    const t = montarTextoMidia('imagem', 'TIPO: ENCAMINHAMENTO\nUltrassom abdominal total', undefined)
    expect(t).toMatch(/encaminhamento veterinário por imagem para AGENDAR/)
    expect(t).toMatch(/Ultrassom abdominal total/)
  })

  it('OUTRO segue como antes (tratado como encaminhamento, o lado seguro)', () => {
    const t = montarTextoMidia('PDF', 'TIPO: OUTRO\nCartaz de rifa solidária')
    expect(t).toMatch(/para AGENDAR/)
    expect(t).toMatch(/Cartaz de rifa/)
  })

  it('COMPROVANTE só manda agradecer, sem repassar a análise do arquivo', () => {
    const t = montarTextoMidia('imagem', 'TIPO: COMPROVANTE\nPix de R$ 180 para BioPet', 'pix.jpg')
    expect(t).toMatch(/COMPROVANTE de pagamento/)
    expect(t).toMatch(/AGRADEÇA/)
    expect(t).not.toMatch(/R\$ 180/)
    expect(t).toMatch(/pix\.jpg/)
  })
})
