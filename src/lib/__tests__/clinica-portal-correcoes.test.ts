// Portal da clínica: dados do pet novo, aviso de cancelamento e valor especial.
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
import { POST } from '@/app/api/clinica/agendamentos/route'
import { PATCH } from '@/app/api/clinica/agendamentos/[id]/route'
import { deveAvisarTutor, formatDataHoraMsg, statusPagamentoAoCancelar } from '@/lib/cancelamento-clinica'
import { horarioMudaPreco, type PrecoExame } from '@/lib/pricing'

const enviar = vi.mocked(sendWhatsAppText)
const AGORA  = new Date('2026-10-15T12:00:00Z') // 09:00 em Brasília
const EQUIPE = '5524900000001'
const TUTOR  = '5524900000002'

beforeEach(() => {
  fake.reset()
  enviar.mockClear()
  enviar.mockImplementation(async () => true)
  vi.useFakeTimers({ now: AGORA, toFake: ['Date'] })
  vi.stubEnv('ADMIN_WHATSAPP_1', EQUIPE)
  vi.stubEnv('ADMIN_WHATSAPP_2', '')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('pet novo cadastrado pela clínica', () => {
  const pedir = (pet: Record<string, unknown>) => {
    fake.tabelas.clinicas = [{ id: 10, nome: 'Clínica Exemplo', telefone: null }]
    fake.tabelas.clinica_exames_permitidos = [{ clinica_id: 10, tipo_exame: 'Hemograma' }]
    fake.tabelas.comissoes_exame = [{
      tipo_exame: 'Hemograma', duracao_minutos: 15, varia_por_horario: false,
      preco_pix_comercial: 60, preco_cartao_comercial: 65, preco_pix_fora_horario: null, preco_cartao_fora_horario: null,
    }]
    return POST(new NextRequest('http://localhost/api/clinica/agendamentos', {
      method: 'POST',
      body: JSON.stringify({
        telefone: '24900000002', tutor_nome: 'Tutor Teste', pet_nome: 'Pipoca',
        exames: [{ tipo_exame: 'Hemograma', duracao_minutos: 15, valor: 60 }],
        data_hora: '2026-10-19T10:00:00', pagamento_responsavel: 'tutor', forma_pagamento: 'pix', entrega_pagamento: 'link',
        ...pet,
      }),
    }))
  }

  it('grava sexo, nascimento, pelagem, castrado e temperamento, além de espécie e raça', async () => {
    const res = await pedir({
      pet_especie: 'Canina', pet_raca: 'Beagle', pet_pelagem: 'Curta', pet_nascimento: '2020-03-15',
      pet_sexo: 'Fêmea', pet_castrado: true, pet_temperamento: 'Dócil',
    })
    expect(res.status).toBe(201)
    expect(fake.insertsEm('pets')[0]).toMatchObject({
      nome: 'Pipoca', especie: 'Canina', raca: 'Beagle', pelagem: 'Curta', data_nascimento: '2020-03-15',
      sexo: 'Fêmea', castrado: true, temperamento: 'Dócil',
    })
  })

  it('campos em branco viram null (data vazia derrubaria o insert) e castrado vira false', async () => {
    expect((await pedir({ pet_nascimento: '', pet_sexo: '' })).status).toBe(201)
    expect(fake.insertsEm('pets')[0]).toMatchObject({ data_nascimento: null, sexo: null, pelagem: null, castrado: false })
  })
})

describe('cancelamento pela clínica', () => {
  const cancelar = (ag: Record<string, unknown> = {}) => {
    fake.tabelas.agendamentos = [{
      id: 5, clinica_id: 10, status: 'agendado', tipo_exame: 'Hemograma', data_hora: '2026-10-19T10:30:00',
      status_pagamento: 'a_receber', forma_pagamento: 'pix',
      tutores: { nome: 'Tutor Teste', telefone: TUTOR }, pets: { nome: 'Pipoca' }, clinicas: { nome: 'Clínica Exemplo' },
      ...ag,
    }]
    return PATCH(new NextRequest('http://localhost/x', { method: 'PATCH' }), { params: Promise.resolve({ id: '5' }) })
  }
  const para = (num: string) => enviar.mock.calls.filter(c => c[0] === num).map(c => c[1])

  it('confirmado: avisa a equipe, o tutor e registra na tela de Notificações', async () => {
    expect((await cancelar()).status).toBe(200)
    expect(fake.updatesDe('agendamentos')[0]).toEqual({ status: 'cancelado', status_pagamento: 'cancelado' })
    expect(para(EQUIPE)).toHaveLength(1)
    expect(para(EQUIPE)[0]).toContain('cancelado pela clínica')
    expect(para(EQUIPE)[0]).toContain('Clínica Exemplo')
    expect(para(EQUIPE)[0]).toContain('Enviamos o aviso')
    expect(para(TUTOR)[0]).toContain('segunda-feira, 19/10')
    expect(para(TUTOR)[0]).not.toContain('pagamento')
    expect(fake.insertsEm('notificacoes')[0]).toMatchObject({ tipo_evento: 'cancelamento', agendamento_id: 5, telefone: TUTOR })
  })

  it('pendente: avisa só a equipe — o tutor nunca recebeu confirmação', async () => {
    await cancelar({ status: 'pendente', status_pagamento: 'pendente' })
    expect(para(EQUIPE)[0]).toContain('não foi avisado')
    expect(para(TUTOR)).toHaveLength(0)
  })

  it('já pago: vira estorno pendente e as duas mensagens tratam do pagamento', async () => {
    await cancelar({ status_pagamento: 'pago' })
    expect(fake.updatesDe('agendamentos')[0]).toMatchObject({ status_pagamento: 'estorno_pendente' })
    expect(para(EQUIPE)[0]).toContain('estorno pendente')
    expect(para(TUTOR)[0]).toContain('pagamento')
  })

  it('WhatsApp do tutor falhou: a equipe fica sabendo que ele não foi avisado', async () => {
    enviar.mockImplementation(async num => num !== TUTOR)
    expect((await cancelar()).status).toBe(200)
    expect(para(EQUIPE)[0]).toContain('não foi avisado')
  })

  it('já cancelado ou concluído: recusa e não avisa ninguém', async () => {
    for (const status of ['cancelado', 'concluído']) {
      expect((await cancelar({ status })).status).toBe(400)
    }
    expect(enviar).not.toHaveBeenCalled()
    expect(fake.insertsEm('notificacoes')).toHaveLength(0)
  })

  it('erro ao gravar: não avisa ninguém', async () => {
    fake.erros.agendamentos = 'falhou'
    expect((await cancelar()).status).not.toBe(200)
    expect(enviar).not.toHaveBeenCalled()
  })

  it('regras: exame passado não avisa o tutor, encaixe vale o dia todo, gratuito não gera estorno', () => {
    expect(deveAvisarTutor('agendado', '2026-10-15T08:00:00', AGORA)).toBe(false)
    expect(deveAvisarTutor('agendado', '2026-10-15T09:30:00', AGORA)).toBe(true)
    expect(deveAvisarTutor('agendado', '2026-10-15T00:00:00', AGORA)).toBe(true)
    expect(deveAvisarTutor('agendado', '2026-10-14T00:00:00', AGORA)).toBe(false)
    expect(formatDataHoraMsg('2026-10-19T00:00:00')).toBe('segunda-feira, 19/10')
    expect(formatDataHoraMsg('2026-10-19T10:00:00')).toBe('segunda-feira, 19/10 às 10h')
    expect(statusPagamentoAoCancelar('pago', 'gratuito')).toBe('cancelado')
  })
})

describe('aviso de valor especial', () => {
  const us: PrecoExame = { varia_por_horario: true, valor_pix: 180, valor_cartao: 190, valor_especial_pix: 240, valor_especial_cartao: 250 }
  const hemo: PrecoExame = { varia_por_horario: false, valor_pix: 60, valor_cartao: 65, valor_especial_pix: null, valor_especial_cartao: null }

  it('só avisa quando o horário muda o preço de algum exame', () => {
    expect(horarioMudaPreco([hemo, us], { forma: 'pix', especial: true })).toBe(true)
    expect(horarioMudaPreco([us], { forma: 'pix', especial: false })).toBe(false)
    expect(horarioMudaPreco([hemo], { forma: 'pix', especial: true })).toBe(false)
    expect(horarioMudaPreco([{ ...us, valor_especial_pix: null }], { forma: 'pix', especial: true })).toBe(false)
  })
})
