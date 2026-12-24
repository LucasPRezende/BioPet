import 'server-only'
import { launchBrowser, configureSafePdfPage, setPdfContent } from './chromium'
import {
  escHtml,
  formatarBRL,
  dataBR,
  dataHoraEmissao,
  logoDataUri,
  CSS_BASE_FINANCEIRO,
} from './generate-recibo-dinheiro-pdf'

// Fechamento mensal da clínica: extrato de cada conta (repasse, comissões,
// aluguel) na competência, para a clínica conferir, assinar e devolver.
//
// Impressão: a tabela tem largura fixa (table-layout: fixed + colgroup) e as
// colunas de data/valor nunca quebram nem encolhem; só a descrição quebra
// linha. Assim um texto comprido não empurra os valores para fora da folha
// (bug do relatório de repasse, commit 7772932).

export interface FechamentoContaData {
  conta: 'repasse' | 'comissao' | 'aluguel'
  titulo: string            // NOME_CONTA
  sentido: string           // 'Clínica deve à BioPet' / 'BioPet deve à clínica'
  saldoAnterior: number
  linhas: { data: string; descricao: string; tipo: 'cobranca' | 'pagamento' | 'aguardando' | 'cancelado'; valor: number; saldo: number }[]
  saldoFinal: number
}

export interface FechamentoClinicaData {
  clinica_nome: string
  competencia: string       // YYYY-MM
  contas: FechamentoContaData[]
  emitido_em: string
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

/** '2026-12' → 'Dezembro de 2026'. */
export function competenciaPorExtenso(competencia: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(competencia ?? ''))
  if (!m) return String(competencia ?? '')
  const mes = MESES[Number(m[2]) - 1]
  return mes ? `${mes} de ${m[1]}` : String(competencia)
}

/** Rótulo das linhas que aparecem no extrato mas não mexem no saldo. */
export const ROTULO_LINHA_INATIVA = {
  aguardando: 'aguardando recibo assinado',
  cancelado:  'cancelado',
} as const

/** Contas com mais linhas que isso começam em página nova (quebra limpa). */
const LINHAS_CONTA_LONGA = 12

/** Situação do saldo em palavras: quem deve, crédito ou quitado. */
function situacaoSaldo(conta: FechamentoContaData): string {
  if (conta.saldoFinal > 0.004) return conta.sentido
  if (conta.saldoFinal < -0.004) return 'Crédito (pago a mais)'
  return 'Quitado'
}

function valorSaldo(n: number): string {
  return escHtml(formatarBRL(n))
}

function linhaHtml(l: FechamentoContaData['linhas'][number]): string {
  const data = `<td class="c-data num">${escHtml(dataBR(l.data))}</td>`
  if (l.tipo === 'aguardando' || l.tipo === 'cancelado') {
    // Fora do saldo: valor numa célula só, riscado se cancelado, e saldo "—".
    const rotulo = ROTULO_LINHA_INATIVA[l.tipo]
    return `<tr class="inativa ${l.tipo}" data-tipo="${l.tipo}">
      ${data}
      <td class="c-desc">${escHtml(l.descricao)} <span class="rotulo">(${rotulo})</span></td>
      ${l.tipo === 'aguardando'
        // Dinheiro aguardando recibo é sempre um pagamento: fica na coluna Pagamento, em cinza.
        ? `<td class="c-valor num"></td><td class="c-valor num" data-col-inativo="pagamento"><span class="valor-inativo">${escHtml(formatarBRL(l.valor))}</span></td>`
        : `<td class="c-valor num" colspan="2"><span class="valor-inativo">${escHtml(formatarBRL(l.valor))}</span></td>`}
      <td class="c-saldo num" data-saldo="fora">—</td>
    </tr>`
  }
  const cobranca = l.tipo === 'cobranca' ? escHtml(formatarBRL(l.valor)) : ''
  const pagamento = l.tipo === 'pagamento' ? escHtml(formatarBRL(l.valor)) : ''
  return `<tr data-tipo="${escHtml(l.tipo)}">
      ${data}
      <td class="c-desc">${escHtml(l.descricao)}</td>
      <td class="c-valor num" data-col="cobranca">${cobranca}</td>
      <td class="c-valor num" data-col="pagamento">${pagamento}</td>
      <td class="c-saldo num" data-saldo="${escHtml(l.saldo)}">${valorSaldo(l.saldo)}</td>
    </tr>`
}

