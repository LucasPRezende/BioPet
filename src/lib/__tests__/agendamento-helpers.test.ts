import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('@/lib/mp-preference', () => ({
  gerarPreferenciaMp:   vi.fn(async () => ({ init_point: 'https://mp/novo' })),
  expirarPreferenciaMp: vi.fn(async () => {}),
}))
vi.mock('@/lib/pix-token', () => ({ gerarPixToken: () => 'token-novo' }))

import { fake } from './fake-supabase'
import { gerarPreferenciaMp, expirarPreferenciaMp } from '@/lib/mp-preference'
import {
  precificarExames,
  recalcularTotal,
  reprecificarAgendamento,
  verificarConflito,
  reconciliarLinkPagamento,
  type EstadoPagamento,
} from '@/lib/agendamento-helpers'

// Regras 4.1, 4.5, 4.8–4.10, 4.B, 5.3, 5.4 e 6.3–6.4 de docs/REGRAS_DE_NEGOCIO.md

const ULTRA = {
  tipo_exame: 'Ultrassom Abdominal', varia_por_horario: true,
  preco_pix_comercial: 180, preco_cartao_comercial: 190,
  preco_pix_fora_horario: 240, preco_cartao_fora_horario: 250,
}
const SEG = '2026-10-19'  // segunda-feira
const SAB = '2026-10-17'

beforeEach(() => {
  fake.reset()
  fake.tabelas.comissoes_exame = [ULTRA]
  vi.mocked(gerarPreferenciaMp).mockClear()
  vi.mocked(expirarPreferenciaMp).mockClear()
})

const ultra = (extra: Record<string, unknown> = {}) => ({
  tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 1, ...extra,
})
const opts = (extra: Record<string, unknown> = {}) => ({
  forma: 'pix' as const, gratuito: false, bio: [], dataHora: `${SEG}T10:00`, encaixe: false, ...extra,
})

describe('precificarExames — o backend decide o preço', () => {
  it('ignora o valor e o horário especial mandados pelo cliente', async () => {
    const [e] = await precificarExames([ultra({ valor: 1, horario_especial: false })], opts({ dataHora: `${SAB}T10:00` }))
    expect(e.valor).toBe(240)
    expect(e.horario_especial).toBe(true)
  })

  it('horário comercial cobra o comercial; cartão cobra preço de cartão', async () => {
    expect((await precificarExames([ultra()], opts()))[0].valor).toBe(180)
    expect((await precificarExames([ultra()], opts({ forma: 'cartao' })))[0].valor).toBe(190)
  })

  it('exame que passa do fechamento vira especial', async () => {
    const [e] = await precificarExames([ultra({ duracao_minutos: 60 })], opts({ dataHora: `${SEG}T16:30` }))
    expect(e.valor).toBe(240)
  })

  it('feriado cadastrado vira especial', async () => {
    fake.tabelas.feriados = [{ data: SEG }]
    expect((await precificarExames([ultra()], opts()))[0].valor).toBe(240)
  })

  it('aplica o desconto por exame, sem deixar negativo', async () => {
    expect((await precificarExames([ultra({ desconto: 30 })], opts()))[0].valor).toBe(150)
    expect((await precificarExames([ultra({ desconto: 999 })], opts()))[0].valor).toBe(0)
  })

  it('gratuito zera tudo, inclusive o desconto', async () => {
    const [e] = await precificarExames([ultra({ desconto: 30 })], opts({ gratuito: true }))
    expect(e.valor).toBe(0)
    expect(e.desconto).toBe(0)
  })

  it('exame sem preço cadastrado usa o valor enviado', async () => {
    const [e] = await precificarExames([{ tipo_exame: 'Exame Novo', duracao_minutos: 30, valor: 77 }], opts())
    expect(e.valor).toBe(77)
  })

  it('bioquímica é a soma dos sub-exames pela forma', async () => {
    const bio = [
      { bioquimica_exame_id: 1, valor_pix: 30, valor_cartao: 35, comissao: 5 },
      { bioquimica_exame_id: 2, valor_pix: 25, valor_cartao: 28, comissao: 5 },
    ]
    const exame = { tipo_exame: 'Bioquímica', duracao_minutos: 10, valor: 0 }
    expect((await precificarExames([exame], opts({ bio })))[0].valor).toBe(55)
    expect((await precificarExames([exame], opts({ bio, forma: 'cartao' })))[0].valor).toBe(63)
  })

  it('pagamento pela clínica: a BioPet recebe preço − comissão da clínica', async () => {
    const testesRapidos = [{ teste_rapido_id: 1, valor_pix: 100, valor_cartao: 110, comissao: 20 }]
    const exame = { tipo_exame: 'Teste Rápido', duracao_minutos: 15, valor: 0 }
    expect((await precificarExames([exame], opts({ testesRapidos, pagamentoClinica: true })))[0].valor).toBe(80)
    // Tutor pagando a BioPet: preço cheio (a comissão vira devida à clínica, não abate)
    expect((await precificarExames([exame], opts({ testesRapidos })))[0].valor).toBe(100)
  })
})

