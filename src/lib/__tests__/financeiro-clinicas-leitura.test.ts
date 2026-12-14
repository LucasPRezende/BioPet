import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'crypto'

// Leitura do comprovante (Gemini), avisos para a usuária e a rota
// POST /api/admin/financeiro-clinicas/comprovantes/ler.
// Banco falso, sessão falsa e Gemini falso: nada sai da máquina.

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)
import { fake } from './fake-supabase'

let sessao: { userId: number; role: string } | null = { userId: 5, role: 'admin' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

let chaveGemini = 'chave-teste'
vi.mock('@/lib/agente/midia', () => ({ getGeminiKey: async () => chaveGemini }))

// Gemini falso: devolve `respostaGemini` e guarda o que foi pedido.
let respostaGemini = '{}'
const chamadasGemini: { modelo: unknown; partes: unknown }[] = []
vi.mock('@google/generative-ai', async () => {
  const real = await vi.importActual<typeof import('@google/generative-ai')>('@google/generative-ai')
  class GoogleGenerativeAI {
    constructor(_key: string) {}
    getGenerativeModel(modelo: unknown) {
      return {
        generateContent: async (partes: unknown) => {
          chamadasGemini.push({ modelo, partes })
          return { response: { text: () => respostaGemini } }
        },
      }
    }
  }
  return { ...real, GoogleGenerativeAI }
})

// A rota usa uma versão controlável de lerComprovanteIA; o resto do módulo é o real.
const lerIA = vi.fn()
vi.mock('@/lib/financeiro-clinicas/leitura-comprovante', async () => {
  const real = await vi.importActual<typeof import('@/lib/financeiro-clinicas/leitura-comprovante')>('@/lib/financeiro-clinicas/leitura-comprovante')
  return { ...real, lerComprovanteIA: (...a: Parameters<typeof real.lerComprovanteIA>) => lerIA(...a) }
})

import {
  normalizarLeitura, type LeituraComprovante,
} from '@/lib/financeiro-clinicas/leitura-comprovante'
import { avaliarLeitura, AVISO_FALHA_LEITURA, AVISO_ILEGIVEL, type ContextoAvaliacao } from '@/lib/financeiro-clinicas/avaliar-leitura'
import { POST } from '@/app/api/admin/financeiro-clinicas/comprovantes/ler/route'

async function lerReal(buf: Buffer, mime: string) {
  const real = await vi.importActual<typeof import('@/lib/financeiro-clinicas/leitura-comprovante')>('@/lib/financeiro-clinicas/leitura-comprovante')
  return real.lerComprovanteIA(buf, mime)
}

const leituraBoa = (p: Partial<LeituraComprovante> = {}): LeituraComprovante => ({
  tipo: 'pix',
  valor: 1500,
  data: '2026-12-10',
  pagador_nome: 'CLINICA VETERINARIA EXEMPLO LTDA',
  pagador_documento: '**.***.***/0001-**',
  recebedor_nome: 'BIOPET MEDICINA VETERINARIA',
  recebedor_documento: null,
  id_transacao: 'E00000000202612101200TESTE0001',
  legivel: true,
  ...p,
})

// ── Normalização da resposta da IA ──────────────────────────────────────────

describe('normalizarLeitura', () => {
  it('limpa textos, converte valor e data, e não inventa', () => {
    expect(normalizarLeitura({
      tipo: ' PIX ', valor: 1500.004, data: '2026-12-05', pagador_nome: '  Clínica Exemplo  ',
      pagador_documento: '', recebedor_nome: 'null', recebedor_documento: 'N/A', id_transacao: ' E123 ', legivel: true,
    })).toEqual({
      tipo: 'pix', valor: 1500, data: '2026-12-05', pagador_nome: 'Clínica Exemplo',
      pagador_documento: null, recebedor_nome: null, recebedor_documento: null, id_transacao: 'E123', legivel: true,
    })
  })

  it('valor em texto, zero, negativo ou lixo', () => {
    expect(normalizarLeitura({ valor: '1.500,50' }).valor).toBe(1500.5)
    expect(normalizarLeitura({ valor: '150.75' }).valor).toBe(150.75)
    expect(normalizarLeitura({ valor: 0 }).valor).toBeNull()
    expect(normalizarLeitura({ valor: -10 }).valor).toBeNull()
    expect(normalizarLeitura({ valor: 'cem reais' }).valor).toBeNull()
    expect(normalizarLeitura({ valor: null }).valor).toBeNull()
  })

  it('data: aceita AAAA-MM-DD e DD/MM/AAAA; inválida vira null', () => {
    expect(normalizarLeitura({ data: '2026-12-05T10:31:00' }).data).toBe('2026-12-05')
    expect(normalizarLeitura({ data: '05/12/2026' }).data).toBe('2026-12-05')
    expect(normalizarLeitura({ data: '2026-02-30' }).data).toBeNull()
    expect(normalizarLeitura({ data: 'ontem' }).data).toBeNull()
  })

  it('tipo desconhecido vira "outro"; legível só se vier true', () => {
    const r = normalizarLeitura({ tipo: 'boleto', legivel: 'true' })
    expect(r.tipo).toBe('outro')
    expect(r.legivel).toBe(false)
    expect(normalizarLeitura(null)).toMatchObject({ tipo: 'outro', valor: null, data: null, legivel: false })
  })
})

describe('lerComprovanteIA (Gemini falso)', () => {
  beforeEach(() => {
    chamadasGemini.length = 0
    chaveGemini = 'chave-teste'
  })

  it('manda o arquivo inline em base64, pede JSON com schema e temperatura 0, e normaliza', async () => {
    respostaGemini = JSON.stringify({ tipo: 'ted', valor: 320.1, data: '2026-12-01', legivel: true, id_transacao: '' })
    const r = await lerReal(Buffer.from('comprovante'), 'image/png')
    expect(r).toMatchObject({ tipo: 'ted', valor: 320.1, data: '2026-12-01', id_transacao: null, legivel: true })
    const { modelo, partes } = chamadasGemini[0] as { modelo: { model: string; generationConfig: Record<string, unknown> }; partes: unknown[] }
    expect(modelo.model).toBe('gemini-2.5-flash')
    expect(modelo.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0 })
    expect(modelo.generationConfig.responseSchema).toBeTruthy()
    expect(partes[0]).toEqual({ inlineData: { mimeType: 'image/png', data: Buffer.from('comprovante').toString('base64') } })
  })

  it('JSON inválido ou sem chave do Gemini → erro (a rota trata)', async () => {
    respostaGemini = 'não é json'
    await expect(lerReal(Buffer.from('x'), 'application/pdf')).rejects.toThrow(/JSON/)
    chaveGemini = ''
    await expect(lerReal(Buffer.from('x'), 'application/pdf')).rejects.toThrow(/Gemini não configurado/)
  })
})

