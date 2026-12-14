import 'server-only'
import fs from 'fs'
import path from 'path'
import { launchBrowser, configureSafePdfPage } from './chromium'
import { valorPorExtenso } from './generate-recibo-pdf'

// Recibo de pagamento em dinheiro do Financeiro das clínicas.
//
// O lançamento em dinheiro nasce "aguardando assinatura" (fora do saldo). Este
// recibo é impresso, assinado pelos dois lados e a foto dele é anexada no
// sistema — só então o pagamento passa a contar. Ocupa a metade de cima da
// folha A4 (linha de corte embaixo) para economizar papel.

export interface ReciboDinheiroData {
  lancamento_id: number
  clinica_nome: string
  conta: 'repasse' | 'comissao' | 'aluguel'
  valor: number
  data: string              // YYYY-MM-DD
  pagador: string           // 'BioPet Medicina Veterinária' ou nome da clínica (pelo sentido da conta)
  recebedor: string
  observacao: string | null
  emitido_em: string        // ISO
}

/** O que o pagamento quita, no texto do recibo. */
export const DESCRICAO_RECIBO_CONTA: Record<ReciboDinheiroData['conta'], string> = {
  repasse:  'repasse de exames',
  comissao: 'comissão de exames',
  aluguel:  'aluguel do espaço',
}

// ── Helpers de formatação (também usados pelo fechamento mensal) ─────────────

/** Escapa texto vindo de dados antes de entrar no HTML. */
export function escHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function formatarBRL(n: number): string {
  return (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** 'YYYY-MM-DD' (ou ISO com hora) → 'dd/mm/aaaa', sem passar por fuso. */
export function dataBR(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''))
  if (!m) return String(s ?? '')
  return `${m[3]}/${m[2]}/${m[1]}`
}

/** Instante ISO → 'dd/mm/aaaa às HH:mm' no horário de Brasília. */
export function dataHoraEmissao(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso ?? '')
  const tz = { timeZone: 'America/Sao_Paulo' } as const
  const dia = d.toLocaleDateString('pt-BR', { ...tz, day: '2-digit', month: '2-digit', year: 'numeric' })
  const hora = d.toLocaleTimeString('pt-BR', { ...tz, hour: '2-digit', minute: '2-digit' })
  return `${dia} às ${hora}`
}

let logoCache: string | null | undefined
/** Logo da BioPet como data URI (null se o arquivo não existir). */
export function logoDataUri(): string | null {
  if (logoCache !== undefined) return logoCache
  try {
    const b64 = fs.readFileSync(path.join(process.cwd(), 'template', 'assets', 'logo-full.png')).toString('base64')
    logoCache = `data:image/png;base64,${b64}`
  } catch {
    logoCache = null
  }
  return logoCache
}

/** Estilo base comum aos PDFs do financeiro (identidade BioPet). */
export const CSS_BASE_FINANCEIRO = `
  *{ box-sizing:border-box; }
  html,body{ margin:0; padding:0; background:#fff; color:#19202d;
    font-family:'Inter', Arial, sans-serif; -webkit-font-smoothing:antialiased;
    -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .faixa{ background:#19202d; color:#fff; display:flex; align-items:center; justify-content:center; position:relative; }
  .faixa::after{ content:""; position:absolute; left:0; right:0; bottom:-2mm; height:2mm;
    background:linear-gradient(90deg,#C9A96A 0%,#EFE3C9 50%,#C9A96A 100%); }
  .faixa img{ display:block; width:auto; }
  .faixa .marca{ font-weight:700; letter-spacing:3px; font-size:14pt; }
  .num{ font-variant-numeric:tabular-nums; white-space:nowrap; }
`

function cabecalhoLogo(alturaLogoMm: number): string {
  const logo = logoDataUri()
  return logo
    ? `<img src="${logo}" alt="BioPet" style="height:${alturaLogoMm}mm" />`
    : `<span class="marca">BIOPET</span>`
}

// ── HTML ─────────────────────────────────────────────────────────────────────

