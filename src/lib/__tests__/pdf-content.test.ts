import { describe, it, expect, vi } from 'vitest'
import { setPdfContent, type PdfContentPageLike } from '@/lib/chromium'

function paginaFalsa(over: Partial<PdfContentPageLike> = {}) {
  const page: PdfContentPageLike = {
    setContent: vi.fn(async () => {}),
    waitForNetworkIdle: vi.fn(async () => {}),
    evaluate: vi.fn(async () => {}),
    ...over,
  }
  return page
}

describe('setPdfContent — carga do HTML do PDF no puppeteer-core 26', () => {
  it("usa waitUntil 'load' (o 26 não aceita mais 'networkidle0') e espera a rede parar por 500 ms", async () => {
    const page = paginaFalsa()
    await setPdfContent(page, '<p>laudo</p>')

    expect(page.setContent).toHaveBeenCalledWith('<p>laudo</p>', { waitUntil: 'load', timeout: 30_000 })
    expect(page.waitForNetworkIdle).toHaveBeenCalledWith({ idleTime: 500, timeout: 30_000 })
    expect(page.evaluate).toHaveBeenCalledTimes(1) // document.fonts.ready
  })

  it('não derruba o PDF se a rede (Google Fonts) não parar no prazo', async () => {
    const page = paginaFalsa({
      waitForNetworkIdle: vi.fn(async () => { throw new Error('Timeout') }),
      evaluate: vi.fn(async () => { throw new Error('fonts indisponível') }),
    })
    await expect(setPdfContent(page, '<p>x</p>', 1_000)).resolves.toBeUndefined()
  })

  it('propaga erro do setContent (HTML não carregou = sem PDF)', async () => {
    const page = paginaFalsa({ setContent: vi.fn(async () => { throw new Error('crash') }) })
    await expect(setPdfContent(page, '<p>x</p>')).rejects.toThrow('crash')
  })
})