// ── Avisos ──────────────────────────────────────────────────────────────────

describe('avaliarLeitura', () => {
  const ctx = (p: Partial<ContextoAvaliacao> = {}): ContextoAvaliacao => ({
    valorDigitado: 1500, dataDigitada: '2026-12-10', conta: 'repasse', clinicaNome: 'Clínica Veterinária Exemplo', hoje: '2026-12-14', ...p,
  })

  it('tudo batendo: sem aviso', () => {
    expect(avaliarLeitura(leituraBoa(), ctx())).toEqual([])
  })

  it('sem leitura (IA falhou) ou ilegível', () => {
    expect(avaliarLeitura(null, ctx())).toEqual([AVISO_FALHA_LEITURA])
    expect(avaliarLeitura(leituraBoa({ legivel: false }), ctx())).toEqual([AVISO_ILEGIVEL])
  })

  it('valor diferente do digitado (tolerância de 1 centavo)', () => {
    expect(avaliarLeitura(leituraBoa({ valor: 1500.01 }), ctx())).toEqual([])
    expect(avaliarLeitura(leituraBoa({ valor: 0.3 }), ctx({ valorDigitado: 0.1 + 0.2 }))).toEqual([])
    expect(avaliarLeitura(leituraBoa({ valor: 1250.5 }), ctx())).toEqual([
      'O valor do comprovante (R$ 1.250,50) é diferente do digitado (R$ 1.500,00).',
    ])
  })

  it('não compara o que não foi digitado ou não foi lido', () => {
    expect(avaliarLeitura(leituraBoa({ valor: 10 }), ctx({ valorDigitado: null, dataDigitada: null }))).toEqual([])
    expect(avaliarLeitura(leituraBoa({ valor: null, data: null }), ctx())).toEqual([])
  })

  it('data diferente da digitada e data no futuro', () => {
    expect(avaliarLeitura(leituraBoa({ data: '2026-12-09' }), ctx())).toEqual([
      'A data do comprovante (09/12/2026) é diferente da digitada (10/12/2026).',
    ])
    expect(avaliarLeitura(leituraBoa({ data: '2026-12-20' }), ctx({ dataDigitada: '2026-12-20' }))).toEqual([
      'A data do comprovante (20/12/2026) está no futuro; confira.',
    ])
    // Sem "hoje" não avisa de futuro.
    expect(avaliarLeitura(leituraBoa({ data: '2026-12-20' }), ctx({ dataDigitada: '2026-12-20', hoje: undefined }))).toEqual([])
  })

  it('repasse: a clínica paga a BioPet; invertido gera aviso', () => {
    const invertido = leituraBoa({ pagador_nome: 'BioPet Medicina Veterinária', recebedor_nome: 'CLINICA VETERINARIA EXEMPLO LTDA' })
    expect(avaliarLeitura(invertido, ctx())).toEqual([
      'Quem pagou no comprovante parece ser a BioPet, mas em "Repasse dos exames" quem paga é a clínica. Confira a conta escolhida.',
    ])
  })

  it('comissão e aluguel: a BioPet paga a clínica', () => {
    const certo = leituraBoa({ pagador_nome: 'BIO PET MEDICINA VETERINARIA', recebedor_nome: 'Clinica Exemplo' })
    expect(avaliarLeitura(certo, ctx({ conta: 'comissao' }))).toEqual([])
    expect(avaliarLeitura(certo, ctx({ conta: 'aluguel' }))).toEqual([])
    // Comprovante de repasse (clínica → BioPet) lançado na conta de aluguel.
    expect(avaliarLeitura(leituraBoa(), ctx({ conta: 'aluguel' }))).toEqual([
      'Quem pagou no comprovante parece ser a clínica, mas em "Aluguel" quem paga é a BioPet. Confira a conta escolhida.',
    ])
    // Só o recebedor reconhecido, do lado errado.
    expect(avaliarLeitura(leituraBoa({ pagador_nome: null, recebedor_nome: 'BIOPET' }), ctx({ conta: 'comissao' }))).toEqual([
      'Quem recebeu no comprovante parece ser a BioPet, mas em "Comissões" quem recebe é a clínica. Confira a conta escolhida.',
    ])
  })

  it('não dá para decidir: nome ausente, pessoa física ou nome só de palavras genéricas → sem aviso', () => {
    expect(avaliarLeitura(leituraBoa({ pagador_nome: null, recebedor_nome: null }), ctx({ conta: 'aluguel' }))).toEqual([])
    expect(avaliarLeitura(leituraBoa({ pagador_nome: 'Fulano de Tal', recebedor_nome: 'Beltrana Teste' }), ctx({ conta: 'aluguel' }))).toEqual([])
    // Clínica com nome genérico não é reconhecida pelo nome de outra clínica qualquer.
    expect(avaliarLeitura(
      leituraBoa({ pagador_nome: 'Clinica Veterinaria Outra', recebedor_nome: null }),
      ctx({ conta: 'aluguel', clinicaNome: 'Clínica Veterinária' }),
    )).toEqual([])
  })

  it('compara sem acento e sem diferenciar maiúsculas', () => {
    const r = avaliarLeitura(
      leituraBoa({ pagador_nome: 'CLÍNICA EXEMPLO PET', recebedor_nome: null }),
      ctx({ conta: 'comissao', clinicaNome: 'Clinica Exemplo' }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]).toMatch(/^Quem pagou no comprovante parece ser a clínica/)
  })
})

