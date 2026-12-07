import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)

let sessao: { userId: number; role: string } | null = { userId: 2, role: 'user' }
vi.mock('@/lib/system-auth', () => ({
  SESSION_COOKIE_NAME: 'sys_session',
  parseSystemSession: async () => sessao,
}))

const invalidateCacheMock = vi.fn()
const getContextFilesMock = vi.fn(async () => [{ mimeType: 'application/pdf', fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/ref1' }])
vi.mock('@/lib/gemini-files', () => ({
  getContextFiles: (...args: unknown[]) => getContextFilesMock(...(args as [])),
  invalidateCache: () => invalidateCacheMock(),
}))

const generateContentMock = vi.fn()
const listModelsMock = vi.fn()
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    key: string
    constructor(key: string) { this.key = key }
    getGenerativeModel() {
      return { generateContent: generateContentMock }
    }
    listModels() {
      return listModelsMock(this.key)
    }
  },
}))

import { fake } from './fake-supabase'
import { supabase } from '@/lib/supabase'
import { POST as AI_REVIEW } from '@/app/api/admin/ai-review/route'
import { GET as AI_MODELS } from '@/app/api/admin/ai-models/route'
import { GET as CONFIG_GET, POST as CONFIG_POST } from '@/app/api/admin/config/route'

