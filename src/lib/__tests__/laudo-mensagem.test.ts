import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fake } from './fake-supabase'
import { mensagemLaudoCliente } from '../laudo-mensagem'

const enviar = vi.hoisted(() => vi.fn(async (..._args: string[]) => true))

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
vi.mock('@/lib/evolution', () => ({ sendWhatsAppDocument: enviar }))
vi.mock('@/lib/pdf-storage', () => ({ readPdf: async () => Buffer.from('pdf') }))
vi.mock('@/lib/agent-auth', () => ({ verifyAgentKey: () => true }))
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sessao',
  parseSystemSession: async () => ({ role: 'admin', userId: 1 }),
}))

import { POST as enviarPeloPainel } from '@/app/api/laudos/[id]/whatsapp/route'
import { POST as enviarPelaIa } from '@/app/api/agente/laudo/enviar/route'

const ORIENTACAO = 'entre em contato com a clínica e o médico-veterinário responsável'

/** Legenda do último PDF enviado. */
const legenda = () => enviar.mock.calls.at(-1)![3]

function pedidoDoPainel(destino: 'tutor' | 'vet') {
  return enviarPeloPainel(
    new NextRequest('http://x/api/laudos/7/whatsapp', {
      method: 'POST',
      headers: { cookie: 'sessao=1' },
      body: JSON.stringify({ destino }),
    }),
    { params: Promise.resolve({ id: '7' }) },
  )
}

beforeEach(() => {
  fake.reset()
  enviar.mockClear()
  fake.tabelas.tutores = [{ id: 3, nome: 'Ana', telefone: '5524999990000' }]
  fake.tabelas.laudos = [{
    id: 7, tutor_id: 3, nome_pet: 'Lordy', tutor: 'Ana', telefone: '5524999990000',
    filename: 'a.pdf', original_name: 'laudo.pdf', system_user_id: 1,
    veterinarios: { whatsapp: '5524988880000' },
  }]
})

describe('texto que vai junto com o laudo', () => {
  it('diz que a BioPet só faz exame e laudo e manda procurar o veterinário', () => {
    const texto = mensagemLaudoCliente('Lordy')

    expect(texto).toContain('do *Lordy* realizado pela BioPet')
    expect(texto).toContain('exclusivamente na realização de exames e emissão de laudos')
    expect(texto).toContain(ORIENTACAO)
  })

  it('sem nome do pet, a frase continua correta', () => {
    expect(mensagemLaudoCliente(null)).toContain('o laudo do exame realizado pela BioPet')
    expect(mensagemLaudoCliente('  ')).not.toContain('**')
  })

  it('o tutor recebe a orientação no envio pelo painel', async () => {
    expect((await pedidoDoPainel('tutor')).status).toBe(200)
    expect(legenda()).toBe(mensagemLaudoCliente('Lordy'))
  })

  it('o tutor recebe a orientação no envio pela IA', async () => {
    const res = await enviarPelaIa(new NextRequest('http://x/api/agente/laudo/enviar', {
      method: 'POST',
      body: JSON.stringify({ telefone: '5524999990000', laudo_id: 7 }),
    }))

    expect(res.status).toBe(200)
    expect(legenda()).toBe(mensagemLaudoCliente('Lordy'))
  })

  it('o veterinário não recebe a orientação de procurar o veterinário', async () => {
    expect((await pedidoDoPainel('vet')).status).toBe(200)
    expect(legenda()).not.toContain(ORIENTACAO)
    expect(legenda()).toContain('(tutor: Ana)')
  })
})
