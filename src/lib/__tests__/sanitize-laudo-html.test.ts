import { describe, it, expect } from 'vitest'
import { sanitizeLaudoHtml } from '@/lib/sanitize-laudo-html'
import { isSafePdfRequestUrl, buildPuppeteerArgs } from '@/lib/chromium'

describe('sanitizeLaudoHtml — proteção contra HTML/SSRF injection em laudos', () => {
  it('remove scripts, iframes, SVG, manipuladores on* e URIs externas/file', () => {
    const malicioso = [
      '<p>Achados normais</p>',
      '<script>fetch("http://127.0.0.1:3000/api/secret")</script>',
      '<iframe src="file:///etc/passwd"></iframe>',
      '<svg onload="alert(1)"><circle /></svg>',
      '<img src="http://169.254.169.254/latest/meta-data" onerror="alert(1)" />',
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" />',
      '<p onclick="evil()" style="color: #111; background: url(file:///etc/passwd)">Texto seguro</p>',
    ].join('')

    const limpo = sanitizeLaudoHtml(malicioso)
    expect(limpo).toContain('<p>Achados normais</p>')
    expect(limpo).toContain('Texto seguro')
    expect(limpo).not.toMatch(/<script/i)
    expect(limpo).not.toMatch(/<iframe/i)
    expect(limpo).not.toMatch(/<svg/i)
    expect(limpo).not.toMatch(/onerror|onload|onclick/i)
    expect(limpo).not.toContain('169.254.169.254')
    expect(limpo).not.toContain('url(')
    expect(limpo).toContain('style="color: #111"')
  })

  it('preserva formatação rica legítima do TipTap e imagens base64 seguras', () => {
    const htmlTipTap =
      '<h2>Impressão Diagnóstica</h2>' +
      '<p>Fígado com <strong>ecogenicidade</strong> <em>preservada</em> e <u>bordos regulares</u>.</p>' +
      '<ul><li>Rim esquerdo sem alterações</li></ul>' +
      '<table><tbody><tr><td colspan="2">Ok</td></tr></tbody></table>' +
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="Ultrassom" />'

    const limpo = sanitizeLaudoHtml(htmlTipTap)
    expect(limpo).toContain('<h2>Impressão Diagnóstica</h2>')
    expect(limpo).toContain('<strong>ecogenicidade</strong>')
    expect(limpo).toContain('<em>preservada</em>')
    expect(limpo).toContain('<u>bordos regulares</u>')
    expect(limpo).toContain('<ul><li>Rim esquerdo sem alterações</li></ul>')
    expect(limpo).toContain('<td colspan="2">Ok</td>')
    expect(limpo).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Ultrassom" />')
  })
})

describe('chromium — allowlist de rede e sandbox por ambiente', () => {
  it('bloqueia file://, localhost e domínios externos, permitindo apenas about:blank, data:image e Google Fonts', () => {
    expect(isSafePdfRequestUrl('about:blank')).toBe(true)
    expect(isSafePdfRequestUrl('data:image/png;base64,AAAA')).toBe(true)
    expect(isSafePdfRequestUrl('https://fonts.googleapis.com/css2?family=Inter')).toBe(true)
    expect(isSafePdfRequestUrl('https://fonts.gstatic.com/s/inter/v1.woff2')).toBe(true)

    expect(isSafePdfRequestUrl('file:///etc/passwd')).toBe(false)
    expect(isSafePdfRequestUrl('http://127.0.0.1:3000/api/admin')).toBe(false)
    expect(isSafePdfRequestUrl('http://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isSafePdfRequestUrl('https://atacante.com/exfil.png')).toBe(false)
  })

  it('omite --no-sandbox quando PUPPETEER_NO_SANDBOX=false', () => {
    expect(buildPuppeteerArgs({ PUPPETEER_NO_SANDBOX: 'false' } as unknown as NodeJS.ProcessEnv))
      .not.toContain('--no-sandbox')
    expect(buildPuppeteerArgs({} as unknown as NodeJS.ProcessEnv))
      .toContain('--no-sandbox')
  })
})
