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
import { NOME_CONTA } from './financeiro-clinicas/regras'
import type { PagamentoNumerado } from './financeiro-clinicas/pagamentos-numerados'
import {
  desenharComprovantesPdf, prepararFolhas, type ComprovanteAnexo, type FolhaComprovante,
} from './fechamento-comprovantes'

// Fechamento mensal da clínica: extrato de cada conta (repasse, comissões,
// aluguel) na competência, para a clínica conferir, assinar e devolver.
//
// Impressão: a tabela tem largura fixa (table-layout: fixed + colgroup) e as
// colunas de data/valor nunca quebram nem encolhem; só a descrição quebra
// linha. Assim um texto comprido não empurra os valores para fora da folha
// (bug do relatório de repasse, commit 7772932).
//
// Cada pagamento leva o número dele ("PIX nº 3"). Na versão com comprovantes
// (16.17), depois das assinaturas vêm o quadro dos pagamentos do mês e uma folha
// por comprovante, com links internos: número → comprovante → de volta.

export interface FechamentoContaData {
  conta: 'repasse' | 'comissao' | 'aluguel'
  titulo: string            // NOME_CONTA
  sentido: string           // 'Clínica deve à BioPet' / 'BioPet deve à clínica'
  saldoAnterior: number
  linhas: {
    data: string
    descricao: string
    tipo: 'cobranca' | 'pagamento' | 'aguardando'
    valor: number
    saldo: number
    /** Pagamento numerado a que a linha pertence. */
    pagamento?: PagamentoNumerado
  }[]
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

/** "Aluguel R$ 509,58 + Comissões R$ 816,05" */
function partesTexto(p: PagamentoNumerado): string {
  return p.partes.map(x => `${NOME_CONTA[x.conta]} ${formatarBRL(x.valor)}`).join(' + ')
}

/** Descrição com o número do pagamento (clicável quando há comprovantes). */
function descricaoHtml(l: FechamentoContaData['linhas'][number], links: LinksComprovantes | null): string {
  const p = l.pagamento
  if (!p) return escHtml(l.descricao)
  const numero = links
    ? `<a class="ref" href="#comp-${p.ancora}"${links.ancoraDaLinha(p)}>${escHtml(p.rotulo)}</a>`
    : `<b class="ref">${escHtml(p.rotulo)}</b>`
  const eParte = p.dividido && l.tipo === 'pagamento' && !l.descricao.startsWith('Desconto')
  const separador = p.forma === 'pix' && !l.descricao.startsWith('Desconto') ? ' ' : ' · '
  const detalhe = eParte
    ? `<div class="detalhe">parte do PIX de ${escHtml(formatarBRL(p.total))}${p.partes.length > 1 ? ` (${escHtml(partesTexto(p))})` : ''}</div>`
    : ''
  return `${escHtml(l.descricao)}${separador}${numero}${detalhe}`
}

/** Links do extrato para as folhas; a primeira linha de cada pagamento é o destino do "voltar". */
class LinksComprovantes {
  private vistas = new Set<string>()
  ancoraDaLinha(p: PagamentoNumerado): string {
    if (this.vistas.has(p.ancora)) return ''
    this.vistas.add(p.ancora)
    return ` id="linha-${p.ancora}"`
  }
}

function linhaHtml(l: FechamentoContaData['linhas'][number], links: LinksComprovantes | null): string {
  const data = `<td class="c-data num">${escHtml(dataBR(l.data))}</td>`
  if (l.tipo === 'aguardando') {
    // Dinheiro aguardando recibo: fora do saldo ("—"), em cinza na coluna Pagamento.
    return `<tr class="inativa aguardando" data-tipo="aguardando">
      ${data}
      <td class="c-desc">${escHtml(l.descricao)} <span class="rotulo">(aguardando recibo assinado)</span></td>
      <td class="c-valor num"></td><td class="c-valor num" data-col-inativo="pagamento">${escHtml(formatarBRL(l.valor))}</td>
      <td class="c-saldo num" data-saldo="fora">—</td>
    </tr>`
  }
  const cobranca = l.tipo === 'cobranca' ? escHtml(formatarBRL(l.valor)) : ''
  const pagamento = l.tipo === 'pagamento' ? escHtml(formatarBRL(l.valor)) : ''
  return `<tr data-tipo="${escHtml(l.tipo)}">
      ${data}
      <td class="c-desc">${descricaoHtml(l, links)}</td>
      <td class="c-valor num" data-col="cobranca">${cobranca}</td>
      <td class="c-valor num" data-col="pagamento">${pagamento}</td>
      <td class="c-saldo num" data-saldo="${escHtml(l.saldo)}">${valorSaldo(l.saldo)}</td>
    </tr>`
}

function contaHtml(conta: FechamentoContaData, indice: number, links: LinksComprovantes | null): string {
  const longa = indice > 0 && conta.linhas.length > LINHAS_CONTA_LONGA
  const corpo = conta.linhas.length
    ? conta.linhas.map(l => linhaHtml(l, links)).join('\n')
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

/** Quadro dos pagamentos do mês, para conferir com o extrato do banco. */
function quadroHtml(pagamentos: PagamentoNumerado[]): string {
  const linhas = pagamentos.map(p => `<tr>
      <td class="c-desc"><a class="ref" href="#comp-${p.ancora}">${escHtml(p.rotulo)}</a></td>
      <td class="c-data num">${escHtml(dataBR(p.data))}</td>
      <td class="c-desc">${p.quemPaga === 'clinica' ? 'Clínica' : 'BioPet'}</td>
      <td class="c-desc">${escHtml(partesTexto(p))}${p.descontos.map(x =>
        `<div class="detalhe">Desconto em ${escHtml(NOME_CONTA[x.conta])}: ${escHtml(x.motivo)}, ${escHtml(formatarBRL(x.valor))}</div>`).join('')}</td>
      <td class="c-valor num">${escHtml(formatarBRL(p.total))}</td>
    </tr>`).join('\n')
  return `<section class="quadro" data-bloco="quadro">
  <h2>Pagamentos do mês</h2>
  <p class="nota">Um pagamento por linha, com o valor que saiu do banco ou do caixa. Clique no número para ver o comprovante.</p>
  <table class="extrato">
    <colgroup><col style="width:24mm" /><col style="width:21mm" /><col style="width:24mm" /><col /><col style="width:30mm" /></colgroup>
    <thead><tr><th>Nº</th><th>Data</th><th>Quem pagou</th><th>Para onde foi</th><th class="dir">Valor</th></tr></thead>
    <tbody>${linhas || '<tr class="vazia"><td colspan="5">Nenhum pagamento nesta competência.</td></tr>'}</tbody>
  </table>
</section>`
}

/** Uma folha = exatamente uma página (desenharComprovantesPdf conta com isso). */
function folhaHtml(f: FolhaComprovante): string {
  const p = f.pagamento
  return `<section class="folha"${f.pagina === 1 && !f.extra ? ` id="comp-${p.ancora}"` : ''} data-folha="${p.ancora}">
  <div class="folha-cab">
    <div class="folha-tit"><b>${escHtml(p.rotulo)}</b><span class="num">${escHtml(dataBR(p.data))} · ${escHtml(formatarBRL(p.total))}</span></div>
    <div class="folha-sub">${escHtml(f.extra ? `Anexo: ${f.extra}` : partesTexto(p))}${f.paginas > 1 ? ` · página ${f.pagina} de ${f.paginas}` : ''}</div>
    <a href="#linha-${p.ancora}">← Voltar ao extrato</a>
    ${f.aviso ? `<div class="folha-aviso">${escHtml(f.aviso)}</div>` : ''}
  </div>
  <div class="folha-area">${f.imagem ? `<img src="${f.imagem}" alt="" />` : ''}</div>
</section>`
}

const CSS_COMPROVANTES = `
  .quadro{ break-before:page; page-break-before:always; }
  .quadro h2{ margin:0; font-size:13pt; }
  .quadro .nota{ margin:1mm 0 3mm 0; font-size:8pt; color:#6B7280; }
  .quadro .c-valor{ font-weight:700; }
  .folha{ break-before:page; page-break-before:always; break-inside:avoid; height:266mm; }
  .folha-cab{ height:30mm; border-bottom:1px solid #E6E1D6; }
  .folha-tit{ display:flex; justify-content:space-between; font-size:13pt; font-weight:700; }
  .folha-sub{ margin:1mm 0; font-size:9pt; color:#4B5563; }
  .folha-cab a{ font-size:8.5pt; }
  .folha-aviso{ margin-top:1.5mm; font-size:9pt; font-weight:600; color:#92400E; }
  .folha-area{ height:233mm; margin-top:2mm; text-align:center; }
  .folha-area img{ max-width:100%; max-height:233mm; }
`

export function montarHtmlFechamentoClinica(
  d: FechamentoClinicaData,
  /** Só na versão com comprovantes. */
  anexos?: { pagamentos: PagamentoNumerado[]; folhas: FolhaComprovante[] },
): string {
  const links = anexos ? new LinksComprovantes() : null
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
  .ref{ font-weight:600; white-space:nowrap; }
  a{ color:#8a6e36; }
  .detalhe{ font-size:7.5pt; color:#6B7280; }
  tr.anterior td{ background:#F6F3EC; font-style:italic; color:#374151; }
  tr.inativa td{ color:#9CA3AF; font-style:italic; }
  tr.inativa .rotulo{ font-size:7.5pt; }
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
  ${anexos ? CSS_COMPROVANTES : ''}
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

  ${d.contas.map((c, i) => contaHtml(c, i, links)).join('\n')}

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
  ${anexos ? quadroHtml(anexos.pagamentos) + anexos.folhas.map(folhaHtml).join('\n') : ''}
</article>
</body>
</html>`
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/** Foto de celular pesa vários MB: reduz no próprio navegador antes de imprimir. */
const MAX_LADO_FOTO = 1600

export async function gerarFechamentoClinicaPDF(d: FechamentoClinicaData, comprovantes?: ComprovanteAnexo[]): Promise<Buffer> {
  const folhas = comprovantes ? await prepararFolhas(comprovantes) : []
  const html = montarHtmlFechamentoClinica(
    d, comprovantes ? { pagamentos: comprovantes.filter(c => !c.extra).map(c => c.pagamento), folhas } : undefined)
  const rodape = `<div style="width:100%;font-size:7px;color:#6B7280;padding:0 12mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;">
    <span>${escHtml(d.clinica_nome)} · ${escHtml(competenciaPorExtenso(d.competencia))}</span>
    <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
  </div>`

  const browser = await launchBrowser()
  try {
    const page = await browser.newPage()
    await configureSafePdfPage(page)
    await setPdfContent(page, html)
    if (folhas.some(f => f.imagem)) {
      await page.evaluate(async (max: number) => {
        for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('.folha-area img'))) {
          const escala = max / Math.max(img.naturalWidth, img.naturalHeight)
          if (!(escala < 1)) continue
          const c = document.createElement('canvas')
          c.width = Math.round(img.naturalWidth * escala)
          c.height = Math.round(img.naturalHeight * escala)
          c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
          img.src = c.toDataURL('image/jpeg', 0.85)
          await img.decode()
        }
      }, MAX_LADO_FOTO)
    }
    const pdf = await page.pdf({
      format:              'A4',
      printBackground:     true,
      margin:              { top: '12mm', right: '12mm', bottom: '14mm', left: '12mm' },
      displayHeaderFooter: true,
      headerTemplate:      '<span></span>',
      footerTemplate:      rodape,
    })
    return await desenharComprovantesPdf(Buffer.from(pdf), folhas)
  } finally {
    await browser.close()
  }
}
