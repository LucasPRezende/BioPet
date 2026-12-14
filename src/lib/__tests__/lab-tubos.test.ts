import { describe, it, expect } from 'vitest'
import {
  sugerirTubo, amostrasDoExame, planejarTubos, resumoTubos, montarEtiquetas, emFolhas,
  ETIQUETAS_POR_FOLHA, ehTipoTubo, type ItemParaTubo,
} from '../lab-tubos'

const tubo = (nome: string, categoria: string | null = null, tubos: string[] | null = null) =>
  sugerirTubo({ nome, categoria, tubos })

describe('sugerirTubo — pelo nome', () => {
  it.each([
    ['Hemograma completo+ pesquisa de Hematozoários em capa leucocitária', 'edta'],
    ['Contagem de Reticulócitos', 'edta'],
    ['Coombs direto', 'edta'],
    ['ACTH ENDÓGENO (CANINO/FELINO - CLIA)', 'edta'],
    ['GLICOHEMOGLOBINA - HEMOGLOBINA GLICOSILADA', 'edta'],
    ['Coagulograma', 'citrato'],
    ['DIMERO - D', 'citrato'],
    ['Fibrinogênio', 'citrato'],
    ['Glicose', 'fluoreto'],
    ['GLICOSE - GLICEMIA (SORO)', 'soro'],
    ['Creatinina Sérica', 'soro'],
    ['Creatinina Urinária', 'urina'],
    ['RELAÇÃO CORTISOL CREATININA URINÁRIA (UCCR)', 'urina'],
    ['Urocultura com antibiograma', 'urina'],
    ['Parasitológico de fezes', 'fezes'],
    ['Cultura e antibiograma', 'swab'],
    ['Histopatológico', 'formol'],
    ['Imunoistoquímica - 1 marcador', 'parafina'],
    ['Citologia', 'lamina'],
  ])('%s → %s', (nome, esperado) => {
    const s = tubo(nome)
    expect(s.tubos).toEqual([esperado])
    expect(s.origem).toBe('nome')
  })

  it('"cianocobalamina" não vira lâmina (palavra inteira)', () => {
    expect(tubo('VITAMINA B12 - CIANOCOBALAMINA', 'Bioquímica').tubos).toEqual(['soro'])
  })

  it('PCR usa a amostra do agente: diarreia → fezes, respiratório → swab, hemoparasita → EDTA', () => {
    expect(tubo('Painel diarreia canina básico', 'BIOLOGIA MOLECULAR/PCR').tubos).toEqual(['fezes'])
    expect(tubo('Painel respiratório felino básico', 'BIOLOGIA MOLECULAR/PCR').tubos).toEqual(['swab'])
    expect(tubo('Painel hemoparasitas canino básico I', 'BIOLOGIA MOLECULAR/PCR').tubos).toEqual(['edta'])
  })

  it('perfil com hemograma e bioquímica pede os dois tubos', () => {
    expect(tubo('Perfil renal com hemograma (ureia, creatinina)', 'Perfis Promocionais').tubos).toEqual(['edta', 'soro'])
  })

  it('perfil só de bioquímica pede só soro (sem EDTA)', () => {
    expect(tubo('Perfil 1: TGO + TGP', 'Perfis Promocionais').tubos).toEqual(['soro'])
    expect(tubo('Perfil 7: Amilase + Lipase', 'Perfis Promocionais').tubos).toEqual(['soro'])
  })

  it('perfil com EAS e fezes inclui pote de urina e de fezes', () => {
    expect(tubo('Perfil 17: Hemograma + Ureia + Crea+ TGO +TGP + EAS + Fezes', 'Perfis Promocionais').tubos)
      .toEqual(['edta', 'soro', 'urina', 'fezes'])
  })

  it('perfil de urina/cultura não pede soro à toa', () => {
    expect(tubo('Perfil 20:EAS+Cultura/Antibiograma', 'Perfis Promocionais').tubos).toEqual(['urina'])
    expect(tubo('Perfil 21: Citologico Auricular+Cultura/Antibiograma', 'Perfis Promocionais').tubos).not.toContain('soro')
  })
})

