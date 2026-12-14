/**
 * HTML das etiquetas de tubo (Labs Parceiros) para a térmica 10x15.
 *
 * Folha 10x15cm sem picote: as etiquetas saem em faixas de largura toda,
 * empilhadas, com uma linha tracejada e uma tesoura entre elas para cortar.
 * A térmica é preto e branco: nada de cor, o tubo vai escrito.
 */

import {
  emFolhas, ETIQUETA_ALTURA_MM, ETIQUETA_CORTE_MM, FOLHA_ALTURA_MM, FOLHA_MARGEM_MM,
  type EtiquetaTubo,
} from '@/lib/lab-tubos'

export const FOLHA_LARGURA_MM = 100

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Tesoura em SVG (não depende de fonte com o caractere ✂ no servidor).
const TESOURA = `<svg class="tesoura" viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
  <circle cx="6" cy="6" r="3" fill="none" stroke="#000" stroke-width="2"/>
  <circle cx="6" cy="18" r="3" fill="none" stroke="#000" stroke-width="2"/>
  <line x1="20" y1="4" x2="8.12" y2="15.88" stroke="#000" stroke-width="2"/>
  <line x1="14.47" y1="14.48" x2="20" y2="20" stroke="#000" stroke-width="2"/>
  <line x1="8.12" y1="8.12" x2="12" y2="12" stroke="#000" stroke-width="2"/>
</svg>`

function corte(): string {
  return `<div class="corte">${TESOURA}</div>`
}

function etiqueta(e: EtiquetaTubo): string {
  const pet = e.especie ? `${e.pet} (${e.especie})` : e.pet
  return `<div class="etiqueta">
    <div class="l1"><span class="lab">${esc(e.lab.toUpperCase())}</span><span class="num">Pedido #${e.pedidoId} · ${e.numero}/${e.total}</span></div>
    <div class="l2"><span class="tubo">${esc(e.tubo)}</span>${e.amostra ? `<span class="amostra">Amostra ${esc(e.amostra)}</span>` : ''}</div>
    <div class="l3">${esc(pet)} · ${esc(e.tutor)} · ${esc(e.data)}</div>
    <div class="exames">${e.exames.map(esc).join(' · ')}</div>
  </div>`
}

export function htmlEtiquetasTubo(etiquetas: EtiquetaTubo[]): string {
  const folhas = emFolhas(etiquetas)
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: ${FOLHA_LARGURA_MM}mm ${FOLHA_ALTURA_MM}mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000; }
  .folha { width: ${FOLHA_LARGURA_MM}mm; height: ${FOLHA_ALTURA_MM}mm; padding: ${FOLHA_MARGEM_MM}mm 3mm; overflow: hidden; page-break-after: always; }
  .folha:last-child { page-break-after: auto; }
  .etiqueta { height: ${ETIQUETA_ALTURA_MM}mm; padding: 0.4mm 1mm 1mm; overflow: hidden; display: flex; flex-direction: column; gap: 0.1mm; }
  .l1 { display: flex; justify-content: space-between; align-items: baseline; }
  .lab { font-size: 9.5pt; line-height: 1.1; font-weight: 800; letter-spacing: 0.3px; }
  .num { font-size: 7.5pt; font-weight: 700; }
  .l2 { display: flex; gap: 2mm; align-items: baseline; }
  .tubo { font-size: 8.5pt; font-weight: 700; }
  .amostra { font-size: 8pt; font-weight: 800; border: 0.3mm solid #000; padding: 0 1mm; }
  .l3 { font-size: 7pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .exames { font-size: 6.2pt; line-height: 1.15; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .corte { position: relative; height: ${ETIQUETA_CORTE_MM}mm; }
  .corte::after { content: ''; position: absolute; left: 3.5mm; right: 0; top: 50%; border-top: 0.25mm dashed #000; }
  .tesoura { position: absolute; left: 0; top: 50%; transform: translateY(-50%); }
</style></head><body>
${folhas.map(folha => `<div class="folha">${corte()}${folha.map(e => etiqueta(e) + corte()).join('')}</div>`).join('\n')}
</body></html>`
}
