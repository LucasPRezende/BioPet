import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 1, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

vi.mock('@/lib/estoque', () => ({
  resumoEstoque: async () => [],
  precisaRepor: () => false,
  DIAS_ALERTA_VALIDADE: 30,
}))

import { fake } from './fake-supabase'
import { verificarConflito } from '@/lib/agendamento-helpers'
import { carregarPosicoes } from '@/lib/comissao-saldo'
import { GET as RESUMO_GET } from '@/app/api/admin/dashboard/resumo/route'
import { GET as ALERTAS_GET } from '@/app/api/admin/dashboard/alertas/route'
import { GET as RELATORIO_CLINICAS_GET } from '@/app/api/admin/relatorio/clinicas/route'
import { GET as EXTRACOES_GET } from '@/app/api/admin/extracoes/route'

beforeEach(() => {
  fake.reset()
  sessao = { userId: 1, role: 'admin' }
})

describe('Status "faltou" e "cancelado" — exclusão de conflitos, receitas, repasses e comissões', () => {
  it('verificarConflito ignora agendamentos com status "faltou" ou "cancelado"', async () => {
    fake.tabelas.agendamentos = [
      { id: 1, data_hora: '2026-10-19T10:00:00', duracao_minutos: 30, encaixe: false, status: 'faltou' },
      { id: 2, data_hora: '2026-10-19T10:00:00', duracao_minutos: 30, encaixe: false, status: 'cancelado' },
    ]
    expect(await verificarConflito('2026-10-19T10:00:00', 30)).toBeNull()

    fake.tabelas.agendamentos.push({
      id: 3, data_hora: '2026-10-19T10:00:00', duracao_minutos: 30, encaixe: false, status: 'agendado',
    })
    expect(await verificarConflito('2026-10-19T10:00:00', 30)).toBe(3)
  })

  it('carregarPosicoes e GET /api/admin/extracoes não contabilizam comissão de extração em agendamentos cancelados ou faltas', async () => {
    fake.tabelas.saldo_inicial_comissao = []
    fake.tabelas.pagamentos_comissao = []
    fake.tabelas.laudos = []
    fake.tabelas.veterinarios = [{ id: 5, nome: 'Dr. Marcos', system_user_id: null }]
    fake.tabelas.agendamento_exames = [{ agendamento_id: 1 }, { agendamento_id: 2 }, { agendamento_id: 3 }]
    fake.tabelas.agendamentos = [
      { id: 1, vet_extracao_id: 5, comissao_extracao: 20, status: 'concluído', data_hora: '2026-10-10T10:00:00', tipo_exame: 'Hemogasometria' },
      { id: 2, vet_extracao_id: 5, comissao_extracao: 20, status: 'faltou',    data_hora: '2026-10-11T10:00:00', tipo_exame: 'Hemogasometria' },
      { id: 3, vet_extracao_id: 5, comissao_extracao: 20, status: 'cancelado', data_hora: '2026-10-12T10:00:00', tipo_exame: 'Hemogasometria' },
    ]

    const posicoes = await carregarPosicoes()
    expect(posicoes).toHaveLength(1)
    expect(posicoes[0].devido_extracao).toBe(20)
    expect(posicoes[0].saldo).toBe(20)

    const resExt = await EXTRACOES_GET(new NextRequest('http://localhost/api/admin/extracoes?mes=2026-10&tab=atribuidas', {
      headers: { cookie: 'sys_session=tok' },
    }))
    const jsonExt = await resExt.json()
    expect(jsonExt.dashboard.total_comissao).toBe(20)
    expect(jsonExt.dashboard.total_extracoes).toBe(1)
    expect(jsonExt.extracoes).toHaveLength(1)
  })

  it('GET /api/admin/dashboard/resumo exclui faltou e elimina dupla contagem no breakdown de recebidos e a_receber', async () => {
    fake.tabelas.agendamentos = [
      // Recebidos tutor direto (pago): PIX presencial 100 + PIX link 150 + Cartão presencial 200 + Cartão link 250 = 700
      { id: 1, status: 'concluído', valor: 100, status_pagamento: 'pago', forma_pagamento: 'pix',    entrega_pagamento: 'presencial', pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-05T10:00:00', tutor_id: 1, agendamento_exames: [] },
      { id: 2, status: 'concluído', valor: 150, status_pagamento: 'pago', forma_pagamento: 'pix',    entrega_pagamento: 'link',       pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-05T11:00:00', tutor_id: 2, agendamento_exames: [] },
      { id: 3, status: 'concluído', valor: 200, status_pagamento: 'pago', forma_pagamento: 'cartao', entrega_pagamento: 'presencial', pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-06T10:00:00', tutor_id: 3, agendamento_exames: [] },
      { id: 4, status: 'concluído', valor: 250, status_pagamento: 'pago', forma_pagamento: 'cartao', entrega_pagamento: 'link',       pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-06T11:00:00', tutor_id: 4, agendamento_exames: [] },
      // Repasse de clínica (pago_clinica com forma_pagamento='pix' — antes entrava em pix_* E em clinica_rec!): 300
      { id: 5, status: 'concluído', valor: 300, status_pagamento: 'pago_clinica', forma_pagamento: 'pix', entrega_pagamento: 'presencial', pagamento_responsavel: 'clinica', clinica_id: 10, data_hora: '2026-10-07T10:00:00', tutor_id: 5, agendamento_exames: [] },
      // A receber: tutor presencial com status 'pendente' (antes contava em presencial E link!) = 80; tutor link = 120; clínica = 90 → total 290
      { id: 6, status: 'agendado', valor: 80,  status_pagamento: 'pendente',  forma_pagamento: 'pix', entrega_pagamento: 'presencial', pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-08T10:00:00', tutor_id: 6, agendamento_exames: [] },
      { id: 7, status: 'agendado', valor: 120, status_pagamento: 'a_receber', forma_pagamento: 'pix', entrega_pagamento: 'link',       pagamento_responsavel: 'tutor',   clinica_id: null, data_hora: '2026-10-08T11:00:00', tutor_id: 7, agendamento_exames: [] },
      { id: 8, status: 'agendado', valor: 90,  status_pagamento: 'a_receber', forma_pagamento: 'pix', entrega_pagamento: 'presencial', pagamento_responsavel: 'clinica', clinica_id: 10,   data_hora: '2026-10-08T12:00:00', tutor_id: 8, agendamento_exames: [] },
      // Faltou e Cancelado com valor preenchido → NÃO devem entrar em nenhum indicador
      { id: 9,  status: 'faltou',    valor: 500, status_pagamento: 'cancelado', forma_pagamento: 'pix', entrega_pagamento: 'link', pagamento_responsavel: 'tutor', clinica_id: null, data_hora: '2026-10-09T10:00:00', tutor_id: 9,  agendamento_exames: [] },
      { id: 10, status: 'cancelado', valor: 400, status_pagamento: 'cancelado', forma_pagamento: 'pix', entrega_pagamento: 'link', pagamento_responsavel: 'tutor', clinica_id: null, data_hora: '2026-10-09T11:00:00', tutor_id: 10, agendamento_exames: [] },
    ]

    const res = await RESUMO_GET(new NextRequest('http://localhost/api/admin/dashboard/resumo?inicio=2026-10-01&fim=2026-10-31', {
      headers: { cookie: 'sys_session=tok' },
    }))
    expect(res.status).toBe(200)
    const j = await res.json()

    expect(j.total_agendamentos).toBe(8)
    expect(j.receita_total).toBe(1290)  // 1000 recebidos + 290 a receber (sem os 900 de faltou/cancelado)
    expect(j.total_recebido).toBe(1000)
    expect(j.total_a_receber).toBe(290)

    const b = j.breakdown
    const somaRec = b.pix_presencial_rec + b.pix_link_rec + b.cartao_presencial_rec + b.cartao_link_rec + b.clinica_rec
    const somaARec = b.a_receber_presencial + b.a_receber_link + b.a_receber_clinica
    expect(somaRec).toBe(j.total_recebido)
    expect(somaARec).toBe(j.total_a_receber)
  })

  it('GET /api/admin/relatorio/clinicas e GET /api/admin/dashboard/alertas ignoram agendamentos com status faltou', async () => {
    fake.tabelas.agendamentos = [
      {
        id: 1, status: 'faltou', clinica_id: 10, comissao_clinica_id: null,
        comissao_clinica_confirmada: false, comissao_clinica_em: null,
        valor: 180, status_pagamento: 'a_receber', forma_pagamento: 'pix',
        tipo_exame: 'Ultrassom Abdominal', data_hora: '2026-10-10T10:00:00',
        pagamento_responsavel: 'clinica', repasse_confirmado: false, repasse_em: null,
        clinicas: { nome: 'Clínica A' }, clinica_comissao: null,
        pets: { nome: 'Rex' }, tutores: { nome: 'Ana' },
        agendamento_testes_rapidos: [], agendamento_bioquimica: [],
      },
    ]

    const rClin = await RELATORIO_CLINICAS_GET(new NextRequest('http://localhost/api/admin/relatorio/clinicas?inicio=2026-10-01&fim=2026-10-31', {
      headers: { cookie: 'sys_session=tok' },
    }))
    expect(await rClin.json()).toEqual({ clinicas: [] })

    const rAlert = await ALERTAS_GET(new NextRequest('http://localhost/api/admin/dashboard/alertas', {
      headers: { cookie: 'sys_session=tok' },
    }))
    const jAlert = await rAlert.json()
    expect(jAlert.falta_pagamento).toBe(0)
    expect(jAlert.falta_pagamento_valor).toBe(0)
  })
})