describe('sugerirTubo — categoria, cadastro e sem pista', () => {
  it('categoria decide quando o nome não diz', () => {
    expect(tubo('ALT (TGP)', 'BIOQUÍMICAS')).toEqual({ tubos: ['soro'], origem: 'categoria' })
    expect(tubo('T4 livre (RIE)', 'HORMÔNIOS')).toEqual({ tubos: ['soro'], origem: 'categoria' })
    expect(tubo('TSHc (CLIA)', 'INVESTIGAÇÃO DA FUNÇÃO TIREOIDIANA')).toEqual({ tubos: ['soro'], origem: 'categoria' })
    expect(tubo('Leptospirose Triagem', 'SOROLOGIAS')).toEqual({ tubos: ['soro'], origem: 'categoria' })
  })

  it('correção do catálogo vence a regra', () => {
    expect(tubo('Hemograma', 'HEMATOLOGIA', ['soro'])).toEqual({ tubos: ['soro'], origem: 'cadastro' })
  })

  it('valor inválido no cadastro é ignorado', () => {
    expect(tubo('Hemograma', 'HEMATOLOGIA', ['xyz'])).toEqual({ tubos: ['edta'], origem: 'nome' })
  })

  it('sem pista nenhuma fica sem tubo', () => {
    expect(tubo('Exame misterioso', 'Outros')).toEqual({ tubos: [], origem: 'nenhuma' })
  })

  it('ehTipoTubo', () => {
    expect(ehTipoTubo('edta')).toBe(true)
    expect(ehTipoTubo('roxo')).toBe(false)
  })
})

describe('amostrasDoExame', () => {
  it.each([
    ['SUPRESSÃO DEXAMETASONA (3 AMOSTRAS – T0H/ T4H/ T8H*) RIE', ['T0H', 'T4H', 'T8H']],
    ['SUPRESSÃO DEXAMETASONA 2000 (2 AMOSTRAS T0H/ T8HCLIA)', ['T0H', 'T8H']],
    ['ALDOSTERONA BASAL E PÓS-ACTH (RIE)', ['Basal', 'Pós']],
    ['CORTISOL PRÉ TRILOSTANO E 3 HORAS PÓS-TRILOSTANO', ['Pré', 'Pós']],
    ['Teste de supressão c/ dexametasona (cão/gato) com 2 dosagens (RIE)', ['1 de 2', '2 de 2']],
    ['Teste de supressão c/ dexametasona (cão/gato) com tres dosagens', ['1 de 3', '2 de 3', '3 de 3']],
    ['ALDOSTERONA (1 AMOSTRA - BASAL OU PÓS-ACTH - RIE)', []],
    ['CORTISOL BASAL (CLIA)', []],
  ])('%s', (nome, esperado) => {
    expect(amostrasDoExame(nome)).toEqual(esperado)
  })
})

const item = (nome: string, categoria: string, lab: [number, string], tubos: string[] | null = null): ItemParaTubo =>
  ({ nome, categoria, tubos, laboratorio_id: lab[0], lab_nome: lab[1] })
const LABOCANI: [number, string] = [3, 'Labocani']
const HORMONALLE: [number, string] = [2, 'Hormonalle']