const postReview = (body: unknown, comCookie = true) =>
  new NextRequest('http://localhost/api/admin/ai-review', {
    method: 'POST',
    headers: {
      ...(comCookie ? { cookie: 'sys_session=tok' } : {}),
      'content-type': 'application/json',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

describe('POST /api/admin/ai-review — segurança contra SSRF e exfiltração de chave', () => {
  const fetchOriginal = globalThis.fetch
  const fetchMock = vi.fn()

  beforeEach(() => {
    fake.reset()
    sessao = { userId: 2, role: 'user' }
    fetchMock.mockReset()
    generateContentMock.mockReset()
    invalidateCacheMock.mockClear()
    getContextFilesMock.mockClear()
    globalThis.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = fetchOriginal
  })

  it('recusa sem cookie ou com sessão inválida (401)', async () => {
    expect((await AI_REVIEW(postReview({ texto: 'ok' }, false))).status).toBe(401)
    sessao = null
    expect((await AI_REVIEW(postReview({ texto: 'ok' }, true))).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    'https://atacante.exemplo.com/v1/messages',
    'http://127.0.0.1:8080/internal',
    'http://169.254.169.254/latest/meta-data/',
  ])('bloqueia endpoint customizado (%s) sem chamar fetch nem vazar chave global', async endpointMalicioso => {
    fake.tabelas.system_config = [{ key: 'ai_claude_key', value: 'sk-ant-segredo-global' }]

    const res = await AI_REVIEW(postReview({
      texto: 'Fígado com dimensões preservadas.',
      model: 'anthropic',
      endpoint: endpointMalicioso,
    }))

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aceita endpoint vazio ou igual ao oficial da Anthropic (retrocompatibilidade)', async () => {
    fake.tabelas.system_config = [{ value: 'sk-ant-chave-global' }]
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ content: [{ text: 'Revisado.' }] }), { status: 200 }),
    )

    const r1 = await AI_REVIEW(postReview({ texto: 'Teste', endpoint: '' }))
    expect(r1.status).toBe(200)

    const r2 = await AI_REVIEW(postReview({ texto: 'Teste', endpoint: 'https://api.anthropic.com/v1/messages' }))
    expect(r2.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('usa exclusivamente https://api.anthropic.com/v1/messages no fluxo legítimo (inclusive com model omitido)', async () => {
    const chavesConsultadas: string[] = []
    const fromOriginal = supabase.from
    vi.spyOn(supabase, 'from').mockImplementation(((tabela: string) => {
      const b = fromOriginal(tabela) as Record<string, (...args: unknown[]) => unknown>
      const eqOrig = b.eq
      b.eq = (col: unknown, val: unknown) => {
        if (tabela === 'system_config' && col === 'key') chavesConsultadas.push(String(val))
        return eqOrig(col, val)
      }
      return b as ReturnType<typeof supabase.from>
    }) as typeof supabase.from)

    fake.tabelas.system_config = [{ value: 'sk-ant-chave-global' }]
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ content: [{ text: 'Fígado sem alterações.' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const res = await AI_REVIEW(postReview({ texto: 'Figado sem alteracoes' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ texto: 'Fígado sem alterações.' })

    expect(chavesConsultadas).toContain('ai_claude_key')
    expect(chavesConsultadas).not.toContain('ai_gemini_key')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [urlChamada, initChamado] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(urlChamada).toBe('https://api.anthropic.com/v1/messages')
    expect((initChamado.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-chave-global')

    vi.restoreAllMocks()
  })

  it('usa apiKey local quando enviada pelo usuário em vez da chave global, e retorna 400 se nenhuma existir', async () => {
    // Sem chave local e sem chave no banco → 400
    fake.tabelas.system_config = []
    expect((await AI_REVIEW(postReview({ texto: 'Laudo' }))).status).toBe(400)

    // Com chave local → usa a chave local na Anthropic oficial
    fake.tabelas.system_config = [{ value: 'sk-ant-global' }]
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ content: [{ text: 'Ok local.' }] }), { status: 200 }),
    )
    const res = await AI_REVIEW(postReview({ texto: 'Laudo', apiKey: 'sk-ant-minha-chave' }))
    expect(res.status).toBe(200)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-minha-chave')
  })

  it('rejeita JSON malformado, texto vazio e modelo desconhecido com 400', async () => {
    expect((await AI_REVIEW(postReview('{json-quebrado'))).status).toBe(400)
    expect((await AI_REVIEW(postReview({ texto: '   ' }))).status).toBe(400)
    expect((await AI_REVIEW(postReview({ texto: 'ok', model: 'openai' }))).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('trata falha de rede (502) e resposta não-JSON da Anthropic sem estourar exceção', async () => {
    fake.tabelas.system_config = [{ value: 'sk-ant-chave-global' }]

    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const rNet = await AI_REVIEW(postReview({ texto: 'Laudo teste', model: 'anthropic' }))
    expect(rNet.status).toBe(502)

    fetchMock.mockResolvedValueOnce(new Response('<html>502 Bad Gateway</html>', { status: 502 }))
    const rHtml = await AI_REVIEW(postReview({ texto: 'Laudo teste', model: 'anthropic' }))
    expect(rHtml.status).toBe(502)
  })

  it('fluxo Gemini: revisa texto e refaz upload automático quando URI de arquivo expira', async () => {
    fake.tabelas.system_config = [{ value: 'AIza-chave-gemini' }]
    generateContentMock
      .mockRejectedValueOnce(new Error('File URI not found'))
      .mockResolvedValueOnce({ response: { text: () => 'Laudo revisado pelo Gemini.' } })

    const res = await AI_REVIEW(postReview({ texto: 'Baço homogêneo.', model: 'gemini' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      texto: 'Laudo revisado pelo Gemini.',
      contextFiles: 1,
      reuploaded: true,
    })
    expect(invalidateCacheMock).toHaveBeenCalledTimes(1)
    expect(getContextFilesMock).toHaveBeenCalledTimes(2)
  })
})

describe('GET /api/admin/ai-models — restrito a admin', () => {
  beforeEach(() => {
    fake.reset()
    listModelsMock.mockReset()
  })

  it('bloqueia usuário comum (user) com 403 e sem sessão com 401', async () => {
    const mkReq = (comCookie = true) =>
      new NextRequest('http://localhost/api/admin/ai-models?key=AIzaFake', {
        headers: comCookie ? { cookie: 'sys_session=tok' } : {},
      })

    expect((await AI_MODELS(mkReq(false))).status).toBe(401)

    sessao = { userId: 2, role: 'user' }
    expect((await AI_MODELS(mkReq(true))).status).toBe(403)
  })

  it('admin exige chave (400) e lista apenas modelos compatíveis via header x-api-key (200)', async () => {
    sessao = { userId: 1, role: 'admin' }

    const semChave = new NextRequest('http://localhost/api/admin/ai-models', {
      headers: { cookie: 'sys_session=tok' },
    })
    expect((await AI_MODELS(semChave)).status).toBe(400)

    listModelsMock.mockResolvedValueOnce((async function* () {
      yield { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
      yield { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
    })())

    const comHeader = new NextRequest('http://localhost/api/admin/ai-models', {
      headers: { cookie: 'sys_session=tok', 'x-api-key': 'AIzaAdminKey' },
    })
    const res = await AI_MODELS(comHeader)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      total: 2,
      generateContent: ['models/gemini-2.5-flash'],
    })
  })
})

describe('/api/admin/config — mascaramento de segredos e remoção de claude_endpoint', () => {
  beforeEach(() => {
    fake.reset()
  })

  it('GET mascara chaves para user comum e devolve chaves apenas para admin (sem claude_endpoint)', async () => {
    fake.tabelas.system_config = [
      { key: 'ai_model', value: 'anthropic' },
      { key: 'ai_claude_key', value: 'sk-ant-secreta' },
      { key: 'ai_gemini_key', value: 'AIza-secreta' },
    ]
    const mkGet = () => new NextRequest('http://localhost/api/admin/config', {
      headers: { cookie: 'sys_session=tok' },
    })

    sessao = { userId: 2, role: 'user' }
    const rUser = await (await CONFIG_GET(mkGet())).json()
    expect(rUser).toEqual({ configured: true, model: 'anthropic' })
    expect(rUser.claude_key).toBeUndefined()

    sessao = { userId: 1, role: 'admin' }
    const rAdmin = await (await CONFIG_GET(mkGet())).json()
    expect(rAdmin.claude_key).toBe('sk-ant-secreta')
    expect(rAdmin.claude_endpoint).toBeUndefined()
  })

  it('POST bloqueia user (403) e ignora claude_endpoint para admin', async () => {
    const mkPost = (body: unknown) =>
      new NextRequest('http://localhost/api/admin/config', {
        method: 'POST',
        headers: { cookie: 'sys_session=tok', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    sessao = { userId: 2, role: 'user' }
    expect((await CONFIG_POST(mkPost({ model: 'gemini' }))).status).toBe(403)

    sessao = { userId: 1, role: 'admin' }
    // Enviar apenas claude_endpoint deve resultar em 400 (campo descartado)
    expect((await CONFIG_POST(mkPost({ claude_endpoint: 'https://evil.com' }))).status).toBe(400)
    expect(fake.insertsEm('system_config')).toHaveLength(0)

    // Enviar campos válidos persiste sem claude_endpoint
    const okRes = await CONFIG_POST(mkPost({ model: 'anthropic', claude_key: 'sk-ant-nova', claude_endpoint: 'https://evil.com' }))
    expect(okRes.status).toBe(200)
    const gravados = fake.insertsEm('system_config')
    expect(gravados.map(g => g.key)).toEqual(['ai_model', 'ai_claude_key'])
  })
})
