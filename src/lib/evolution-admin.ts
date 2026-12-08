/**
 * Operações de manutenção da instância do WhatsApp na Evolution (reconectar e
 * reiniciar). Usadas pelos comandos do Telegram (`/qr`, `/codigo`, `/reiniciar`)
 * e pelo vigia (estado da instância).
 *
 * Variáveis (as mesmas do envio de mensagens): EVOLUTION_API_URL,
 * EVOLUTION_API_KEY, EVOLUTION_INSTANCE. Opcional: EVOLUTION_CONTAINER (nome do
 * container docker da Evolution; padrão `evolution_api`).
 */
import { execFile } from 'node:child_process'

interface Config {
  apiUrl: string
  apiKey: string
  instance: string
}

function config(): Config | null {
  const apiUrl = process.env.EVOLUTION_API_URL
  const apiKey = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE
  if (!apiUrl || !apiKey || !instance) return null
  return { apiUrl, apiKey, instance }
}

async function chamar(cfg: Config, caminho: string, timeoutMs = 15_000): Promise<any | null> {
  try {
    const res = await fetch(`${cfg.apiUrl}${caminho}`, {
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return await res.json().catch(() => null)
  } catch {
    return null
  }
}

/** Estado da instância ('open', 'close', 'connecting'...); null se não deu para consultar. */
export async function estadoDaInstancia(): Promise<string | null> {
  const cfg = config()
  if (!cfg) return null
  const json = await chamar(cfg, `/instance/connectionState/${cfg.instance}`, 8_000)
  return json?.instance?.state ?? null
}

export type ResultadoQr = { ok: true; png: Buffer } | { ok: false; motivo: string }

/** Extrai o PNG de um `data:image/png;base64,...` (ou base64 puro). */
export function pngDoBase64(valor: unknown): Buffer | null {
  if (typeof valor !== 'string' || valor.length < 100) return null
  const puro = valor.replace(/^data:image\/[a-z]+;base64,/i, '')
  const buf = Buffer.from(puro, 'base64')
  // assinatura de um PNG: 89 50 4E 47
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  return buf
}

/** Pede à Evolution um QR novo para reconectar a instância. */
export async function gerarQr(): Promise<ResultadoQr> {
  const cfg = config()
  if (!cfg) return { ok: false, motivo: 'Evolution não configurada neste ambiente.' }
  const json = await chamar(cfg, `/instance/connect/${cfg.instance}`, 25_000)
  if (!json) return { ok: false, motivo: 'A Evolution não respondeu ao pedido de QR.' }
  const png = pngDoBase64(json.base64)
  if (!png) return { ok: false, motivo: 'A Evolution não devolveu um QR (tente de novo em instantes).' }
  return { ok: true, png }
}

export type ResultadoCodigo = { ok: true; codigo: string } | { ok: false; motivo: string }

/** Pede o código de pareamento (8 caracteres) para o número da clínica. */
export async function gerarCodigoPareamento(numero: string): Promise<ResultadoCodigo> {
  const cfg = config()
  if (!cfg) return { ok: false, motivo: 'Evolution não configurada neste ambiente.' }
  const json = await chamar(cfg, `/instance/connect/${cfg.instance}?number=${encodeURIComponent(numero)}`, 25_000)
  const codigo = json?.pairingCode
  if (typeof codigo !== 'string' || !codigo) {
    return { ok: false, motivo: 'A Evolution não devolveu o código de pareamento.' }
  }
  return { ok: true, codigo }
}

/** Número (só dígitos) do WhatsApp da clínica, como a Evolution guardou. null se não souber. */
export async function numeroDaInstancia(): Promise<string | null> {
  const cfg = config()
  if (!cfg) return null
  const json = await chamar(cfg, `/instance/fetchInstances?instanceName=${encodeURIComponent(cfg.instance)}`)
  const item = Array.isArray(json) ? json[0] : json
  const bruto: unknown = item?.ownerJid ?? item?.number
  if (typeof bruto !== 'string') return null
  const digitos = bruto.split('@')[0].replace(/\D/g, '')
  return digitos.length >= 10 ? digitos : null
}

/**
 * Encerra a sessão do WhatsApp (desvincula o aparelho). Depois disso a instância
 * fica fora do ar até um QR ou código de pareamento novo. Serve para a sessão
 * "surda": aparece open mas não recebe nada (caso 04/11/2026).
 */
export async function desconectarInstancia(): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const cfg = config()
  if (!cfg) return { ok: false, motivo: 'Evolution não configurada neste ambiente.' }
  try {
    const res = await fetch(`${cfg.apiUrl}/instance/logout/${cfg.instance}`, {
      method: 'DELETE',
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) return { ok: false, motivo: `A Evolution recusou a desconexão (HTTP ${res.status}).` }
    return { ok: true }
  } catch {
    return { ok: false, motivo: 'A Evolution não respondeu ao pedido de desconexão.' }
  }
}

const NOME_CONTAINER_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

/** Nome do container da Evolution; recusa valores com cara de comando. */
export function nomeDoContainer(): string {
  const nome = process.env.EVOLUTION_CONTAINER || 'evolution_api'
  if (!NOME_CONTAINER_VALIDO.test(nome)) throw new Error('EVOLUTION_CONTAINER inválido')
  return nome
}

/**
 * Reinicia o container da Evolution (`docker restart`). Comando fixo, sem
 * nenhum texto vindo de fora — só o nome do container, vindo do ambiente.
 */
export function reiniciarContainerEvolution(): Promise<{ ok: true } | { ok: false; motivo: string }> {
  return new Promise(resolve => {
    let nome: string
    try {
      nome = nomeDoContainer()
    } catch (err) {
      resolve({ ok: false, motivo: err instanceof Error ? err.message : 'nome de container inválido' })
      return
    }
    execFile('docker', ['restart', nome], { timeout: 90_000 }, (erro, _out, stderr) => {
      if (erro) {
        resolve({ ok: false, motivo: (stderr || erro.message || 'docker restart falhou').toString().trim().slice(0, 200) })
      } else {
        resolve({ ok: true })
      }
    })
  })
}