describe('recalcularTotal', () => {
  it('total = soma dos exames', async () => {
    fake.tabelas.agendamentos = [{ forma_pagamento: 'pix' }]
    fake.tabelas.agendamento_exames = [{ valor: 180 }, { valor: 55 }]
    expect(await recalcularTotal(1)).toBe(235)
    expect(fake.updatesDe('agendamentos')).toEqual([{ valor: 235 }])
  })

  it('gratuito é 0 sem somar, gravado como null', async () => {
    fake.tabelas.agendamentos = [{ forma_pagamento: 'Gratuito' }]
    fake.tabelas.agendamento_exames = [{ valor: 180 }]
    expect(await recalcularTotal(1)).toBe(0)
    expect(fake.updatesDe('agendamentos')).toEqual([{ valor: null }])
  })
})

describe('reprecificarAgendamento — edição pela equipe (4.B)', () => {
  const ag = (extra: Record<string, unknown> = {}) => ({
    data_hora: `${SEG}T10:00:00`, encaixe: false, forma_pagamento: 'pix',
    pagamento_responsavel: 'tutor', is_revisao: false, ...extra,
  })
  const exameGravado = (extra: Record<string, unknown> = {}) => ({
    id: 1, tipo_exame: 'Ultrassom Abdominal', duracao_minutos: 30, valor: 1, desconto: 0, descricao: null, ...extra,
  })

  it('exame adicionado com valor errado da tela volta para o preço da tabela', async () => {
    fake.tabelas.agendamentos = [ag()]
    fake.tabelas.agendamento_exames = [exameGravado({ valor: 1 })]
    await reprecificarAgendamento(9)
    expect(fake.updatesDe('agendamento_exames')).toEqual([{ valor: 180, desconto: 0, horario_especial: false }])
  })

  it('mantém o desconto gravado', async () => {
    fake.tabelas.agendamentos = [ag()]
    fake.tabelas.agendamento_exames = [exameGravado({ desconto: 30 })]
    await reprecificarAgendamento(9)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 150, desconto: 30 })
  })

  it('mudou para sábado: cobra o especial', async () => {
    fake.tabelas.agendamentos = [ag({ data_hora: `${SAB}T10:00:00` })]
    fake.tabelas.agendamento_exames = [exameGravado()]
    await reprecificarAgendamento(9)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 240, horario_especial: true })
  })

  it('cartão cobra preço de cartão; clínica paga sempre PIX', async () => {
    fake.tabelas.agendamentos = [ag({ forma_pagamento: 'cartao' })]
    fake.tabelas.agendamento_exames = [exameGravado()]
    await reprecificarAgendamento(9)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 190 })

    fake.updates = []
    fake.tabelas.agendamentos = [ag({ forma_pagamento: 'cartao', pagamento_responsavel: 'clinica' })]
    await reprecificarAgendamento(9)
    expect(fake.updatesDe('agendamento_exames')[0]).toMatchObject({ valor: 180 })
  })

  it('revisão não é recalculada pela tabela', async () => {
    fake.tabelas.agendamentos = [ag({ is_revisao: true })]
    fake.tabelas.agendamento_exames = [exameGravado()]
    expect(await reprecificarAgendamento(9)).toBeNull()
    expect(fake.updates).toHaveLength(0)
  })

  it('agendamento antigo sem linhas de exame não tem o total zerado', async () => {
    fake.tabelas.agendamentos = [ag()]
    fake.tabelas.agendamento_exames = []
    expect(await reprecificarAgendamento(9)).toBeNull()
    expect(fake.updates).toHaveLength(0)
  })
})