function contaHtml(conta: FechamentoContaData, indice: number): string {
  const longa = indice > 0 && conta.linhas.length > LINHAS_CONTA_LONGA
  const corpo = conta.linhas.length
    ? conta.linhas.map(linhaHtml).join('\n')
    : `<tr class="vazia"><td colspan="5">Nenhum lançamento nesta competência.</td></tr>`

  return `<section class="conta${longa ? ' conta-longa' : ''}" data-conta="${escHtml(conta.conta)}">
  <div class="conta-cab">
    <h2>${escHtml(conta.titulo)}</h2>
    <span class="sentido">${escHtml(conta.sentido)}</span>
  </div>
  <table class="extrato">
    <colgroup>
      <col style="width:21mm" /><col /><col style="width:29mm" /><col style="width:29mm" /><col style="width:30mm" />
    </colgroup>
    <thead>
      <tr><th>Data</th><th>Descrição</th><th class="dir">Cobrança</th><th class="dir">Pagamento</th><th class="dir">Saldo</th></tr>
    </thead>
    <tbody>
      <tr class="anterior">
        <td class="c-data"></td>
        <td class="c-desc">Saldo anterior</td>
        <td></td><td></td>
        <td class="c-saldo num" data-saldo-anterior>${valorSaldo(conta.saldoAnterior)}</td>
      </tr>
      ${corpo}
    </tbody>
    <tfoot>
      <tr class="final">
        <td colspan="4" class="c-desc">Saldo final — ${escHtml(situacaoSaldo(conta))}</td>
        <td class="c-saldo num" data-saldo-final>${valorSaldo(conta.saldoFinal)}</td>
      </tr>
    </tfoot>
  </table>
</section>`
}

function resumoHtml(d: FechamentoClinicaData): string {
  const abertas = d.contas.filter(c => Math.abs(c.saldoFinal) > 0.004)
  const aguardando = d.contas.reduce((n, c) => n + c.linhas.filter(l => l.tipo === 'aguardando').length, 0)
  const itens = abertas.length
    ? abertas.map(c => `<li><span class="r-conta">${escHtml(c.titulo)}</span>
        <span class="r-sit">${escHtml(situacaoSaldo(c))}</span>
        <span class="r-valor num">${escHtml(formatarBRL(Math.abs(c.saldoFinal)))}</span></li>`).join('\n')
    : `<li class="nenhuma">Nenhuma conta em aberto.</li>`
  const avisoAguardando = aguardando
    ? `<p class="aviso-aguardando">${aguardando} pagamento(s) em dinheiro ${aguardando === 1 ? 'aguarda' : 'aguardam'} o recibo assinado e ainda não ${aguardando === 1 ? 'entra' : 'entram'} no saldo.</p>`
    : ''
  return `<section class="resumo" data-bloco="resumo">
  <h2>Resumo das contas em aberto</h2>
  <ul>${itens}</ul>
  ${avisoAguardando}
  <p class="nota">As contas são separadas e não se compensam entre si.</p>
</section>`
}

