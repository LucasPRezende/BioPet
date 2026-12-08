import 'server-only'
import { launchBrowser, configureSafePdfPage } from './chromium'
import { htmlEtiquetasTubo, FOLHA_LARGURA_MM } from './etiqueta-tubo-html'
import { FOLHA_ALTURA_MM, type EtiquetaTubo } from './lab-tubos'

/** PDF 10x15cm (térmica), uma ou mais folhas de faixas de etiqueta de tubo. */
export async function generateEtiquetasTuboPDF(etiquetas: EtiquetaTubo[]): Promise<Buffer> {
  const browser = await launchBrowser()
  try {
    const page = await browser.newPage()
    await configureSafePdfPage(page)
    await page.setContent(htmlEtiquetasTubo(etiquetas), { waitUntil: 'networkidle0', timeout: 30_000 })
    const pdf = await page.pdf({
      width:           `${FOLHA_LARGURA_MM}mm`,
      height:          `${FOLHA_ALTURA_MM}mm`,
      printBackground: true,
      margin:          { top: '0', right: '0', bottom: '0', left: '0' },
    })
    return Buffer.from(pdf)
  } finally {
    await browser.close()
  }
}
