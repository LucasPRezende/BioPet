import 'server-only'
import fs from 'fs'
import path from 'path'
import { launchBrowser, configureSafePdfPage } from './chromium'

export interface BioquimicaExame {
  codigo:    string
  nome:      string
  valor:     string
  unidade:   string
  metodo:    string
  status:    'N' | 'H' | 'L' | ''
  valor_min: number | null
  valor_max: number | null
  grupo?:    string
}

export interface BioquimicaPDFData {
  nome_pet:   string
  especie:    string
  raca:       string
  sexo:       string
  idade:      string
  peso:       string
  tutor:      string
  telefone:   string
  medico:     string
  crmv:       string
  clinica:    string
  material:   string
  data_laudo: string
  titulo?:    string
  compact?:   boolean
  resultados: BioquimicaExame[]
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  const local  = digits.startsWith('55') && digits.length > 11 ? digits.slice(2) : digits
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`
  return raw
}

function formatPeso(peso: string): string {
  const trimmed = peso.trim()
  if (!trimmed) return ''
  if (/[a-zA-Z]/.test(trimmed)) return trimmed
  return `${trimmed} kg`
}

function formatDate(dateStr: string): string {
  const d     = new Date(dateStr + 'T12:00:00')
  const day   = String(d.getDate()).padStart(2, '0')
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const year  = d.getFullYear()
  return `${day} / ${month} / ${year}`
}

function calcDotPct(valor: number, min: number, max: number): number {
  const range = max - min
  if (range <= 0) return 50
  const normalized = (valor - min) / range
  return Math.min(Math.max(10 + normalized * 80, 2), 98)
}

function buildExamRow(r: BioquimicaExame): string {
  const hasRef = r.valor_min !== null && r.valor_max !== null
  const numVal = parseFloat(r.valor.replace(',', '.'))

  let statusClass = 'normal'
  let statusText  = 'Normal'
  if (r.status === 'H' || (!isNaN(numVal) && hasRef && numVal > r.valor_max!)) {
    statusClass = 'high'; statusText = 'Alto'
  } else if (r.status === 'L' || (!isNaN(numVal) && hasRef && numVal < r.valor_min!)) {
    statusClass = 'low';  statusText = 'Baixo'
  }

  let rangeHtml = ''
  let minTd     = ''
  let maxTd     = ''

  if (hasRef) {
    const pct    = !isNaN(numVal) ? calcDotPct(numVal, r.valor_min!, r.valor_max!) : 50
    const dotCls = statusClass !== 'normal' ? `dot ${statusClass}` : 'dot'
    rangeHtml = `
      <div class="range">
        <div class="range-track">
          <div class="zone" style="left:10%;right:10%"></div>
          <div class="${dotCls}" style="left:${pct.toFixed(1)}%"></div>
        </div>
        <div class="range-labels">
          <span>${esc(String(r.valor_min ?? ''))}</span>
          <span>${esc(String(r.valor_max ?? ''))} ${esc(r.unidade)}</span>
        </div>
      </div>`
    minTd = esc(String(r.valor_min ?? ''))
    maxTd = esc(String(r.valor_max ?? ''))
  }

  return `<tr>
    <td class="exam-name">${esc(r.nome)}</td>
    <td class="result-cell"><span class="num">${esc(r.valor)}</span><span class="unit">${esc(r.unidade)}</span></td>
    <td class="num">${minTd}</td>
    <td class="num">${maxTd}</td>
    <td>${rangeHtml}</td>
    <td style="font-size:7.5pt;color:var(--muted)">${esc(r.metodo ?? '')}</td>
    <td style="text-align:center"><span class="status ${statusClass}">${statusText}</span></td>
  </tr>`
}

function toBase64(filePath: string): string | null {
  try { return fs.readFileSync(filePath).toString('base64') } catch { return null }
}

/** Dados de identificação usados no cabeçalho do laudo (cards + datas). */
export type LaudoBaseData = Omit<BioquimicaPDFData, 'resultados' | 'compact'>

/**
 * Monta o HTML do template BioPet com cabeçalho, cards de paciente/tutor/
 * solicitante, barra de datas e título preenchidos. O corpo de resultados
 * (`<tbody>` da tabela de exemplo) fica para quem chama substituir.
 * `extraCss` entra num <style> no fim do <head>.
 */
export function montarHtmlBase(data: LaudoBaseData, extraCss = ''): string {
  const templatePath = path.join(process.cwd(), 'template', 'Laudo Veterinario - final.html')
  let html = fs.readFileSync(templatePath, 'utf-8')

  const assetsDir = path.join(process.cwd(), 'template', 'assets')
  const logoB64   = toBase64(path.join(assetsDir, 'logo-full.png'))
  const sigB64    = toBase64(path.join(assetsDir, 'assinatura.png'))
  if (logoB64) html = html.replace(/src="assets\/logo-full\.png"/, `src="data:image/png;base64,${logoB64}"`)
  if (sigB64) {
    html = html.replace(/src="assets\/assinatura\.png"/, `src="data:image/png;base64,${sigB64}"`)
  } else {
    // Sem imagem de assinatura: remove o <img> para não exibir ícone quebrado
    html = html.replace(/<img class="sig-image"[^>]*>/, '')
  }

  html = html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '')

  html = html.replace('</head>', `<style>
    .num, .range-labels { font-family: 'Courier New', Courier, monospace !important; }
    * { -webkit-font-smoothing: antialiased; }
    ${extraCss}
  </style></head>`)

  if (data.titulo) {
    html = html.replace('<h2>Perfil bioquímico</h2>', `<h2>${esc(data.titulo)}</h2>`)
  }

  const telefoneFormatado = formatPhone(data.telefone)
  const pesoFormatado     = formatPeso(data.peso)
  const dataFormatada     = data.data_laudo ? formatDate(data.data_laudo) : formatDate(new Date().toISOString().slice(0, 10))
  const material          = data.material || 'Soro sanguíneo'

  const pacienteCard = `<div class="info-card">
      <div class="label">Paciente</div>
      <dl>
        <dt>Nome</dt><dd>${esc(data.nome_pet)}</dd>
        <dt>Espécie</dt><dd>${esc(data.especie)}</dd>
        ${data.raca       ? `<dt>Raça</dt><dd>${esc(data.raca)}</dd>`           : ''}
        ${data.sexo       ? `<dt>Sexo</dt><dd>${esc(data.sexo)}</dd>`           : ''}
        ${data.idade      ? `<dt>Idade</dt><dd>${esc(data.idade)}</dd>`         : ''}
        ${pesoFormatado   ? `<dt>Peso</dt><dd>${esc(pesoFormatado)}</dd>`       : ''}
      </dl>
    </div>
    <div class="info-card">
      <div class="label">Responsável Legal</div>
      <dl>
        <dt>Nome</dt><dd>${esc(data.tutor)}</dd>
        <dt>Telefone</dt><dd>${esc(telefoneFormatado)}</dd>
      </dl>
    </div>
    <div class="info-card">
      <div class="label">Solicitante</div>
      <dl>
        ${data.medico  ? `<dt>Médico(a)</dt><dd>${esc(data.medico)}</dd>`  : ''}
        ${data.crmv    ? `<dt>CRMV</dt><dd>${esc(data.crmv)}</dd>`        : ''}
        ${data.clinica ? `<dt>Clínica</dt><dd>${esc(data.clinica)}</dd>`  : ''}
        <dt>Material</dt><dd>${esc(material)}</dd>
      </dl>
    </div>`

  html = html.replace(
    /(<section class="info-grid"[^>]*>)[\s\S]*?(<\/section>)/,
    `$1${pacienteCard}$2`,
  )

  const datesHtml = `<div class="date-row">
      <span class="date-label">Emissão</span>
      <span class="date-value">${dataFormatada}</span>
    </div>`

  html = html.replace(
    /(<section class="dates-bar">)[\s\S]*?(<\/section>)/,
    `$1${datesHtml}$2`,
  )

  return html
}

/** Renderiza um HTML completo em PDF A4 sem margens. */
export async function renderizarPdf(html: string): Promise<Buffer> {
  const browser = await launchBrowser()
  try {
    const page = await browser.newPage()
    await configureSafePdfPage(page)
    await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 2 })
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30_000 })
    const pdf = await page.pdf({
      format:          'A4',
      printBackground: true,
      margin:          { top: '0', right: '0', bottom: '0', left: '0' },
    })
    return Buffer.from(pdf)
  } finally {
    await browser.close()
  }
}

export { esc as escapeHtml, calcDotPct }

export async function generateBioquimicaPDF(data: BioquimicaPDFData): Promise<Buffer> {
  let html = montarHtmlBase(data, `
    .group-header td {
      background: var(--teal-soft);
      color: var(--ink);
      font-weight: 700;
      font-size: 7.8pt;
      text-transform: uppercase;
      letter-spacing: 0.9px;
      padding: 1.5mm 4mm;
      border-top: 1.5px solid var(--teal);
      border-bottom: 1px solid var(--teal);
    }
    .group-header:first-child td { border-top: none; }
    ${data.compact ? `
    body { font-size: 8pt; }
    table.exams { font-size: 7.5pt; }
    table.exams tbody td { padding: 0.7mm 2mm; }
    table.exams thead th { padding: 1.2mm 2mm; font-size: 6.5pt; }
    .group-header td { padding: 1mm 4mm; font-size: 7pt; }
    .info-card { padding: 2.5mm 3mm; }
    .dates-bar { padding: 2mm 6mm; }
    .range { min-width: 24mm; }
    .range-track { height: 3px; }
    ` : ''}`)

  // ── Exam rows ──────────────────────────────────────────────────────────────
  let lastGrupo = ''
  const examRowParts: string[] = []
  for (const r of data.resultados.filter(r => r.valor.trim() !== '')) {
    if (r.grupo && r.grupo !== lastGrupo) {
      examRowParts.push(`<tr class="group-header"><td colspan="7">${esc(r.grupo)}</td></tr>`)
      lastGrupo = r.grupo
    }
    examRowParts.push(buildExamRow(r))
  }
  const examRows = examRowParts.join('\n')

  html = html.replace(/<tbody>[\s\S]*?<\/tbody>/, `<tbody>${examRows}</tbody>`)

  return renderizarPdf(html)
}
