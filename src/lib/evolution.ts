/**
 * Integração com Evolution API para envio de mensagens WhatsApp.
 */
import { registrarMensagemEnviada, type OrigemEnvio } from '@/lib/agente/outbound'
import { normalizeTelefone } from '@/lib/telefone'
import { lerJsonLimitado } from '@/lib/corpo-limitado'

/**
 * Teto da mídia recebida pelo WhatsApp (em base64: ~18 MB de arquivo, mais que o
 * máximo de uma foto). O WhatsApp aceita documento de até 2 GB, e baixar um
 * desses derrubaria o processo. Acima disso o cliente é avisado a mandar por texto.
 */
const LIMITE_MIDIA_BYTES = 24 * 1024 * 1024
const TIMEOUT_MIDIA_MS = 60_000

/** Extrai o id da mensagem da resposta de envio da Evolution. */
function idDaResposta(data: any): string | null {
  return data?.key?.id ?? data?.messageId ?? null
}

export async function sendWhatsAppDocument(
  whatsapp: string,
  media: string, // URL pública OU conteúdo base64 do arquivo
  fileName: string,
  caption: string,
  origem: OrigemEnvio = 'sistema',
): Promise<boolean> {
  const apiUrl   = process.env.EVOLUTION_API_URL
  const apiKey   = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE

  if (!apiUrl || !apiKey || !instance) {
    console.warn('[Evolution API] Variáveis não configuradas.')
    return false
  }

  const number = normalizeTelefone(whatsapp)

  try {
    const res = await fetch(`${apiUrl}/message/sendMedia/${instance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      body: JSON.stringify({
        number,
        mediatype: 'document',
        mimetype:  'application/pdf',
        media,
        fileName,
        caption,
      }),
    })
    if (!res.ok) {
      console.error(`[Evolution API] sendMedia erro ${res.status}:`, await res.text())
      return false
    }
    const data = await res.json().catch(() => null)
    await registrarMensagemEnviada(number, idDaResposta(data), origem, null)
    return true
  } catch (err) {
    console.error('[Evolution API] Falha na requisição sendMedia:', err)
    return false
  }
}

/**
 * Busca o conteúdo (base64) de uma mensagem de mídia na Evolution, a partir da
 * `key` da mensagem recebida no webhook. Usado para transcrever áudio / ler
 * imagem de encaminhamento.
 */
export async function getBase64FromMedia(
  rawKey: Record<string, any>,
): Promise<{ base64: string; mimetype: string } | null> {
  const apiUrl   = process.env.EVOLUTION_API_URL
  const apiKey   = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE
  if (!apiUrl || !apiKey || !instance) {
    console.warn('[Evolution API] Variáveis não configuradas (getBase64).')
    return null
  }

  try {
    const res = await fetch(`${apiUrl}/chat/getBase64FromMediaMessage/${instance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      body: JSON.stringify({ message: { key: rawKey }, convertToMp4: false }),
      signal: AbortSignal.timeout(TIMEOUT_MIDIA_MS),
    })
    if (!res.ok) {
      console.error(`[Evolution API] getBase64 erro ${res.status}:`, await res.text())
      return null
    }
    const data = await lerJsonLimitado(res, LIMITE_MIDIA_BYTES)
    const base64 = data?.base64 ?? data?.media ?? null
    const mimetype = data?.mimetype ?? data?.mimeType ?? ''
    if (!base64) {
      console.error('[Evolution API] getBase64 sem base64 no retorno:', JSON.stringify(data)?.slice(0, 300))
      return null
    }
    return { base64, mimetype }
  } catch (err) {
    console.error('[Evolution API] Falha em getBase64FromMediaMessage:', err)
    return null
  }
}

export async function sendWhatsAppText(
  whatsapp: string,
  text: string,
  origem: OrigemEnvio = 'sistema',
): Promise<boolean> {
  const apiUrl   = process.env.EVOLUTION_API_URL
  const apiKey   = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE

  if (!apiUrl || !apiKey || !instance) {
    console.warn('[Evolution API] Variáveis não configuradas.')
    console.log(`  Para: ${whatsapp}`)
    console.log(`  Texto: ${text}`)
    return false
  }

  const number = normalizeTelefone(whatsapp)

  try {
    const res = await fetch(`${apiUrl}/message/sendText/${instance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      // linkPreview: false — com a prévia ligada, mensagens com link (PIX, convites)
      // chegavam ao WhatsApp como "Aguardando mensagem" e o cliente nunca via o link
      // (testado em 09/11/2026: só o envio com a prévia desligada foi entregue).
      body: JSON.stringify({ number, text, linkPreview: false }),
    })
    if (!res.ok) {
      console.error(`[Evolution API] Erro ${res.status}:`, await res.text())
      return false
    }
    // Registra a saída: 'ia' já está no histórico (texto null); 'sistema' guarda
    // o texto para virar contexto da IA. Serve também para o webhook distinguir
    // mensagens nossas de uma resposta humana (fromMe).
    const data = await res.json().catch(() => null)
    await registrarMensagemEnviada(number, idDaResposta(data), origem, origem === 'sistema' ? text : null)
    return true
  } catch (err) {
    console.error('[Evolution API] Falha na requisição:', err)
    return false
  }
}

export async function sendClinicaInvite(
  telefone: string,
  nomeClinica: string,
  token: string,
  senhaTemporaria: string,
): Promise<boolean> {
  const baseUrl = process.env.NEXT_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'
  const link = `${baseUrl}/clinica/cadastro?token=${token}`
  const message =
    `Olá! A BioPet cadastrou *${nomeClinica}* como parceira.\n\n` +
    `Acesse o portal pelo link abaixo para definir sua senha:\n${link}\n\n` +
    `Senha temporária: *${senhaTemporaria}*`

  return sendWhatsAppText(telefone, message)
}

export async function sendVetInvite(
  whatsapp: string,
  nome: string,
  token: string,
  tipo: 'convite' | 'recuperacao' = 'convite',
): Promise<boolean> {
  const baseUrl = process.env.NEXT_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'
  const rota    = tipo === 'recuperacao' ? 'recuperar' : 'cadastro'
  const link    = `${baseUrl}/vet/${rota}?token=${token}`
  const message = tipo === 'recuperacao'
    ? `Olá ${nome}! Recebemos uma solicitação de redefinição de senha. Acesse o link abaixo para criar uma nova senha:\n\n${link}`
    : `Olá ${nome}! A BioPet compartilhou laudos com você. Acesse seu portal pelo link abaixo:\n\n${link}`

  const apiUrl   = process.env.EVOLUTION_API_URL
  const apiKey   = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE

  if (!apiUrl || !apiKey || !instance) {
    console.warn('[Evolution API] Variáveis não configuradas — mensagem não enviada.')
    console.log(`  Para: ${whatsapp}`)
    console.log(`  Texto: ${message}`)
    return false
  }

  const number = normalizeTelefone(whatsapp)

  try {
    const res = await fetch(`${apiUrl}/message/sendText/${instance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey },
      body: JSON.stringify({ number, text: message, linkPreview: false }), // ver sendWhatsAppText
    })

    if (!res.ok) {
      const body = await res.text()
      console.error(`[Evolution API] Erro ${res.status}:`, body)
      return false
    }

    console.log(`[Evolution API] Mensagem enviada para ${number}`)
    return true
  } catch (err) {
    console.error('[Evolution API] Falha na requisição:', err)
    return false
  }
}
