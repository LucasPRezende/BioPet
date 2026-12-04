import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 2, role: 'user' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

vi.mock('@/lib/generate-teste-rapido-pdf', () => ({
  generateTesteRapidoPDF: vi.fn(async () => Buffer.from('%PDF-1.4 fake')),
}))
vi.mock('@/lib/pdf-storage', () => ({
  savePdf:   vi.fn(async () => {}),
  deletePdf: vi.fn(async () => {}),
}))
vi.mock('@/lib/laudo-duplicado', () => ({
  jaTemLaudo: vi.fn(async () => false),
}))
const baixarConsumoMock = vi.fn(async () => 18.5)
const consumoTestesMock = vi.fn(async (ids: number[]) => new Map(ids.map(id => [id * 10, 1])))
vi.mock('@/lib/estoque', () => ({
  baixarConsumoLaudo: (...args: unknown[]) => baixarConsumoMock(...(args as [])),
  consumoTestesRapidos: (ids: number[]) => consumoTestesMock(ids),
}))

import { fake } from './fake-supabase'
import { calcularFinanceiroTesteRapido } from '@/lib/teste-rapido-financeiro'
import { POST as GERAR_TR } from '@/app/api/laudos/gerar-teste-rapido/route'

const postTR = (body: Record<string, unknown>) =>
  new NextRequest('http://localhost/api/laudos/gerar-teste-rapido', {
    method: 'POST',
    headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
    body: JSON.stringify({
      pdfData: {
        nome_pet: 'Thor',
        especie: 'Canina',
        resultados: [{ nome: 'Snap 4Dx Plus', status: 'neg' }],
      },
      tutor: 'Ana',
      telefone: '24999990000',
      sexo: 'Macho',
      raca: 'SRD',
      medico_responsavel: 'Dra. Luciana',
      data_laudo: '2026-10-20',
      veterinario_id: null,
      tutor_id: 1,
      pet_id: 1,
      agendamento_id: null,
      ...body,
    }),
  })

beforeEach(() => {
  fake.reset()
  sessao = { userId: 2, role: 'user' }
  baixarConsumoMock.mockClear()
  consumoTestesMock.mockClear()
  // Comissão do laudo vem de comissoes_exame (comissão por beneficiário), não do catálogo de testes
  fake.tabelas.comissoes_exame = [{ tipo_exame: 'Teste Rápido', comissao_laudo: 12 }]
  fake.tabelas.testes_rapidos = [
    { id: 2, preco_pix: 120, comissao: 25 },
    { id: 3, preco_pix: 80,  comissao: 15 },
  ]
})

describe('POST /api/laudos/gerar-teste-rapido — preço e comissão decididos no servidor', () => {
  it('recusa sem sessão (401) e recusa sem testes_ids ou com ID inexistente (400)', async () => {
    sessao = null
    expect((await GERAR_TR(postTR({ testes_ids: [2] }))).status).toBe(401)

    sessao = { userId: 2, role: 'user' }
    expect((await GERAR_TR(postTR({ testes_ids: [] }))).status).toBe(400)
    expect((await GERAR_TR(postTR({ testes_ids: [999] }))).status).toBe(400)
    expect(fake.insertsEm('laudos')).toHaveLength(0)
  })

  it('ignora preco_exame=1 e comissao=99999 enviados pelo cliente e deduplica testes_ids', async () => {
    const res = await GERAR_TR(postTR({
      preco_exame: 1,
      comissao:    99999,
      testes_ids:  [2, 2, 3],
    }))

    expect(res.status).toBe(201)
    const [laudo] = fake.insertsEm('laudos')
    expect(laudo).toMatchObject({
      system_user_id: 2,
      preco_exame:    200, // 120 + 80 do banco (sem dobrar o id 2)
      valor_comissao: 12,  // comissão de laudo (comissoes_exame), não a do body nem a da clínica
    })
    expect(consumoTestesMock).toHaveBeenCalledWith([2, 3])
    expect(baixarConsumoMock).toHaveBeenCalledWith(100, new Map([[20, 1], [30, 1]]), 2)
  })

  it('prioriza o snapshot histórico gravado em agendamento_testes_rapidos quando vinculado a agendamento', async () => {
    fake.tabelas.agendamento_testes_rapidos = [
      { teste_rapido_id: 2, valor_pix: 100, comissao: 20 },
    ]
    const fin = await calcularFinanceiroTesteRapido([2, 3], 55)
    expect(fin).toEqual({
      preco_exame:    180, // 100 (snapshot do id 2) + 80 (catálogo do id 3)
      uniqueIds:      [2, 3],
    })
  })
})
