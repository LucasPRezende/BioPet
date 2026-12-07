import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'

// Senhas de teste geradas na hora: nenhum valor fixo de senha fica no repositório.
const SENHA_VET     = `t-${randomUUID()}`
const SENHA_INVASOR = `t-${randomUUID()}`
const SENHA_CLINICA = `t-${randomUUID()}`

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessaoSys: { userId: number; role: string } | null = { userId: 2, role: 'user' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessaoSys,
}))

vi.mock('@/lib/vet-auth', () => ({
  hashPassword: async (p: string) => `hash:${p}`,
  createVetSession: async (id: number) => `vet-sess-${id}`,
}))
vi.mock('@/lib/clinica-auth', () => ({
  CLINICA_COOKIE_NAME: 'clinica_session',
  CLINICA_COOKIE_OPTIONS: { path: '/' },
  hashPassword: async (p: string) => `hash:${p}`,
  createClinicaSession: async (id: number) => `cli-sess-${id}`,
}))

const invalidarContaMock = vi.fn()
vi.mock('@/lib/session-cache', () => ({
  invalidarConta: (...args: unknown[]) => invalidarContaMock(...(args as [])),
}))

const sendDocMock = vi.fn(async () => true)
vi.mock('@/lib/evolution', () => ({
  sendVetInvite:        vi.fn(async () => true),
  sendWhatsAppDocument: (...args: unknown[]) => sendDocMock(...(args as [])),
  sendWhatsAppText:     vi.fn(async () => true),
}))
vi.mock('@/lib/pdf-storage', () => ({
  readPdf: vi.fn(async () => Buffer.from('%PDF-1.4')),
}))
vi.mock('@/lib/generate-recibo-pdf', () => ({
  generateReciboPDF: vi.fn(async () => Buffer.from('%PDF-recibo')),
}))

import { fake } from './fake-supabase'
import { POST as VET_CADASTRO } from '@/app/api/vet/cadastro/route'
import { POST as VET_RECUPERAR_CONFIRMAR } from '@/app/api/vet/recuperar/confirmar/route'
import { POST as CLINICA_CADASTRO } from '@/app/api/clinica/cadastro/route'
import { POST as VET_RESETAR_SENHA } from '@/app/api/veterinarios/[id]/resetar-senha/route'
import { PUT as FAIXAS_PUT } from '@/app/api/bioquimica/faixas-etarias/route'
import { GET as PAGAMENTOS_STATS } from '@/app/api/pagamentos/stats/route'
import { GET as AGENDAMENTO_RECIBO } from '@/app/api/agendamentos/[id]/recibo/route'
import { GET as AGENDAMENTO_GET } from '@/app/api/agendamentos/[id]/route'
import { POST as LAUDO_WHATSAPP } from '@/app/api/laudos/[id]/whatsapp/route'

beforeEach(() => {
  fake.reset()
  sessaoSys = { userId: 2, role: 'user' }
  invalidarContaMock.mockClear()
  sendDocMock.mockClear()
})

describe('Ciclo de vida de token_convite (vet e clínica) e invalidação de sessão', () => {
  it('POST /api/vet/cadastro limpa token_convite=null impedindo reuso posterior em recuperar/confirmar', async () => {
    fake.tabelas.veterinarios = [{ id: 7, convite_aceito: false, token_convite: 'tok-inicial' }]

    const rCad = await VET_CADASTRO(new NextRequest('http://localhost/api/vet/cadastro', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'tok-inicial', password: SENHA_VET }),
    }))
    expect(rCad.status).toBe(200)
    expect(fake.updatesDe('veterinarios')[0]).toMatchObject({
      senha_hash:     `hash:${SENHA_VET}`,
      convite_aceito: true,
      token_convite:  null,
    })

    // Após token_convite virar null no banco, a busca por token em recuperar/confirmar não retorna o vet
    fake.updates = []
    fake.tabelas.veterinarios = []
    const rRec = await VET_RECUPERAR_CONFIRMAR(new NextRequest('http://localhost/api/vet/recuperar/confirmar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'tok-inicial', password: SENHA_INVASOR }),
    }))
    expect(rRec.status).toBe(404)
    expect(fake.updatesDe('veterinarios')).toHaveLength(0)
  })

  it('POST /api/clinica/cadastro também limpa token_convite=null ao concluir primeiro acesso', async () => {
    fake.tabelas.clinicas = [{ id: 12, convite_aceito: false, ativo: true, token_convite: 'tok-cli' }]
    const res = await CLINICA_CADASTRO(new NextRequest('http://localhost/api/clinica/cadastro', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'tok-cli', password: SENHA_CLINICA }),
    }))
    expect(res.status).toBe(200)
    expect(fake.updatesDe('clinicas')[0]).toMatchObject({
      convite_aceito: true,
      token_convite:  null,
    })
  })

  it('POST /api/veterinarios/[id]/resetar-senha exige admin e invalida o cache de sessão do vet na hora', async () => {
    const mkReq = () => new NextRequest('http://localhost/api/veterinarios/7/resetar-senha', {
      method: 'POST',
      headers: { cookie: 'sys_session=tok' },
    })

    expect((await VET_RESETAR_SENHA(mkReq(), { params: Promise.resolve({ id: '7' }) })).status).toBe(403)

    sessaoSys = { userId: 1, role: 'admin' }
    fake.tabelas.veterinarios = [{ id: 7, nome: 'Dr. Lucas', whatsapp: '24999990000' }]
    const res = await VET_RESETAR_SENHA(mkReq(), { params: Promise.resolve({ id: '7' }) })
    expect(res.status).toBe(200)
    expect(invalidarContaMock).toHaveBeenCalledWith('veterinarios', 7)
  })
})

