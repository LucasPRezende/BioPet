import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { PDFDocument, degrees } from 'pdf-lib'

vi.mock('@/lib/supabase', async () => (await import('./financeiro-clinicas-espiao')).moduloEspiao)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

const gerados: [FechamentoClinicaData, ComprovanteAnexo[] | undefined][] = []
vi.mock('@/lib/generate-fechamento-clinica-pdf', async (original) => ({
  ...(await original<typeof import('@/lib/generate-fechamento-clinica-pdf')>()),
  gerarFechamentoClinicaPDF: async (d: FechamentoClinicaData, c?: ComprovanteAnexo[]) => {
    gerados.push([d, c])
    return Buffer.from('%PDF-fechamento')
  },
}))

import { fake } from './fake-supabase'
import { limparConsultas } from './financeiro-clinicas-espiao'
import { numerarPagamentos } from '@/lib/financeiro-clinicas/pagamentos-numerados'
import type { Lancamento } from '@/lib/financeiro-clinicas/regras'
import {
  AVISO_COMPROVANTE, MAX_PAGINAS_COMPROVANTE, desenharComprovantesPdf, prepararFolhas, type ComprovanteAnexo,
} from '@/lib/fechamento-comprovantes'
import { montarHtmlFechamentoClinica, type FechamentoClinicaData } from '@/lib/generate-fechamento-clinica-pdf'
import { urlFechamentoPdf } from '@/components/financeiro-clinicas/util'
import { GET } from '@/app/api/admin/financeiro-clinicas/clinica/[id]/fechamento/route'

// Fechamento com comprovantes (16.17): pagamentos numerados, quadro do mês e
// comprovantes anexados com links internos.

const DEZ = { inicio: '2026-12-01', fim: '2026-12-31' }

const lanc = (p: Partial<Lancamento> & { id: number }): Lancamento => ({
  clinica_id: 7, conta: 'comissao', tipo: 'pagamento', valor: 100, data: '2026-12-10', forma: 'pix',
  status: 'confirmado', comprovante_arquivo: null, observacao: null, cancelado_em: null, ...p,
} as Lancamento)

/** PIX de 1.300: aluguel 500 + comissões 900 − desconto 100. */
const DIVIDIDO = [
  lanc({ id: 11, conta: 'aluguel', valor: 500, data: '2026-12-24', grupo_id: 'g1', grupo_total: 1300, comprovante_arquivo: 'a.jpg' }),
  lanc({ id: 12, conta: 'comissao', valor: 800, data: '2026-12-24', grupo_id: 'g1', grupo_total: 1300, comprovante_arquivo: 'a.jpg' }),
  lanc({ id: 13, conta: 'comissao', tipo: 'desconto', forma: null, valor: 100, data: '2026-12-24', grupo_id: 'g1', grupo_total: 1300, observacao: 'Compra de sabonete' }),
]

async function pdfCom(paginas: number, giro = 0): Promise<Buffer> {
  const d = await PDFDocument.create()
  for (let i = 0; i < paginas; i++) {
    const p = d.addPage([300, 600])
    p.drawText(`p${i + 1}`)
    p.setRotation(degrees(giro))
  }
  return Buffer.from(await d.save())
}

describe('numerarPagamentos', () => {
  it('numera por data, com PIX e recibo de dinheiro em contagens separadas', () => {
    const r = numerarPagamentos([
      lanc({ id: 3, data: '2026-12-20' }),
      lanc({ id: 2, data: '2026-12-05', forma: 'dinheiro' }),
      lanc({ id: 1, data: '2026-12-10', conta: 'repasse' }),
    ], DEZ)
    expect(r.map(p => [p.rotulo, p.ancora, p.lancamentoIds])).toEqual([
      ['Recibo nº 1', 'recibo-1', [2]], ['PIX nº 1', 'pix-1', [1]], ['PIX nº 2', 'pix-2', [3]],
    ])
    expect(r.map(p => p.quemPaga)).toEqual(['biopet', 'clinica', 'biopet'])
  })

  it('PIX dividido é um pagamento só, com o valor original, as partes e os descontos', () => {
    const r = numerarPagamentos(DIVIDIDO, DEZ)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({
      rotulo: 'PIX nº 1', total: 1300, dividido: true, arquivo: 'a.jpg', lancamentoIds: [11, 12, 13],
      partes: [{ conta: 'aluguel', valor: 500 }, { conta: 'comissao', valor: 800 }],
      descontos: [{ conta: 'comissao', valor: 100, motivo: 'Compra de sabonete' }],
    })
  })

  it('cancelado, aguardando recibo, saldo inicial, pagamento anterior e outro mês ficam de fora', () => {
    expect(numerarPagamentos([
      lanc({ id: 1, cancelado_em: '2026-12-24T12:00:00Z' }),
      lanc({ id: 2, forma: 'dinheiro', status: 'aguardando_assinatura' }),
      lanc({ id: 3, tipo: 'saldo_inicial', forma: null }),
      lanc({ id: 4, tipo: 'pagamento_anterior', forma: null }),
      lanc({ id: 5, data: '2026-11-30' }),
      lanc({ id: 6, data: '2027-01-01' }),
    ], DEZ)).toEqual([])
  })
})