describe('planejarTubos', () => {
  it('mesmo tubo no mesmo lab vira um tubo só', () => {
    const r = planejarTubos([
      item('ALT (TGP)', 'BIOQUÍMICAS', LABOCANI),
      item('Creatinina Sérica', 'BIOQUÍMICAS', LABOCANI),
      item('Hemograma', 'HEMATOLOGIA', LABOCANI),
    ])
    expect(r.map(x => [x.lab_nome, x.tubo, x.exames])).toEqual([
      ['Labocani', 'edta', ['Hemograma']],
      ['Labocani', 'soro', ['ALT (TGP)', 'Creatinina Sérica']],
    ])
  })

  it('labs diferentes nunca dividem tubo', () => {
    const r = planejarTubos([
      item('ALT (TGP)', 'BIOQUÍMICAS', LABOCANI),
      item('T4T (RIE)', 'INVESTIGAÇÃO DA FUNÇÃO TIREOIDIANA', HORMONALLE),
    ])
    expect(r.map(x => [x.lab_nome, x.tubo])).toEqual([['Hormonalle', 'soro'], ['Labocani', 'soro']])
  })

  it('exame com várias coletas ganha um tubo por amostra', () => {
    const r = planejarTubos([item('ALDOSTERONA BASAL E PÓS-ACTH (RIE)', 'INVESTIGAÇÃO DAS DOENÇAS ADRENAIS', HORMONALLE)])
    expect(r.map(x => x.amostra)).toEqual(['Basal', 'Pós'])
    expect(r.every(x => x.tubo === 'soro')).toBe(true)
  })

  it('lâmina e formol são um por exame', () => {
    const r = planejarTubos([
      item('Citologia', 'ANATOMIA PATOLÓGICA', LABOCANI),
      item('Citologia de ouvido', 'ANATOMIA PATOLÓGICA', LABOCANI),
    ])
    expect(r).toHaveLength(2)
  })

  it('perfil com dois tubos entra nos dois e junta com o que já existe', () => {
    const r = planejarTubos([
      item('Perfil check-up com hemograma', 'Perfis Promocionais', LABOCANI),
      item('ALT (TGP)', 'BIOQUÍMICAS', LABOCANI),
    ])
    expect(r.map(x => [x.tubo, x.exames.length])).toEqual([['edta', 1], ['soro', 2]])
  })

  it('tubo pela categoria ou sem tubo marca "conferir"', () => {
    const r = planejarTubos([
      item('ALT (TGP)', 'BIOQUÍMICAS', LABOCANI),
      item('Exame misterioso', 'Outros', LABOCANI),
    ])
    expect(r.find(x => x.tubo === 'soro')?.conferir).toBe(true)
    expect(r.find(x => x.tubo === null)?.conferir).toBe(true)
  })

  it('resumo por lab', () => {
    const r = planejarTubos([
      item('ALT (TGP)', 'BIOQUÍMICAS', LABOCANI),
      item('Hemograma', 'HEMATOLOGIA', LABOCANI),
      item('ALDOSTERONA BASAL E PÓS-ACTH (RIE)', 'INVESTIGAÇÃO DAS DOENÇAS ADRENAIS', HORMONALLE),
    ])
    expect(resumoTubos(r)).toBe('Hormonalle: 2 Soro · Labocani: 1 Roxo EDTA, 1 Soro')
  })
})

describe('etiquetas', () => {
  it('uma etiqueta por recipiente, com lab, tubo e numeração', () => {
    const r = planejarTubos([
      item('Hemograma', 'HEMATOLOGIA', LABOCANI),
      item('T4T (RIE)', 'INVESTIGAÇÃO DA FUNÇÃO TIREOIDIANA', HORMONALLE),
    ])
    const e = montarEtiquetas(r, { pedidoId: 7, pet: 'Rex', especie: 'Cão', tutor: 'Ana', data: '08/12/2026' })
    expect(e.map(x => [x.numero, x.total, x.lab, x.tubo])).toEqual([
      [1, 2, 'Hormonalle', 'Tubo vermelho/amarelo (soro)'],
      [2, 2, 'Labocani', 'Tubo roxo (EDTA)'],
    ])
  })

  it('folha 10x15 com 7 faixas', () => {
    expect(ETIQUETAS_POR_FOLHA).toBe(7)
    expect(emFolhas(Array.from({ length: 15 }, (_, i) => i)).map(f => f.length)).toEqual([7, 7, 1])
  })
})