describe('Fechamento de RBAC e IDOR em rotas administrativas e operacionais', () => {
  it('PUT /api/bioquimica/faixas-etarias exige admin (403 para user) e valida array não vazio (400)', async () => {
    const mkPut = (body: unknown) => new NextRequest('http://localhost/api/bioquimica/faixas-etarias', {
      method: 'PUT',
      headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    expect((await FAIXAS_PUT(mkPut([{ especie: 'Canina', filhote_ate_meses: 12, adulto_ate_meses: 84 }]))).status).toBe(403)

    sessaoSys = { userId: 1, role: 'admin' }
    expect((await FAIXAS_PUT(mkPut([]))).status).toBe(400)
    expect((await FAIXAS_PUT(mkPut([{ especie: 'Canina', filhote_ate_meses: 12, adulto_ate_meses: 84 }]))).status).toBe(200)
  })

  it('GET /api/pagamentos/stats exige admin (403 para user) e ignora agendamentos com status faltou/cancelado', async () => {
    const mkGet = () => new NextRequest('http://localhost/api/pagamentos/stats?inicio=2026-10-01&fim=2026-10-31', {
      headers: { cookie: 'sys_session=tok' },
    })

    expect((await PAGAMENTOS_STATS(mkGet())).status).toBe(403)

    sessaoSys = { userId: 1, role: 'admin' }
    fake.tabelas.agendamentos = [
      { valor: 180, status: 'concluído', status_pagamento: 'pago', pagamento_responsavel: 'tutor', clinica_id: null, pago_em: null },
      { valor: 250, status: 'faltou',    status_pagamento: 'pago', pagamento_responsavel: 'tutor', clinica_id: null, pago_em: null },
      { valor: 300, status: 'cancelado', status_pagamento: 'pendente', pagamento_responsavel: 'tutor', clinica_id: null, pago_em: null },
    ]
    const res = await PAGAMENTOS_STATS(mkGet())
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.pago_periodo).toBe(180)
    expect(json.link_pendente).toBe(0)
  })

  it('GET /api/agendamentos/[id]/recibo exige admin (403 para user)', async () => {
    const mkReq = () => new NextRequest('http://localhost/api/agendamentos/15/recibo', {
      headers: { cookie: 'sys_session=tok' },
    })
    expect((await AGENDAMENTO_RECIBO(mkReq(), { params: { id: '15' } })).status).toBe(403)

    sessaoSys = { userId: 1, role: 'admin' }
    fake.tabelas.agendamentos = [{
      id: 15, tipo_exame: 'Hemograma', data_hora: '2026-10-20T10:00:00',
      valor: 80, forma_pagamento: 'pix', status_pagamento: 'pago', pagamento_responsavel: 'tutor',
      tutores: { nome: 'Ana' }, pets: { nome: 'Rex', especie: 'Canina', raca: 'SRD' }, clinicas: null,
      agendamento_exames: [{ tipo_exame: 'Hemograma', descricao: null }],
      agendamento_bioquimica: [], agendamento_testes_rapidos: [],
    }]
    expect((await AGENDAMENTO_RECIBO(mkReq(), { params: { id: '15' } })).status).toBe(200)
  })

  it('POST /api/laudos/[id]/whatsapp bloqueia disparo de laudo alheio por user comum (IDOR 403)', async () => {
    const mkReq = () => new NextRequest('http://localhost/api/laudos/44/whatsapp', {
      method: 'POST',
      headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
      body: JSON.stringify({ destino: 'tutor' }),
    })

    // Laudo emitido pelo usuário 99 → usuário 2 não pode disparar
    fake.tabelas.laudos = [{
      id: 44, nome_pet: 'Thor', tutor: 'Ana', telefone: '24999990000',
      filename: 'arq.pdf', original_name: 'laudo.pdf', token: 'tok', system_user_id: 99, veterinarios: null,
    }]
    expect((await LAUDO_WHATSAPP(mkReq(), { params: { id: '44' } })).status).toBe(403)
    expect(sendDocMock).not.toHaveBeenCalled()

    // Mesmo usuário sendo o dono (system_user_id = 2) → permitido (200)
    fake.tabelas.laudos[0].system_user_id = 2
    expect((await LAUDO_WHATSAPP(mkReq(), { params: { id: '44' } })).status).toBe(200)
    expect(sendDocMock).toHaveBeenCalledTimes(1)
  })

  it('GET /api/agendamentos/[id] bloqueia user sem posse/permissão (403) e libera quando exame está em laudos_exames', async () => {
    const mkReq = () => new NextRequest('http://localhost/api/agendamentos/30', {
      headers: { cookie: 'sys_session=tok' },
    })

    fake.tabelas.agendamentos = [{
      id: 30, system_user_id: 99, tipo_exame: 'Ultrassom Abdominal',
      agendamento_exames: [{ tipo_exame: 'Ultrassom Abdominal' }],
    }]
    fake.tabelas.system_users = [{ id: 2, permissoes: { laudos_exames: ['Hemograma'] } }]
    expect((await AGENDAMENTO_GET(mkReq(), { params: { id: '30' } })).status).toBe(403)

    // Liberando Ultrassom Abdominal em permissoes.laudos_exames → 200 (fluxo /admin/novo?agendamento_id=30)
    fake.tabelas.system_users = [{ id: 2, permissoes: { laudos_exames: ['Ultrassom Abdominal'] } }]
    expect((await AGENDAMENTO_GET(mkReq(), { params: { id: '30' } })).status).toBe(200)
  })
})