describe('verificarConflito', () => {
  const existente = { id: 7, data_hora: `${SEG}T10:00:00`, duracao_minutos: 30, encaixe: false }

  it('acusa sobreposição de horário', async () => {
    fake.tabelas.agendamentos = [existente]
    expect(await verificarConflito(`${SEG}T10:15`, 30)).toBe(7)
    expect(await verificarConflito(`${SEG}T09:45`, 30)).toBe(7)
  })

  it('encostar no fim ou no início não é conflito', async () => {
    fake.tabelas.agendamentos = [existente]
    expect(await verificarConflito(`${SEG}T10:30`, 30)).toBeNull()
    expect(await verificarConflito(`${SEG}T09:30`, 30)).toBeNull()
  })

  it('encaixe existente só é ignorado quando pedido', async () => {
    fake.tabelas.agendamentos = [{ ...existente, encaixe: true }]
    expect(await verificarConflito(`${SEG}T10:00`, 30)).toBe(7)
    expect(await verificarConflito(`${SEG}T10:00`, 30, { ignorarEncaixe: true })).toBeNull()
  })

  it('falha na consulta dá erro em vez de liberar o horário', async () => {
    fake.erros.agendamentos = 'timeout'
    await expect(verificarConflito(`${SEG}T10:00`, 30)).rejects.toThrow(/verificarConflito/)
  })
})

describe('reconciliarLinkPagamento', () => {
  const base: EstadoPagamento = {
    forma_pagamento: 'cartao', entrega_pagamento: 'link', pagamento_responsavel: 'tutor',
    valor: 180, status_pagamento: 'pendente',
    mp_preference_id: 'pref-antiga', mp_init_point: 'https://mp/antigo', pix_token: null,
  }

  it('já pago: não mexe em nada', async () => {
    await reconciliarLinkPagamento(1, base, { ...base, valor: 250, status_pagamento: 'pago' })
    expect(expirarPreferenciaMp).not.toHaveBeenCalled()
    expect(gerarPreferenciaMp).not.toHaveBeenCalled()
    expect(fake.updates).toHaveLength(0)
  })

  it('cartão com o mesmo valor mantém o link', async () => {
    await reconciliarLinkPagamento(1, base, { ...base })
    expect(gerarPreferenciaMp).not.toHaveBeenCalled()
  })

  it('cartão com valor novo expira o link antigo e gera outro', async () => {
    await reconciliarLinkPagamento(1, base, { ...base, valor: 240 })
    expect(expirarPreferenciaMp).toHaveBeenCalledWith('pref-antiga')
    expect(gerarPreferenciaMp).toHaveBeenCalledWith(1)
  })

  it('falha ao gerar no Mercado Pago deixa sem link, sem derrubar a edição', async () => {
    vi.mocked(gerarPreferenciaMp).mockRejectedValueOnce(new Error('MP fora'))
    await reconciliarLinkPagamento(1, base, { ...base, valor: 240 })
    expect(fake.updatesDe('agendamentos')).toEqual([{ mp_init_point: null, mp_preference_id: null, pix_token: null }])
  })

  it('cartão que virou PIX expira o MP e cria o link PIX', async () => {
    await reconciliarLinkPagamento(1, base, { ...base, forma_pagamento: 'pix' })
    expect(expirarPreferenciaMp).toHaveBeenCalledWith('pref-antiga')
    const [upd] = fake.updatesDe('agendamentos')
    expect(upd.pix_token).toBe('token-novo')
    expect(upd.mp_preference_id).toBeNull()
    expect(String(upd.mp_init_point)).toMatch(/\/pagamento\/pix\/token-novo$/)
  })

  it.each([
    ['presencial', { entrega_pagamento: 'presencial' }],
    ['gratuito',   { forma_pagamento: 'gratuito' }],
    ['clínica',    { pagamento_responsavel: 'clinica' }],
  ])('virou %s: expira e limpa o link', async (_, mudanca) => {
    await reconciliarLinkPagamento(1, base, { ...base, ...mudanca })
    expect(expirarPreferenciaMp).toHaveBeenCalledWith('pref-antiga')
    expect(fake.updatesDe('agendamentos')).toEqual([{ mp_init_point: null, mp_preference_id: null, pix_token: null }])
  })
})