export function montarHtmlReciboDinheiro(d: ReciboDinheiroData): string {
  const valorFmt = formatarBRL(d.valor)
  const extenso = valorPorExtenso(Math.abs(Number(d.valor) || 0))
  const descricao = DESCRICAO_RECIBO_CONTA[d.conta] ?? 'pagamento'
  const obs = (d.observacao ?? '').trim()

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Recibo de pagamento em dinheiro nº ${escHtml(d.lancamento_id)} — BioPet</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  ${CSS_BASE_FINANCEIRO}
  @page{ size:A4; margin:0; }
  /* Metade de cima da folha A4 (148,5 mm); embaixo, linha de corte. */
  .recibo{ width:210mm; height:146mm; position:relative; overflow:hidden; }
  .recibo .faixa{ height:15mm; }
  .corpo{ padding:6mm 14mm 0 14mm; }
  .titulo{ display:flex; justify-content:space-between; align-items:baseline;
    border-bottom:1px solid #E6E1D6; padding-bottom:2mm; }
  .titulo h1{ margin:0; font-size:13pt; letter-spacing:1.5px; text-transform:uppercase; }
  .titulo .numero{ font-size:10pt; color:#6B7280; white-space:nowrap; }
  .texto{ font-size:11pt; line-height:1.65; margin:4mm 0 0 0; text-align:justify; }
  .texto b{ font-weight:700; }
  .linha-info{ display:flex; justify-content:space-between; gap:6mm; margin-top:3mm; font-size:9pt; color:#4B5563; }
  .valor-box{ border:1.5px solid #C9A96A; background:#FBF6EA; padding:2mm 5mm; white-space:nowrap; }
  .valor-box .rot{ font-size:7pt; letter-spacing:1.5px; text-transform:uppercase; font-weight:700; margin-right:3mm; }
  .valor-box .val{ font-size:13pt; font-weight:600; }
  .obs{ margin-top:3mm; font-size:9pt; color:#374151; border-left:2px solid #C9A96A; padding:1mm 3mm;
    overflow-wrap:anywhere; }
  .assinaturas{ position:absolute; left:14mm; right:14mm; bottom:15mm; display:flex; gap:12mm; }
  .assinatura{ flex:1; font-size:8.5pt; }
  .assinatura .linha{ border-top:1px solid #19202d; padding-top:1.5mm; font-weight:600; font-size:9pt;
    overflow-wrap:anywhere; }
  .assinatura .campo{ margin-top:2.5mm; color:#374151; white-space:nowrap; }
  .rodape{ position:absolute; left:14mm; right:14mm; bottom:4mm; display:flex; justify-content:space-between;
    gap:6mm; font-size:7.5pt; color:#6B7280; border-top:1px solid #E6E1D6; padding-top:1.5mm; }
  .rodape .aviso{ font-weight:600; color:#19202d; }
  .corte{ width:210mm; border-top:1px dashed #9CA3AF; margin-top:2.5mm; text-align:center;
    font-size:7pt; color:#9CA3AF; letter-spacing:1px; padding-top:1mm; }
</style>
</head>
<body>
<article class="recibo" data-doc="recibo-dinheiro">
  <header class="faixa">${cabecalhoLogo(10)}</header>
  <div class="corpo">
    <div class="titulo">
      <h1>Recibo de pagamento em dinheiro</h1>
      <span class="numero">Lançamento nº ${escHtml(d.lancamento_id)}</span>
    </div>

    <p class="texto" data-campo="declaracao">
      Recebi(emos) de <b>${escHtml(d.pagador)}</b> a quantia de
      <b class="num">${escHtml(valorFmt)}</b> (${escHtml(extenso)}),
      referente a <b>${escHtml(descricao)}</b>, em <b class="num">${escHtml(dataBR(d.data))}</b>.
    </p>

    <div class="linha-info">
      <span>Recebedor: <b>${escHtml(d.recebedor)}</b></span>
      <span class="valor-box"><span class="rot">Valor</span><span class="val num">${escHtml(valorFmt)}</span></span>
    </div>

    ${obs ? `<div class="obs" data-campo="observacao"><b>Observação:</b> ${escHtml(obs)}</div>` : ''}
  </div>

  <section class="assinaturas">
    <div class="assinatura" data-assinatura="biopet">
      <div class="linha">Pela BioPet Medicina Veterinária</div>
      <div class="campo">Data: ___/___/______</div>
    </div>
    <div class="assinatura" data-assinatura="clinica">
      <div class="linha">Pela clínica ${escHtml(d.clinica_nome)}</div>
      <div class="campo">Nome legível: ______________________________</div>
      <div class="campo">Data: ___/___/______</div>
    </div>
  </section>

  <footer class="rodape">
    <span class="aviso">Este recibo só vale no sistema depois de assinado e anexado.</span>
    <span class="num">Emitido em ${escHtml(dataHoraEmissao(d.emitido_em))}</span>
  </footer>
</article>
<div class="corte">✂ ─ ─ ─ recortar aqui ─ ─ ─</div>
</body>
</html>`
}

// ── PDF ──────────────────────────────────────────────────────────────────────

export async function gerarReciboDinheiroPDF(d: ReciboDinheiroData): Promise<Buffer> {
  const html = montarHtmlReciboDinheiro(d)
  const browser = await launchBrowser()
  try {
    const page = await browser.newPage()
    await configureSafePdfPage(page)
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30_000 })
    const pdf = await page.pdf({
      format:          'A4',
      printBackground: true,
      margin:          { top: '0', right: '0', bottom: '0', left: '0' },
      pageRanges:      '1',
    })
    return Buffer.from(pdf)
  } finally {
    await browser.close()
  }
}