describe('prepararFolhas', () => {
  const pagamento = numerarPagamentos(DIVIDIDO, DEZ)[0]

  it('foto vira uma folha com a imagem; PDF vira uma folha por página', async () => {
    const r = await prepararFolhas([
      { pagamento, conteudo: Buffer.from('foto'), mime: 'image/jpeg' },
      { pagamento, conteudo: await pdfCom(2), mime: 'application/pdf' },
    ])
    expect(r.map(f => [f.pagina, f.paginas, !!f.imagem, f.pdf?.indice, f.aviso])).toEqual([
      [1, 1, true, undefined, undefined], [1, 2, false, 0, undefined], [2, 2, false, 1, undefined],
    ])
  })

  it('arquivo que não dá para incluir vira folha com aviso, sem derrubar o PDF', async () => {
    const r = await prepararFolhas([
      { pagamento, conteudo: null, mime: 'image/jpeg' },
      { pagamento, conteudo: Buffer.from('x'), mime: 'image/heic' },
      { pagamento, conteudo: Buffer.from('não é pdf'), mime: 'application/pdf' },
    ])
    expect(r.map(f => f.aviso)).toEqual([AVISO_COMPROVANTE.ausente, AVISO_COMPROVANTE.heic, AVISO_COMPROVANTE.ilegivel])
  })

  it('PDF comprido é cortado no limite e avisa', async () => {
    const r = await prepararFolhas([{ pagamento, conteudo: await pdfCom(MAX_PAGINAS_COMPROVANTE + 3), mime: 'application/pdf' }])
    expect(r).toHaveLength(MAX_PAGINAS_COMPROVANTE)
    expect(r[0].aviso).toBe(AVISO_COMPROVANTE.truncado)
    expect(r[1].aviso).toBeUndefined()
  })
})

describe('desenharComprovantesPdf', () => {
  it('desenha só nas folhas de PDF, que são as últimas páginas, sem mudar o total', async () => {
    const pagamento = numerarPagamentos(DIVIDIDO, DEZ)[0]
    const folhas = await prepararFolhas([
      { pagamento, conteudo: Buffer.from('foto'), mime: 'image/jpeg' },
      { pagamento, conteudo: await pdfCom(1, 90), mime: 'application/pdf' },
    ])
    const base = await PDFDocument.create()
    for (let i = 0; i < 4; i++) base.addPage([595, 842]) // 2 do extrato + 2 folhas
    const saida = await PDFDocument.load(await desenharComprovantesPdf(Buffer.from(await base.save()), folhas))
    expect(saida.getPageCount()).toBe(4)
    const temDesenho = saida.getPages().map(p => String(p.node.Resources()?.get(p.doc.context.obj('XObject') as never) ?? p.node.Resources() ?? '').includes('EmbeddedPdfPage'))
    expect(temDesenho).toEqual([false, false, false, true])
  })

  it('sem comprovante em PDF devolve o mesmo arquivo', async () => {
    const buf = Buffer.from('%PDF')
    expect(await desenharComprovantesPdf(buf, [])).toBe(buf)
  })
})