// ── Rota ────────────────────────────────────────────────────────────────────

const URL_ROTA = 'http://localhost/api/admin/financeiro-clinicas/comprovantes/ler'
const CONTEUDO = Buffer.from('%PDF-1.4 comprovante de teste')
const SHA = createHash('sha256').update(CONTEUDO).digest('hex')

function req(campos: Record<string, string | File>, comCookie = true) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.append(k, v)
  return new NextRequest(URL_ROTA, {
    method: 'POST',
    headers: comCookie ? { cookie: 'sys_session=x' } : {},
    body: fd,
  })
}

const pdf = (conteudo: Buffer = CONTEUDO, tipo = 'application/pdf', nome = 'comprovante.pdf') =>
  new File([new Uint8Array(conteudo)], nome, { type: tipo })

const camposOk = () => ({ arquivo: pdf(), clinica_id: '1', conta: 'repasse', valor: '1.500,00', data: '2026-12-10' })

describe('POST /comprovantes/ler', () => {
  beforeEach(() => {
    fake.reset()
    fake.tabelas.clinicas = [{ id: 1, nome: 'Clínica Veterinária Exemplo' }]
    sessao = { userId: 5, role: 'admin' }
    lerIA.mockReset()
    lerIA.mockResolvedValue(leituraBoa())
  })

  it('401 sem cookie ou com sessão inválida; 403 para quem não é admin', async () => {
    expect((await POST(req(camposOk(), false))).status).toBe(401)
    sessao = null
    expect((await POST(req(camposOk()))).status).toBe(401)
    sessao = { userId: 9, role: 'user' }
    expect((await POST(req(camposOk()))).status).toBe(403)
    expect(lerIA).not.toHaveBeenCalled()
  })

  it('arquivo ausente, de tipo não aceito, vazio ou grande demais → 400', async () => {
    const { arquivo: _a, ...semArquivo } = camposOk()
    expect((await POST(req(semArquivo))).status).toBe(400)
    expect((await POST(req({ ...camposOk(), arquivo: pdf(CONTEUDO, 'text/plain', 'a.txt') }))).status).toBe(400)
    expect((await POST(req({ ...camposOk(), arquivo: pdf(Buffer.alloc(0)) }))).status).toBe(400)
    expect((await POST(req({ ...camposOk(), arquivo: pdf(Buffer.alloc(15 * 1024 * 1024 + 1)) }))).status).toBe(400)
    expect(lerIA).not.toHaveBeenCalled()
  })

  it('clínica e conta inválidas → 400; clínica inexistente → 404', async () => {
    expect((await POST(req({ ...camposOk(), clinica_id: 'abc' }))).status).toBe(400)
    expect((await POST(req({ ...camposOk(), conta: 'outra' }))).status).toBe(400)
    fake.tabelas.clinicas = []
    expect((await POST(req(camposOk()))).status).toBe(404)
  })

  it('lê, confere e devolve leitura, avisos, duplicado_id e sha256 — sem gravar nada', async () => {
    lerIA.mockResolvedValue(leituraBoa({ valor: 1400 }))
    const r = await POST(req(camposOk()))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j).toEqual({
      leitura: leituraBoa({ valor: 1400 }),
      avisos: ['O valor do comprovante (R$ 1.400,00) é diferente do digitado (R$ 1.500,00).'],
      duplicado_id: null,
      duplicado_por: null,
      sha256: SHA,
    })
    const [buf, mime] = lerIA.mock.calls[0]
    expect(Buffer.isBuffer(buf) && buf.equals(CONTEUDO)).toBe(true)
    expect(mime).toBe('application/pdf')
    expect(fake.inserts).toHaveLength(0)
    expect(fake.updates).toHaveLength(0)
  })

  it('valor e data são opcionais', async () => {
    const r = await POST(req({ arquivo: pdf(), clinica_id: '1', conta: 'repasse' }))
    expect(r.status).toBe(200)
    expect((await r.json()).avisos).toEqual([])
  })

  it('mesmo arquivo já lançado → duplicado_id e duplicado_por "arquivo"', async () => {
    fake.tabelas.clinica_lancamentos = [{ id: 42 }]
    const j = await (await POST(req(camposOk()))).json()
    expect(j.duplicado_id).toBe(42)
    expect(j.duplicado_por).toBe('arquivo')
    expect(j.leitura).not.toBeNull()
  })

  it('mesma transação PIX (outro arquivo) já lançada → duplicado_id e duplicado_por "pix_id"', async () => {
    // A busca por sha256 (antes da leitura) não acha nada; a por id_transacao
    // (depois da leitura) acha o lançamento 77.
    fake.tabelas.clinica_lancamentos = []
    lerIA.mockImplementation(async () => {
      fake.tabelas.clinica_lancamentos = [{ id: 77 }]
      return leituraBoa()
    })
    const j = await (await POST(req(camposOk()))).json()
    expect(j.duplicado_id).toBe(77)
    // A tela só destrava a edição do ID quando a duplicidade veio do ID lido
    expect(j.duplicado_por).toBe('pix_id')
  })

  it('falha da IA não é erro: leitura null e aviso para conferir à mão', async () => {
    lerIA.mockRejectedValue(new Error('Gemini fora do ar'))
    const r = await POST(req(camposOk()))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ leitura: null, avisos: [AVISO_FALHA_LEITURA], duplicado_id: null, duplicado_por: null, sha256: SHA })
  })

  it('foto HEIC do celular é aceita e vai para a IA com o tipo certo', async () => {
    const r = await POST(req({ ...camposOk(), arquivo: pdf(CONTEUDO, 'image/heic', 'foto.heic') }))
    expect(r.status).toBe(200)
    expect(lerIA.mock.calls[0][1]).toBe('image/heic')
  })
})