export function montarHtmlFechamentoClinica(d: FechamentoClinicaData): string {
  const logo = logoDataUri()
  const competencia = competenciaPorExtenso(d.competencia)

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Fechamento ${escHtml(competencia)} — ${escHtml(d.clinica_nome)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  ${CSS_BASE_FINANCEIRO}
  @page{ size:A4; }
  body{ font-size:9pt; }
  .faixa{ height:14mm; border-radius:1.5mm 1.5mm 0 0; }
  .cab{ margin-top:5mm; display:flex; justify-content:space-between; align-items:flex-end; gap:6mm;
    border-bottom:1px solid #E6E1D6; padding-bottom:2.5mm; }
  .cab h1{ margin:0; font-size:14pt; letter-spacing:1.5px; text-transform:uppercase; }
  .cab .clinica{ font-size:11pt; font-weight:600; margin-top:1mm; overflow-wrap:anywhere; }
  .cab .meta{ text-align:right; font-size:9pt; color:#4B5563; white-space:nowrap; }
  .cab .meta .comp{ font-size:11pt; font-weight:700; color:#19202d; }

  .conta{ margin-top:5mm; }
  .conta-longa{ break-before:page; page-break-before:always; margin-top:0; }
  .conta-cab{ display:flex; justify-content:space-between; align-items:baseline; gap:4mm;
    border-left:3px solid #C9A96A; padding-left:2.5mm; margin-bottom:2mm;
    break-after:avoid; page-break-after:avoid; }
  .conta-cab h2{ margin:0; font-size:11.5pt; }
  .conta-cab .sentido{ font-size:8.5pt; color:#4B5563; white-space:nowrap; }

  table.extrato{ width:100%; table-layout:fixed; border-collapse:collapse; }
  table.extrato thead{ display:table-header-group; }
  table.extrato tfoot{ display:table-row-group; }
  table.extrato tr{ break-inside:avoid; page-break-inside:avoid; }
  table.extrato th{ background:#19202d; color:#fff; font-weight:600; font-size:8pt; text-align:left;
    padding:1.6mm 2mm; white-space:nowrap; }
  table.extrato td{ padding:1.4mm 2mm; border-bottom:1px solid #ECE7DC; vertical-align:top; }
  table.extrato .dir, table.extrato .c-valor, table.extrato .c-saldo{ text-align:right; }
  .c-data, .c-valor, .c-saldo{ white-space:nowrap; }
  .c-desc{ overflow-wrap:anywhere; word-break:break-word; }
  tr.anterior td{ background:#F6F3EC; font-style:italic; color:#374151; }
  tr.inativa td{ color:#9CA3AF; font-style:italic; }
  tr.inativa .rotulo{ font-size:7.5pt; }
  tr.cancelado .valor-inativo{ text-decoration:line-through; }
  tr.inativa .c-valor{ text-align:center; }
  tr.vazia td{ color:#6B7280; font-style:italic; text-align:center; }
  tr.final td{ background:#FBF6EA; border-top:1.5px solid #C9A96A; border-bottom:1.5px solid #C9A96A;
    font-weight:700; font-size:10pt; color:#19202d; }

  .resumo{ margin-top:6mm; border:1px solid #E6E1D6; padding:3mm 4mm; break-inside:avoid; page-break-inside:avoid; }
  .resumo h2{ margin:0 0 2mm 0; font-size:11pt; }
  .resumo ul{ list-style:none; margin:0; padding:0; }
  .resumo li{ display:flex; gap:4mm; padding:1.2mm 0; border-bottom:1px dashed #E6E1D6; }
  .resumo li:last-child{ border-bottom:none; }
  .resumo .r-conta{ flex:1; font-weight:600; }
  .resumo .r-sit{ color:#4B5563; white-space:nowrap; }
  .resumo .r-valor{ width:32mm; text-align:right; font-weight:700; }
  .resumo .aviso-aguardando{ margin:2mm 0 0 0; color:#6B7280; font-style:italic; }
  .resumo .nota{ margin:2mm 0 0 0; font-size:8pt; color:#6B7280; }

  .fim{ break-inside:avoid; page-break-inside:avoid; }
  .assinaturas{ margin-top:12mm; display:flex; gap:12mm; }
  .assinatura{ flex:1; }
  .assinatura .linha{ border-top:1px solid #19202d; padding-top:1.5mm; font-weight:600; overflow-wrap:anywhere; }
  .assinatura .campo{ margin-top:2.5mm; color:#374151; white-space:nowrap; }
  .emissao{ margin-top:4mm; font-size:7.5pt; color:#6B7280; text-align:right; }
</style>
</head>
<body>
<article data-doc="fechamento-clinica">
  <header class="faixa">${logo ? `<img src="${logo}" alt="BioPet" style="height:9.5mm" />` : '<span class="marca">BIOPET</span>'}</header>

  <div class="cab">
    <div>
      <h1>Fechamento mensal</h1>
      <div class="clinica">${escHtml(d.clinica_nome)}</div>
    </div>
    <div class="meta">
      Competência<br><span class="comp" data-campo="competencia">${escHtml(competencia)}</span>
    </div>
  </div>

  ${d.contas.map(contaHtml).join('\n')}

  ${resumoHtml(d)}

  <section class="fim">
  <div class="assinaturas">
    <div class="assinatura" data-assinatura="clinica">
      <div class="linha">Conferido e de acordo — pela clínica ${escHtml(d.clinica_nome)}</div>
      <div class="campo">Nome legível: ______________________________</div>
      <div class="campo">Data: ___/___/______</div>
    </div>
    <div class="assinatura" data-assinatura="biopet">
      <div class="linha">Pela BioPet Medicina Veterinária</div>
      <div class="campo">Nome legível: ______________________________</div>
      <div class="campo">Data: ___/___/______</div>
    </div>
  </div>
  <p class="emissao num">Emitido em ${escHtml(dataHoraEmissao(d.emitido_em))}</p>
  </section>
</article>
</body>
</html>`
}

// ── PDF ──────────────────────────────────────────────────────────────────────

export async function gerarFechamentoClinicaPDF(d: FechamentoClinicaData): Promise<Buffer> {
  const html = montarHtmlFechamentoClinica(d)
  const rodape = `<div style="width:100%;font-size:7px;color:#6B7280;padding:0 12mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;">
    <span>${escHtml(d.clinica_nome)} · ${escHtml(competenciaPorExtenso(d.competencia))}</span>
    <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
  </div>`

  const browser = await launchBrowser()
  try {
    const page = await browser.newPage()
    await configureSafePdfPage(page)
    await setPdfContent(page, html)
    const pdf = await page.pdf({
      format:              'A4',
      printBackground:     true,
      margin:              { top: '12mm', right: '12mm', bottom: '14mm', left: '12mm' },
      displayHeaderFooter: true,
      headerTemplate:      '<span></span>',
      footerTemplate:      rodape,
    })
    return Buffer.from(pdf)
  } finally {
    await browser.close()
  }
}