describe('HTML do fechamento', () => {
  const [pagamento] = numerarPagamentos(DIVIDIDO, DEZ)
  const dados: FechamentoClinicaData = {
    clinica_nome: 'Clínica Exemplo', competencia: '2026-12', emitido_em: '2026-12-24T13:00:00Z',
    contas: [
      { conta: 'comissao', titulo: 'Comissões', sentido: 'BioPet deve à clínica', saldoAnterior: 900, saldoFinal: 0, linhas: [
        { data: '2026-12-24', descricao: 'Pagamento', tipo: 'pagamento', valor: 800, saldo: 100, pagamento },
        { data: '2026-12-24', descricao: 'Desconto — Compra de sabonete', tipo: 'pagamento', valor: 100, saldo: 0, pagamento },
      ] },
      { conta: 'aluguel', titulo: 'Aluguel', sentido: 'BioPet deve à clínica', saldoAnterior: 500, saldoFinal: 0, linhas: [
        { data: '2026-12-24', descricao: 'Pagamento', tipo: 'pagamento', valor: 500, saldo: 0, pagamento },
      ] },
    ],
  }
  const texto = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

  it('a parte do PIX dividido mostra o número, o valor original e para onde foi o resto', () => {
    const html = montarHtmlFechamentoClinica(dados)
    const t = texto(html)
    expect(t).toMatch(/Pagamento PIX nº 1 parte do PIX de R\$ 1\.300,00 \(Aluguel R\$ 500,00 \+ Comissões R\$ 800,00\)/)
    expect(t).toContain('Desconto — Compra de sabonete · PIX nº 1')
    // sem comprovantes: nada de link quebrado nem de quadro
    expect(html).not.toContain('href="#')
    expect(html).not.toContain('data-bloco="quadro"')
  })

  it('com comprovantes, todo link interno tem destino e nenhum id se repete', () => {
    const html = montarHtmlFechamentoClinica(dados, {
      pagamentos: [pagamento],
      folhas: [{ pagamento, pagina: 1, paginas: 2 }, { pagamento, pagina: 2, paginas: 2 }],
    })
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])
    const destinos = [...html.matchAll(/href="#([^"]+)"/g)].map(m => m[1])
    expect(ids.sort()).toEqual(['comp-pix-1', 'linha-pix-1'])
    expect(new Set(destinos)).toEqual(new Set(ids))
    expect(texto(html)).toMatch(/PIX nº 1 24\/12\/2026 BioPet Aluguel R\$ 500,00 \+ Comissões R\$ 800,00 Desconto em Comissões: Compra de sabonete, R\$ 100,00 R\$ 1\.300,00/)
  })
})

describe('GET /fechamento', () => {
  let dir = ''
  const pedir = (extra = '') =>
    GET(new NextRequest(`http://localhost/api/admin/financeiro-clinicas/clinica/7/fechamento?mes=2026-12${extra}`,
      { headers: { cookie: 'sys_session=x' } }),
      { params: Promise.resolve({ id: '7' }) })

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] })
    fake.reset(); limparConsultas(); gerados.length = 0
    sessao = { userId: 1, role: 'admin' }
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fech-'))
    vi.stubEnv('COMPROVANTES_STORAGE_DIR', dir)
    await fs.writeFile(path.join(dir, 'a.jpg'), 'foto')
    fake.tabelas.clinicas = [{ id: 7, nome: 'Clínica Exemplo' }]
    fake.tabelas.clinica_lancamentos = [
      ...DIVIDIDO,
      lanc({ id: 9, valor: 1480, data: '2026-12-24', cancelado_em: '2026-12-24T14:00:00Z', comprovante_arquivo: 'velho.jpg' }),
    ]
  })
  afterEach(async () => {
    vi.useRealTimers(); vi.unstubAllEnvs()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('tira os cancelados, numera as linhas e não anexa nada por padrão', async () => {
    const r = await pedir()
    expect(r.status).toBe(200)
    const [d, comp] = gerados[0]
    expect(comp).toBeUndefined()
    expect(JSON.stringify(d)).not.toContain('1480')
    const comissao = d.contas.find(c => c.conta === 'comissao')!
    expect(comissao.linhas.map(l => [l.descricao, l.pagamento?.rotulo])).toEqual([
      ['Pagamento', 'PIX nº 1'], ['Desconto — Compra de sabonete', 'PIX nº 1'],
    ])
  })

  it('com ?comprovantes=1 leva cada comprovante uma vez só', async () => {
    const r = await pedir('&comprovantes=1')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-disposition')).toContain('fechamento-2026-12-com-comprovantes.pdf')
    const comp = gerados[0][1]!
    expect(comp.map(c => [c.pagamento.rotulo, c.conteudo?.toString(), c.mime])).toEqual([['PIX nº 1', 'foto', 'image/jpeg']])
  })

  it('só admin', async () => {
    sessao = { userId: 2, role: 'user' }
    expect((await pedir('&comprovantes=1')).status).toBe(403)
    expect(gerados).toHaveLength(0)
  })

  it('a tela pede a versão certa', () => {
    expect(urlFechamentoPdf(7, '2026-12', true)).toBe('/api/admin/financeiro-clinicas/clinica/7/fechamento?mes=2026-12&comprovantes=1')
  })
})
