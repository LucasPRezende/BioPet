import 'server-only'
import fs from 'fs'
import type { Page } from 'puppeteer-core'

const WIN_CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Users\\' + (process.env.USERNAME ?? 'user') + '\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
]

const LINUX_CHROME_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
]

const CHROMIUM_URL =
  'https://github.com/Sparticuz/chromium/releases/download/v131.0.1/chromium-v131.0.1-pack.tar'

export function buildPuppeteerArgs(env: NodeJS.ProcessEnv = process.env): string[] {
  const base = ['--disable-dev-shm-usage', '--disable-gpu', '--no-first-run']
  if (env.PUPPETEER_NO_SANDBOX === 'false') {
    return base
  }
  return ['--no-sandbox', '--disable-setuid-sandbox', ...base]
}

export function isSafePdfRequestUrl(rawUrl: string): boolean {
  const url = (rawUrl ?? '').trim()
  if (!url) return false
  if (url === 'about:blank') return true

  const lower = url.toLowerCase()
  if (
    lower.startsWith('data:image/') ||
    lower.startsWith('data:font/') ||
    lower.startsWith('data:application/font')
  ) {
    return true
  }

  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com')
    )
  } catch {
    return false
  }
}

interface InterceptableRequest {
  url: () => string
  continue: () => Promise<void>
  abort: (errorCode?: 'blockedbyclient') => Promise<void>
}

export interface SafePdfPageLike {
  setRequestInterception?: (enabled: boolean) => Promise<void>
  on?: (event: 'request', handler: (req: InterceptableRequest) => void) => unknown
}

export async function configureSafePdfPage(page: Page | SafePdfPageLike): Promise<void> {
  if (typeof page.setRequestInterception !== 'function' || typeof page.on !== 'function') {
    return
  }
  await page.setRequestInterception(true)
  ;(page.on as (event: 'request', handler: (req: InterceptableRequest) => void) => unknown)(
    'request',
    (req: InterceptableRequest) => {
      if (isSafePdfRequestUrl(req.url())) {
        void req.continue().catch(() => {})
      } else {
        void req.abort('blockedbyclient').catch(() => {})
      }
    },
  )
}

export interface PdfContentPageLike {
  setContent: (html: string, opts: { waitUntil: 'load'; timeout: number }) => Promise<unknown>
  waitForNetworkIdle: (opts: { idleTime: number; timeout: number }) => Promise<unknown>
  evaluate: (fn: () => unknown) => Promise<unknown>
}

/**
 * Carrega o HTML do PDF e espera a rede parar (fontes do Google) e as fontes ficarem prontas.
 * O puppeteer-core 25+ tirou o `waitUntil: 'networkidle0'` do setContent; este é o equivalente:
 * 'load' + 500 ms sem requisições. Se a rede não parar no prazo, segue e gera o PDF mesmo assim
 * (fonte de fallback é melhor que laudo sem PDF).
 */
export async function setPdfContent(page: PdfContentPageLike, html: string, timeout = 30_000): Promise<void> {
  await page.setContent(html, { waitUntil: 'load', timeout })
  try {
    await page.waitForNetworkIdle({ idleTime: 500, timeout })
  } catch {
    // rede lenta ou bloqueada: gera com o que já carregou
  }
  await page
    .evaluate(() => (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready)
    .catch(() => {})
}

function findLocalChrome(): string | null {
  const paths = process.platform === 'win32' ? WIN_CHROME_PATHS : LINUX_CHROME_PATHS
  return paths.find(p => fs.existsSync(p)) ?? null
}

export async function launchBrowser() {
  const puppeteer = await import('puppeteer-core')
  const args = buildPuppeteerArgs()

  // 1. Explicit override via env var
  if (process.env.CHROMIUM_PATH) {
    return puppeteer.launch({
      executablePath: process.env.CHROMIUM_PATH,
      headless: true,
      args,
    })
  }

  // 2. Auto-detect locally installed Chrome/Chromium (Windows + Linux VPS)
  const localChrome = findLocalChrome()
  if (localChrome) {
    return puppeteer.launch({
      executablePath: localChrome,
      headless: true,
      args,
    })
  }

  // 3. Vercel / Lambda — download Chromium from Sparticuz
  const chromium = await import('@sparticuz/chromium-min')
  return puppeteer.launch({
    args:            chromium.default.args,
    defaultViewport: { width: 1280, height: 800 },
    executablePath:  await chromium.default.executablePath(
      process.env.CHROMIUM_DOWNLOAD_URL ?? CHROMIUM_URL,
    ),
    headless: true,
  })
}
