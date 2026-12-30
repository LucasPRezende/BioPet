// Portal da clínica: cada uma vê só o que é dela, não cancela exame já feito e
// não grava item sem cobrança.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'tok' }) }) }))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  parseClinicaSession: async () => ({ clinicaId: 10, primeiraSenha: false }),
}))
vi.mock('@/lib/evolution', () => ({ sendWhatsAppText: vi.fn(async () => true) }))

import { fake } from './fake-supabase'
import { sendWhatsAppText } from '@/lib/evolution'
import { filtroAgendamentosDaClinica, laudoEDaClinica } from '@/lib/escopo-clinica'
import { dataHoraValida } from '@/lib/grade-horarios'
import { GET as LAUDOS } from '@/app/api/clinica/laudos/route'
import { GET as VETS } from '@/app/api/clinica/veterinarios/route'
import { POST } from '@/app/api/clinica/agendamentos/route'
import { PATCH } from '@/app/api/clinica/agendamentos/[id]/route'

beforeEach(() => {
  fake.reset()
  vi.mocked(sendWhatsAppText).mockClear()
  vi.useFakeTimers({ now: new Date('2026-10-15T12:00:00Z'), toFake: ['Date'] }) // 09:00 em Brasília
})
afterEach(() => vi.useRealTimers())

describe('de quem é o laudo (regra 1.10)', () => {
  const ag = (clinica_id: number | null, comissao_clinica_id: number | null = null) => ({ clinica_id, comissao_clinica_id })
  it.each([
    ['agendamento dela, vet de fora',              { veterinario_id: 99, agendamentos: ag(10) },       true],
    ['BioPet recebeu, comissão dela',              { veterinario_id: 99, agendamentos: ag(null, 10) }, true],
    ['vet dela, tutor veio direto à BioPet',       { veterinario_id: 7, agendamentos: ag(null) },      true],
    ['vet dela, laudo sem agendamento',            { veterinario_id: 7, agendamentos: null },          true],
    ['vet dela, mas agendamento de outra clínica', { veterinario_id: 7, agendamentos: ag(20) },        false],
    ['vet dela, mas comissão de outra clínica',    { veterinario_id: 7, agendamentos: [ag(null, 20)] }, false],
    ['nem vet nem agendamento dela',               { veterinario_id: 99, agendamentos: ag(null) },     false],
    ['sem vet e sem agendamento',                  { veterinario_id: null, agendamentos: null },       false],
  ])('%s → %#', (_n, laudo, esperado) => {
    expect(laudoEDaClinica(laudo, 10, [7])).toBe(esperado)
  })

  it('o filtro de agendamentos só usa o vet quando não há clínica', () => {
    expect(filtroAgendamentosDaClinica(10, [7, 8])).toBe(
      'clinica_id.eq.10,comissao_clinica_id.eq.10,and(clinica_id.is.null,comissao_clinica_id.is.null,veterinario_id.in.(7,8))')
    expect(filtroAgendamentosDaClinica(10, [])).toBe('clinica_id.eq.10,comissao_clinica_id.eq.10')
  })

  it('lista e contagem escondem o laudo do vet feito por outra clínica', async () => {
    fake.tabelas.veterinarios = [{ id: 7, nome: 'Ana' }]
    fake.tabelas.laudos = [
      { id: 1, criado_em: '2026-10-01', token: 'a', veterinario_id: 7, agendamentos: ag(10) },
      { id: 2, criado_em: '2026-10-03', token: 'b', veterinario_id: 7, agendamentos: ag(20) },
      { id: 3, criado_em: '2026-10-02', token: 'c', veterinario_id: 7, agendamentos: null },
    ]
    const lista = await (await LAUDOS(new NextRequest('http://localhost/api/clinica/laudos'))).json()
    expect(lista.map((l: { id: number }) => l.id)).toEqual([3, 1]) // sem repetir, mais novo antes
    expect(lista[0]).not.toHaveProperty('agendamentos')
    expect((await (await VETS()).json())[0].total_laudos).toBe(2)
  })
})

