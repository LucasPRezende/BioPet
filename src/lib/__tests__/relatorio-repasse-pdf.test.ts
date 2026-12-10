// Relatório de repasse às clínicas (Dashboard → Relatório de repasse → "Imprimir /
// Salvar PDF"): o valor não pode sair cortado no PDF.
//
// Bug (10/12/2026): todas as células da tabela eram whitespace-nowrap. Um exame
// com nome comprido alargava a tabela além da folha A4 e o contêiner da folha
// (overflow-hidden) cortava as colunas Valor/Status. Os cards de total também
// estouravam com valores de 5 dígitos em text-xl.
import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  TabelaRelatorio,
  CardTotal,
  CELULA_TEXTO,
  CELULA_FIXA,
  type LinhaRelatorio,
} from '@/components/RelatorioRepasseTabela'

const EXAME_LONGO =
  'Ultrassonografia Abdominal Total + Bioquímica Completa (ALT, AST, FA, GGT, Ureia, Creatinina) + Hemograma'

const linha: LinhaRelatorio = {
  id: 1,
  data: '05/12/26',
  pet: 'Thor',
  tutor: 'Maria',
  exame: EXAME_LONGO,
  valor: 'R$ 12.345,67',
  status: 'Pendente',
  statusClasse: 'bg-indigo-50',
}

function classesDaColuna(html: string, col: string): string[] {
  const m = html.match(new RegExp(`<td data-col="${col}" class="([^"]*)"`))
  if (!m) throw new Error(`coluna ${col} não encontrada`)
  return m[1].split(/\s+/)
}

function contemTodas(classes: string[], esperado: string) {
  for (const c of esperado.split(/\s+/)) expect(classes).toContain(c)
}

describe('relatório de repasse — PDF não corta valores', () => {
  const html = renderToStaticMarkup(createElement(TabelaRelatorio, { colunaValor: 'Valor', linhas: [linha] }))

  it('colunas de texto livre (pet, tutor, exame) quebram linha em vez de alargar a tabela', () => {
    for (const col of ['pet', 'tutor', 'exame']) {
      const classes = classesDaColuna(html, col)
      expect(classes).not.toContain('whitespace-nowrap')
      contemTodas(classes, CELULA_TEXTO)
    }
  })

  it('valor, data e status ficam inteiros numa linha só', () => {
    for (const col of ['data', 'valor', 'status']) {
      contemTodas(classesDaColuna(html, col), CELULA_FIXA)
    }
    expect(html).toContain('R$ 12.345,67')
    expect(html).toContain(EXAME_LONGO)
  })

  it('nada dentro da tabela corta conteúdo na impressão', () => {
    const recortes = [...html.matchAll(/class="([^"]*overflow-(?:hidden|x-auto|auto)[^"]*)"/g)]
    for (const [, classes] of recortes) {
      expect(classes.split(/\s+/)).toContain('print:overflow-visible')
    }
  })

  it('card de total diminui a fonte na impressão e não deixa o valor vazar do card', () => {
    const card = renderToStaticMarkup(createElement(CardTotal, { rotulo: 'Valor total', valor: 'R$ 123.456,78', tom: 'gray' }))
    const valor = card.match(/<p data-valor="[^"]*" class="([^"]*)"/)?.[1].split(/\s+/) ?? []
    expect(valor).not.toContain('text-xl')
    expect(valor).toContain('print:text-base')
    expect(valor).toContain('[overflow-wrap:anywhere]')
    expect(card).toMatch(/^<div class="min-w-0 /)
    expect(card).toContain('R$ 123.456,78')
  })

  it('a folha do relatório não recorta o conteúdo na impressão e usa a tabela/cards acima', () => {
    const pagina = readFileSync(
      fileURLToPath(new URL('../../app/admin/relatorio/repasse/page.tsx', import.meta.url)),
      'utf-8',
    )
    const folha = pagina.match(/<div data-folha className="([^"]*)"/)?.[1].split(/\s+/) ?? []
    expect(folha).toContain('print:overflow-visible')
    // As tabelas e cards do relatório vêm do componente testado aqui, não de
    // marcação copiada que pode voltar a ser nowrap.
    expect(pagina).not.toMatch(/<table/)
    expect(pagina).not.toMatch(/text-xl/)
    expect(pagina.match(/<TabelaRelatorio/g)?.length).toBe(2)
  })
})
