/**
 * Comandos do bot de alertas do Telegram (só o Lucas).
 *
 *   /qr                 manda o QR para reconectar o WhatsApp
 *   /codigo [número]    manda o código de pareamento (dá para digitar no celular)
 *   /reiniciar          pede confirmação para reiniciar o container da Evolution
 *   /reiniciar_confirmar  reinicia (só vale até 2 min depois do /reiniciar)
 *   /status             estado da instância
 *   /desconectar        pede confirmação para encerrar a sessão (sessão "surda")
 *   /desconectar_confirmar  desconecta; depois é preciso /qr ou /codigo
 *
 * Segurança: quem controla este chat consegue ligar um aparelho ao WhatsApp da
 * clínica. Por isso só o chat privado do TELEGRAM_CHAT_ID é atendido; qualquer
 * outro (outra pessoa, grupo, canal) é ignorado em silêncio, sem resposta.
 * Tudo que fala com a rede entra por `deps`, para a regra ser testável.
 */

export type NomeComando =
  | 'qr' | 'codigo' | 'reiniciar' | 'reiniciar_confirmar'
  | 'desconectar' | 'desconectar_confirmar' | 'status' | 'ajuda'

export interface ComandoInterpretado {
  nome: NomeComando
  arg?: string
}

/** Mensagens mais velhas que isto são ignoradas (Telegram reentrega fila antiga após uma queda). */
export const IDADE_MAXIMA_S = 120
/** Janela entre /reiniciar e /reiniciar_confirmar. */
export const JANELA_CONFIRMACAO_S = 120

export interface TelegramUpdate {
  update_id?: number
  message?: {
    date?: number
    text?: string
    from?: { id?: number; is_bot?: boolean }
    chat?: { id?: number; type?: string }
  }
}

const COMANDOS: Record<string, NomeComando> = {
  qr: 'qr',
  codigo: 'codigo',
  reiniciar: 'reiniciar',
  reiniciar_confirmar: 'reiniciar_confirmar',
  desconectar: 'desconectar',
  desconectar_confirmar: 'desconectar_confirmar',
  status: 'status',
  ajuda: 'ajuda',
  start: 'ajuda',
  help: 'ajuda',
}