describe('cancelar pelo portal depois do exame (regra 5.10)', () => {
  const cancelar = (extra: Record<string, unknown>) => {
    fake.tabelas.agendamentos = [{
      id: 5, clinica_id: 10, status: 'agendado', tipo_exame: 'Hemograma', status_pagamento: 'a_receber', forma_pagamento: 'pix', ...extra,
    }]
    return PATCH(new NextRequest('http://localhost/x', { method: 'PATCH' }), { params: Promise.resolve({ id: '5' }) })
  }

  it.each(['2026-10-15T09:00:00', '2026-10-14T10:00:00', '2026-10-14T00:00:00'])('%s já passou: recusa e a dívida fica', async data_hora => {
    const r = await cancelar({ data_hora })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain('já passou')
    expect(fake.updates).toHaveLength(0)
    expect(sendWhatsAppText).not.toHaveBeenCalled()
  })

  it.each(['2026-10-15T09:30:00', '2026-10-15T00:00:00'])('%s ainda não passou (ou é encaixe de hoje): cancela', async data_hora => {
    expect((await cancelar({ data_hora })).status).toBe(200)
  })
})

describe('pedido de agendamento (regra 5.12)', () => {
  const pedir = (extra: Record<string, unknown>) => POST(new NextRequest('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({
      telefone: '24900000002', pet_nome: 'Pipoca', exames: [{ tipo_exame: 'Hemograma' }],
      data_hora: '2026-10-19T10:00:00', pagamento_responsavel: 'tutor', forma_pagamento: 'pix', entrega_pagamento: 'link', ...extra,
    }),
  }))
  beforeEach(() => {
    fake.tabelas.clinicas = [{ id: 10, nome: 'Clínica Exemplo' }]
    fake.tabelas.clinica_exames_permitidos = [{ clinica_id: 10, tipo_exame: 'Hemograma' }]
    fake.tabelas.comissoes_exame = [{ tipo_exame: 'Hemograma', duracao_minutos: 15, preco_pix_comercial: 60 }]
  })

  it('sub-exame sem o grupo não é gravado nem gera comissão', async () => {
    fake.tabelas.testes_rapidos   = [{ id: 2, preco_pix: 100, preco_cartao: 110, comissao: 30, ativo: true }]
    fake.tabelas.bioquimica_exames = [{ id: 3, preco_pix: 10, preco_cartao: 11, comissao: 5, ativo: true }]
    fake.tabelas.exames_pcr       = [{ id: 4, preco_pix: 200, preco_cartao: 210, comissao: 40, ativo: true }]
    const r = await pedir({
      testes_rapidos_selecionados: [{ teste_rapido_id: 2 }], bioquimica_selecionados: [{ bioquimica_exame_id: 3 }], pcr_selecionados: [{ pcr_id: 4 }],
    })
    expect(r.status).toBe(201)
    expect(fake.inserts.map(i => i.tabela).filter(t => /bioquimica|testes|pcr/.test(t))).toEqual([])
  })

  it.each([
    [{ data_hora: '2026-10-19T10:00:00-03:00' }], [{ data_hora: '20261019T100000' }], [{ data_hora: '2026-02-30T10:00:00' }],
    [{ forma_pagamento: 'pix_presencial' }], [{ forma_pagamento: 'Cartão' }], [{ pagamento_responsavel: 'ninguem' }], [{ entrega_pagamento: 'x' }],
  ])('recusa %o sem gravar nada', async extra => {
    expect((await pedir(extra)).status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
  })

  it('o que o formulário envia quando a clínica paga continua aceito', async () => {
    expect((await pedir({ pagamento_responsavel: 'clinica', forma_pagamento: 'a confirmar', entrega_pagamento: null })).status).toBe(201)
  })

  it('exame permitido, mas desativado ou apagado, é recusado', async () => {
    fake.tabelas.comissoes_exame = []
    const r = await pedir({ exames: [{ tipo_exame: 'Hemograma', valor: 1 }] })
    expect(r.status).toBe(400)
    expect(fake.inserts).toHaveLength(0)
  })

  it('formato da data', () => {
    expect(dataHoraValida('2026-10-19T10:00')).toBe(true)
    expect(dataHoraValida('2026-10-19T24:00:00')).toBe(false)
    expect(dataHoraValida(null)).toBe(false)
  })
})
