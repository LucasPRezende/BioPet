import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Bug (25/11 e 12/2026): a IA chamava a pessoa pelo nome na primeira resposta e,
 * na seguinte, pedia desculpa por isso — porque quem é o cliente só era enviado
 * ao modelo na primeira mensagem. Ele tem que ir em TODA mensagem.
 */

const enfileirarMensagem = vi.fn()
const montarInfoClienteNovo = vi.fn(async (_t: string, _o?: { primeira: boolean }) => 'CLIENTE JÁ CADASTRADO: Viviane')
const responder = vi.fn(async (..._a: unknown[]) => ({ resposta: 'ok', historico: [] }))
let historico: unknown[] = []

vi.mock('@/lib/agente/conversa', () => ({
  parseEvolutionWebhook: vi.fn(() => ({ processavel: true, telefone: '5524981037383', texto: 'oi', msgId: 'X1' })),
  carregarConversa: vi.fn(async () => ({ historico, ultimaMsgId: null })),
  salvarConversa: vi.fn(async () => {}),
  telefoneBloqueado: vi.fn(async () => false),
  emAtendimentoHumano: vi.fn(async () => false),
  marcarAtendimentoHumano: vi.fn(async () => {}),
  getConfigPromptAgente: vi.fn(async () => ({ faq: '', examesNaoAgendaveis: [] })),
}))
vi.mock('@/lib/agente/debounce', () => ({ enfileirarMensagem }))
vi.mock('@/lib/evolution', () => ({ sendWhatsAppText: vi.fn(async () => true), getBase64FromMedia: vi.fn(async () => null) }))
vi.mock('@/lib/agente/orquestrador', () => ({ acionarHumanoPorErro: vi.fn(async () => {}) }))
vi.mock('@/lib/agente/responder-provedor', () => ({ responder }))
vi.mock('@/lib/agente/midia', () => ({ transcreverAudio: vi.fn(), lerImagemEncaminhamento: vi.fn() }))
vi.mock('@/lib/agente/outbound', () => ({
  classificarFromMe: vi.fn(async () => 'ia'),
  registrarHumano: vi.fn(async () => {}),
  contextoPendente: vi.fn(async () => undefined),
}))
vi.mock('@/lib/agente/revisoes-disponiveis', () => ({ montarInfoClienteNovo }))

const SEGREDO = 'segredo-de-teste-do-webhook'

async function receberMensagem() {
  const { POST } = await import('@/app/api/agente/webhook/route')
  await POST(new Request('http://localhost/api/agente/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-token': SEGREDO },
    body: JSON.stringify({ event: 'messages.upsert' }),
  }) as any)
  // a rota enfileira (debounce): executa o processamento que ela passou
  const processar = enfileirarMensagem.mock.calls[0][4]
  await processar('oi', 'X1', 'Viviane')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  process.env.EVOLUTION_WEBHOOK_SECRET = SEGREDO
})
afterEach(() => { vi.restoreAllMocks() })

describe('webhook: quem é o cliente vai em toda mensagem', () => {
  it('na primeira mensagem', async () => {
    historico = []
    await receberMensagem()
    expect(montarInfoClienteNovo).toHaveBeenCalledWith('5524981037383', { primeira: true })
    expect((responder.mock.calls[0][3] as { infoCliente?: string }).infoCliente).toContain('Viviane')
  })

  it('numa mensagem seguinte também (antes ia vazio e a IA "se desculpava" pelo nome)', async () => {
    historico = [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'Olá, Viviane!' }]
    await receberMensagem()
    expect(montarInfoClienteNovo).toHaveBeenCalledWith('5524981037383', { primeira: false })
    expect((responder.mock.calls[0][3] as { infoCliente?: string }).infoCliente).toContain('Viviane')
  })
})