/** "/qr", "/QR@MeuBot", "/codigo 5524..." → comando; texto comum → null. */
export function interpretarComando(texto: unknown): ComandoInterpretado | null {
  if (typeof texto !== 'string') return null
  const m = texto.trim().match(/^\/([A-Za-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/)
  if (!m) return null
  const nome = COMANDOS[m[1].toLowerCase()]
  if (!nome) return null
  const arg = m[2]?.trim()
  return arg ? { nome, arg } : { nome }
}

/** Só o chat privado do dono, e a mensagem tem que ser dele mesmo. */
export function atualizacaoAutorizada(update: TelegramUpdate, chatIdPermitido: string | undefined): boolean {
  if (!chatIdPermitido) return false
  const permitido = Number(chatIdPermitido)
  if (!Number.isFinite(permitido)) return false
  const msg = update.message
  if (!msg || msg.chat?.type !== 'private') return false
  if (msg.from?.is_bot) return false
  return msg.chat.id === permitido && msg.from?.id === permitido
}

export interface DepsComandos {
  chatIdPermitido: string | undefined
  agora: () => Date
  estadoInstancia: () => Promise<string | null>
  minutosSemWebhook: () => number
  gerarQr: () => Promise<{ ok: true; png: Buffer } | { ok: false; motivo: string }>
  gerarCodigo: (numero: string) => Promise<{ ok: true; codigo: string } | { ok: false; motivo: string }>
  numeroDaInstancia: () => Promise<string | null>
  reiniciar: () => Promise<{ ok: true } | { ok: false; motivo: string }>
  desconectar: () => Promise<{ ok: true } | { ok: false; motivo: string }>
  responder: (texto: string) => Promise<boolean>
  enviarFoto: (png: Buffer, legenda: string) => Promise<boolean>
}

export type ResultadoTratamento =
  | 'ignorado'
  | 'duplicado'
  | 'antigo'
  | 'nao_e_comando'
  | NomeComando

// ─── Estado em memória (globalThis: o Next pode duplicar módulos) ────────────
const CHAVE = '__biopetTelegramCmd'
interface EstadoCmd {
  confirmacaoAte: number | null
  /** Confirmação própria: um /reiniciar não pode autorizar um /desconectar. */
  desconexaoAte: number | null
  vistos: number[]
}
function estadoCmd(): EstadoCmd {
  const g = globalThis as unknown as Record<string, EstadoCmd | undefined>
  if (!g[CHAVE]) g[CHAVE] = { confirmacaoAte: null, desconexaoAte: null, vistos: [] }
  return g[CHAVE]!
}
export function zerarEstadoComandos(): void {
  delete (globalThis as Record<string, unknown>)[CHAVE]
}

const AJUDA =
  'Comandos:\n' +
  '/status — estado do WhatsApp\n' +
  '/qr — QR para reconectar\n' +
  '/codigo — código de pareamento (digitar no celular)\n' +
  '/reiniciar — reinicia a Evolution (pede confirmação)\n' +
  '/desconectar — encerra a sessão para parear de novo (pede confirmação)'

const LEGENDA_QR =
  'QR do WhatsApp da BioPet. No celular da clínica: WhatsApp → Aparelhos conectados → Conectar um aparelho. ' +
  'Vale por cerca de 1 minuto; se expirar, mande /qr de novo.'

function soDigitos(s: string): string {
  return s.replace(/\D/g, '')
}

export async function tratarUpdate(update: TelegramUpdate, deps: DepsComandos): Promise<ResultadoTratamento> {
  if (!atualizacaoAutorizada(update, deps.chatIdPermitido)) return 'ignorado'

  const msg = update.message!
  const agoraMs = deps.agora().getTime()
  if (typeof msg.date === 'number' && agoraMs - msg.date * 1000 > IDADE_MAXIMA_S * 1000) return 'antigo'

  const e = estadoCmd()
  if (typeof update.update_id === 'number') {
    if (e.vistos.includes(update.update_id)) return 'duplicado'
    e.vistos.push(update.update_id)
    if (e.vistos.length > 50) e.vistos.shift()
  }

  const cmd = interpretarComando(msg.text)
  if (!cmd) {
    await deps.responder(AJUDA)
    return 'nao_e_comando'
  }

  switch (cmd.nome) {
    case 'ajuda':
      await deps.responder(AJUDA)
      return 'ajuda'

    case 'status': {
      const estado = await deps.estadoInstancia()
      const silencio = deps.minutosSemWebhook()
      await deps.responder(
        `WhatsApp (Evolution): ${estado ?? 'sem resposta da Evolution'}\n` +
          `Último webhook recebido há ${silencio} min.`,
      )
      return 'status'
    }

    case 'qr': {
      const estado = await deps.estadoInstancia()
      if (estado === 'open') {
        await deps.responder(
          'O WhatsApp já está conectado (open) — não precisa de QR. ' +
            'Se mesmo assim a IA não recebe mensagens, tente /reiniciar; se não resolver, /desconectar e depois /qr.',
        )
        return 'qr'
      }
      const qr = await deps.gerarQr()
      if (!qr.ok) {
        await deps.responder(`Não consegui gerar o QR: ${qr.motivo}`)
        return 'qr'
      }
      const enviou = await deps.enviarFoto(qr.png, LEGENDA_QR)
      if (!enviou) await deps.responder('Gerei o QR, mas não consegui enviar a imagem. Mande /qr de novo.')
      return 'qr'
    }

    case 'codigo': {
      const estado = await deps.estadoInstancia()
      if (estado === 'open') {
        await deps.responder('O WhatsApp já está conectado (open) — não precisa de código.')
        return 'codigo'
      }
      const numero = cmd.arg ? soDigitos(cmd.arg) : await deps.numeroDaInstancia()
      if (!numero || numero.length < 10) {
        await deps.responder('Não sei o número do WhatsApp da clínica. Mande: /codigo 5524999999999 (com DDI e DDD).')
        return 'codigo'
      }
      const r = await deps.gerarCodigo(numero)
      if (!r.ok) {
        await deps.responder(`Não consegui gerar o código: ${r.motivo}`)
        return 'codigo'
      }
      await deps.responder(
        `Código de pareamento: ${r.codigo}\n\n` +
          'No celular da clínica: WhatsApp → Aparelhos conectados → Conectar um aparelho → ' +
          '"Conectar com número de telefone" e digite o código. Vale por poucos minutos.',
      )
      return 'codigo'
    }

    case 'desconectar': {
      e.desconexaoAte = agoraMs + JANELA_CONFIRMACAO_S * 1000
      await deps.responder(
        'Isso DESLIGA o WhatsApp da clínica: a IA para de receber e enviar até você escanear o QR ou digitar o código ' +
          'no celular. Só faça com o celular da clínica à mão. ' +
          `Para confirmar, mande /desconectar_confirmar em até ${JANELA_CONFIRMACAO_S / 60} minutos.`,
      )
      return 'desconectar'
    }

    case 'desconectar_confirmar': {
      if (e.desconexaoAte === null || agoraMs > e.desconexaoAte) {
        e.desconexaoAte = null
        await deps.responder('Nada para confirmar (ou o prazo passou). Mande /desconectar primeiro.')
        return 'desconectar_confirmar'
      }
      e.desconexaoAte = null
      const r = await deps.desconectar()
      await deps.responder(
        r.ok
          ? 'Sessão desconectada. Agora mande /qr (para escanear) ou /codigo (para digitar no celular).'
          : `Não consegui desconectar: ${r.motivo}`,
      )
      return 'desconectar_confirmar'
    }

    case 'reiniciar': {
      e.confirmacaoAte = agoraMs + JANELA_CONFIRMACAO_S * 1000
      await deps.responder(
        'Isso reinicia a Evolution e o WhatsApp fica fora do ar por cerca de 1 minuto. ' +
          `Para confirmar, mande /reiniciar_confirmar em até ${JANELA_CONFIRMACAO_S / 60} minutos.`,
      )
      return 'reiniciar'
    }

    case 'reiniciar_confirmar': {
      if (e.confirmacaoAte === null || agoraMs > e.confirmacaoAte) {
        e.confirmacaoAte = null
        await deps.responder('Nada para confirmar (ou o prazo passou). Mande /reiniciar primeiro.')
        return 'reiniciar_confirmar'
      }
      e.confirmacaoAte = null
      await deps.responder('Reiniciando a Evolution…')
      const r = await deps.reiniciar()
      await deps.responder(
        r.ok
          ? 'Container reiniciado. Em ~1 minuto confira com /status; se continuar fora, use /qr.'
          : `Não consegui reiniciar: ${r.motivo}`,
      )
      return 'reiniciar_confirmar'
    }
  }
}
