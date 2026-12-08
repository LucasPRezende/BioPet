/**
 * lab-tubos.ts — tubo/recipiente de coleta dos exames de Labs Parceiros
 * (Labocani, Hormonalle). Regra pura, sem banco.
 *
 * As tabelas dos labs não dizem o tubo de cada exame, então o sistema deduz:
 *   1. Se a equipe corrigiu no catálogo (lab_exames.tubos), vale o cadastro.
 *   2. Senão, pelo NOME do exame (palavras-chave: hemograma → EDTA,
 *      coagulograma → citrato, glicose → fluoreto, urina → frasco...).
 *   3. Senão, pela CATEGORIA (Bioquímica/Hormônios/Sorologia → soro,
 *      Hematologia/PCR → EDTA...).
 *   4. Sem pista: fica sem tubo e a tela pede para conferir.
 *
 * Depois junta os tubos do pedido: o mesmo tipo de tubo no MESMO lab vira um
 * tubo só (sangue, urina, fezes). Labs diferentes nunca dividem tubo — cada
 * lab recebe a sua amostra. Lâmina, formol, parafina e swab são um por exame.
 * Exame com mais de uma amostra (ex.: cortisol basal e pós-ACTH) ganha um
 * tubo por amostra, identificado (T0H, T1H...).
 */

export const TIPOS_TUBO = [
  'edta', 'soro', 'citrato', 'fluoreto', 'heparina',
  'urina', 'fezes', 'swab', 'formol', 'lamina', 'parafina',
] as const
export type TipoTubo = typeof TIPOS_TUBO[number]

export interface InfoTubo {
  rotulo: string   // nome completo para tela e etiqueta
  curto:  string   // nome curto (chips)
  cor:    string   // cor do chip na tela (hex)
  /** Vários exames do mesmo lab podem ir no mesmo recipiente. */
  compartilha: boolean
}

export const TUBOS: Record<TipoTubo, InfoTubo> = {
  edta:     { rotulo: 'Tubo roxo (EDTA)',            curto: 'Roxo EDTA',     cor: '#7c3aed', compartilha: true },
  soro:     { rotulo: 'Tubo vermelho/amarelo (soro)', curto: 'Soro',         cor: '#dc2626', compartilha: true },
  citrato:  { rotulo: 'Tubo azul (citrato)',          curto: 'Azul citrato', cor: '#2563eb', compartilha: true },
  fluoreto: { rotulo: 'Tubo cinza (fluoreto)',        curto: 'Cinza',        cor: '#6b7280', compartilha: true },
  heparina: { rotulo: 'Tubo verde (heparina)',        curto: 'Verde',        cor: '#16a34a', compartilha: true },
  urina:    { rotulo: 'Frasco estéril (urina)',       curto: 'Urina',        cor: '#ca8a04', compartilha: true },
  fezes:    { rotulo: 'Coletor de fezes',             curto: 'Fezes',        cor: '#92400e', compartilha: true },
  swab:     { rotulo: 'Swab / coletor estéril',       curto: 'Swab',         cor: '#0891b2', compartilha: false },
  formol:   { rotulo: 'Frasco com formol (tecido)',   curto: 'Formol',       cor: '#475569', compartilha: false },
  lamina:   { rotulo: 'Lâmina',                       curto: 'Lâmina',       cor: '#64748b', compartilha: false },
  parafina: { rotulo: 'Bloco de parafina',            curto: 'Parafina',     cor: '#a16207', compartilha: false },
}

export function ehTipoTubo(v: unknown): v is TipoTubo {
  return typeof v === 'string' && (TIPOS_TUBO as readonly string[]).includes(v)
}

/** minúsculas, sem acento, espaços simples */
export function normalizarTexto(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

// ── Regras pelo nome (a ordem importa: a primeira que casar decide) ───────────

const R = (tubo: TipoTubo, re: RegExp) => ({ tubo, re })

const REGRAS_NOME: { tubo: TipoTubo; re: RegExp }[] = [
  R('parafina', /imuno-?histoquim|imunoistoquim|parafina|c-?kit|onco ?mapa|coloracao histologica/),
  R('formol',   /histopatolog|dermatohisto|biops|anatomopatolog|necrops|cell block/),
  R('urina',    /urin|uroc|urianal|\bupc\b|\beas\b|sedimentoscop|cistocentese|calculo|uccr/),
  R('fezes',    /fezes|fecal|copro|giardia|sangue oculto|tripsina fecal|elastase|parasitologico|rotavirus|panleucopenia/),
  R('swab',     /swab|cultura|antibiograma|bacterioscop|micolog|fung|dermatofit|raspado|secrec|otolog|conjuntiv|pelos|\bgram\b/),
  R('citrato',  /coagulogram|\btp\b|\btt\b|\bttpa?\b|protrombina|trombina|tromboplastina|fibrinogen|fribrinogen|dimero|antitrombina|hemossedimenta|\bvhs\b|fator (v|vii|viii|ix|x)\b/),
  R('soro',     /\(soro\)|\bserica?\b|soro amiloide|fator reumat/),
  R('fluoreto', /glicose|glicemi|lactato/),
  R('heparina', /amonia|gasometria|chumbo/),
  R('edta',     /hemograma|hematozo|reticulocit|plaqueta|volume globular|capa leucocit|compatibilidade|coombs|tipagem sangu|microfilar|knott|eritrograma|leucograma|mielograma|citometria|glicohemoglobina|hemoglobina glicosilada|hemoglobina glicada|troponina|proteina total plasmatica|ciclosporina|acth endogen|^acthb|pthrp|pth-rp|\bpcr\b|real ?time|rt-?pcr|qpcr|genotip|biologia molecular|nt-?pro ?bnp|mdr1|pkd1?|prcd|mutacao|cardiomiopatia hipertrofica|\beic\b/),
  R('lamina',   /citolog|citopatolog|\blamina\b|imprint|puncao|\bpaaf\b|esfregaco/),
]

/** PCR de fezes ou de swab: o nome do painel/agente diz a amostra. */
const REGRAS_PCR: { tubo: TipoTubo; re: RegExp }[] = [
  R('fezes', /diarre|coronav|parvov|giardia|tritrichomonas|helicobacter|yersinia|enteric/),
  R('swab',  /respirator|oral|oftalm|conjuntiv|bordetella|mycoplasma cynos|microsporum|trichophyton|sporothrix|esporotric|malassezia|dermatofit/),
]
const EH_PCR = /\bpcr\b|real ?time|biologia molecular|qpcr/

// ── Regras pela categoria ─────────────────────────────────────────────────────

const REGRAS_CATEGORIA: { tubo: TipoTubo; re: RegExp }[] = [
  R('edta',   /hematolog|biologia molecular|pcr/),
  // Hormonalle separa os hormônios por assunto (tireoide, adrenais, cálcio...):
  // tudo soro. "Diversos" da Labocani também é quase todo soro; as exceções
  // (dímero-D, glicohemoglobina, PKD1) o nome já resolve antes.
  R('soro',   /bioquim|hormon|sorolog|imunolog|endocrin|tireoid|adrena|calcio|monitoramento terapeutico|gastrointestin|pancreat|vitamina|reprodut|equinos|diversos/),
  R('urina',  /urinal|urianal|urina/),
  R('fezes',  /parasitolog/),
  R('swab',   /microbiolog/),
  R('formol', /anatomia patolog|histopatolog/),
  R('lamina', /citolog/),
]

/**
 * Perfil/combo costuma juntar sangue total (hemograma) e soro (bioquímica):
 * se o nome cita os dois, sugere os dois tubos.
 */
const PISTA_SORO_EM_PERFIL = /bioquim|\brenal|hepatic|creatinina|\bcrea\b|ureia|alt\b|tgp|ast\b|tgo|fosfatase|\bfal\b|\bggt\b|amilase|lipase|calcio|fosforo|bilirrubin|albumina|proteina total|proteinas totais|t4|tsh|colesterol|triglicer|\bna\b|\bk\b|check-?up|geriatric|pre-?operatori/
const PISTA_EDTA_EM_PERFIL = /hemograma|check-?up|geriatric|pre-?operatori/
const PISTA_URINA_EM_PERFIL = /\beas\b|urina|urinali/
const PISTA_FEZES_EM_PERFIL = /fezes|copro/
// "Perfil X" sem outra pista: soro, menos quando é cultura/citologia.
const PERFIL_SO_NOME = /^perfil/
const PERFIL_SEM_SANGUE = /cultura|citolog|antibiograma/

export type OrigemSugestao = 'cadastro' | 'nome' | 'categoria' | 'nenhuma'

export interface SugestaoTubo {
  tubos:  TipoTubo[]
  origem: OrigemSugestao
}

export interface ExameParaTubo {
  nome:       string
  categoria?: string | null
  tubos?:     string[] | null   // correção do catálogo (lab_exames.tubos)
}

/** Tubo(s) que o exame usa: cadastro > nome > categoria. */
export function sugerirTubo(e: ExameParaTubo): SugestaoTubo {
  const cadastro = (e.tubos ?? []).filter(ehTipoTubo)
  if (cadastro.length > 0) return { tubos: Array.from(new Set(cadastro)), origem: 'cadastro' }

  const nome = normalizarTexto(e.nome)
  const cat  = normalizarTexto(e.categoria)

  if (/perfil|combo|check-?up/.test(cat) || /^(perfil|check-?up)/.test(nome)) {
    const tubos: TipoTubo[] = []
    if (PISTA_EDTA_EM_PERFIL.test(nome)) tubos.push('edta')
    if (PISTA_SORO_EM_PERFIL.test(nome)) tubos.push('soro')
    if (/coagulogram/.test(nome)) tubos.push('citrato')
    if (PISTA_URINA_EM_PERFIL.test(nome)) tubos.push('urina')
    if (PISTA_FEZES_EM_PERFIL.test(nome)) tubos.push('fezes')
    if (tubos.length === 0 && PERFIL_SO_NOME.test(nome) && !PERFIL_SEM_SANGUE.test(nome)) tubos.push('soro')
    if (tubos.length > 0) return { tubos, origem: 'nome' }
  }

  if (EH_PCR.test(nome) || EH_PCR.test(cat)) {
    for (const r of REGRAS_PCR) if (r.re.test(nome)) return { tubos: [r.tubo], origem: 'nome' }
  }
  for (const r of REGRAS_NOME) if (r.re.test(nome)) return { tubos: [r.tubo], origem: 'nome' }
  for (const r of REGRAS_CATEGORIA) if (r.re.test(cat)) return { tubos: [r.tubo], origem: 'categoria' }
  return { tubos: [], origem: 'nenhuma' }
}

/**
 * Amostras de um exame com coletas em tempos diferentes. "(T0H/T1H)" →
 * ['T0H', 'T1H']; "basal e pós-ACTH" → ['Basal', 'Pós']. Uma amostra só → [].
 */
export function amostrasDoExame(nome: string): string[] {
  const n = nome.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (/\b1 AMOSTRA\b|\bBASAL OU P/.test(n)) return []
  const tempos = n.match(/T\d{1,2}H\*?(?:\s*\/\s*T\d{1,2}H\*?)+/)
  if (tempos) return tempos[0].split('/').map(t => t.replace(/[\s*]/g, ''))
  if (/BASAL\b.*\bPOS\b/.test(n)) return ['Basal', 'Pós']
  if (/\bPRE\b.*\bPOS\b/.test(n)) return ['Pré', 'Pós']
  const qtd = n.match(/\b([2-6]|DUAS|TRES|QUATRO) (?:AMOSTRAS|DOSAGENS)\b/)
  if (qtd) {
    const total = ({ DUAS: 2, TRES: 3, QUATRO: 4 } as Record<string, number>)[qtd[1]] ?? Number(qtd[1])
    return Array.from({ length: total }, (_, i) => `${i + 1} de ${total}`)
  }
  return []
}

// ── Plano de tubos do pedido ──────────────────────────────────────────────────

export interface ItemParaTubo extends ExameParaTubo {
  laboratorio_id: number
  lab_nome:       string
}

export interface RecipienteColeta {
  laboratorio_id: number
  lab_nome:       string
  tubo:           TipoTubo | null   // null = sem tubo definido (conferir)
  amostra:        string | null     // T0H, Basal... quando o exame tem várias coletas
  exames:         string[]
  /** Algum exame deste recipiente teve o tubo deduzido pela categoria ou não tem tubo. */
  conferir:       boolean
}

const ORDEM_TUBO = new Map<TipoTubo | null, number>(
  [...TIPOS_TUBO.map((t, i) => [t, i] as [TipoTubo, number]), [null, TIPOS_TUBO.length]],
)

/**
 * Junta os itens do pedido em recipientes físicos. Mesmo lab + mesmo tubo
 * (que pode ser compartilhado) = um recipiente. Lab diferente nunca junta.
 */
export function planejarTubos(itens: ItemParaTubo[]): RecipienteColeta[] {
  const recipientes: RecipienteColeta[] = []
  const compartilhado = new Map<string, RecipienteColeta>()

  for (const item of itens) {
    const sug      = sugerirTubo(item)
    const conferir = sug.origem === 'categoria' || sug.origem === 'nenhuma'
    const amostras = amostrasDoExame(item.nome)
    const tubos: (TipoTubo | null)[] = sug.tubos.length > 0 ? sug.tubos : [null]

    for (const tubo of tubos) {
      if (amostras.length > 1) {
        for (const amostra of amostras) {
          recipientes.push({
            laboratorio_id: item.laboratorio_id, lab_nome: item.lab_nome,
            tubo, amostra, exames: [item.nome], conferir,
          })
        }
        continue
      }
      if (tubo !== null && TUBOS[tubo].compartilha) {
        const chave = `${item.laboratorio_id}|${tubo}`
        const r = compartilhado.get(chave)
        if (r) {
          if (!r.exames.includes(item.nome)) r.exames.push(item.nome)
          r.conferir = r.conferir || conferir
          continue
        }
        const novo: RecipienteColeta = {
          laboratorio_id: item.laboratorio_id, lab_nome: item.lab_nome,
          tubo, amostra: null, exames: [item.nome], conferir,
        }
        compartilhado.set(chave, novo)
        recipientes.push(novo)
        continue
      }
      recipientes.push({
        laboratorio_id: item.laboratorio_id, lab_nome: item.lab_nome,
        tubo, amostra: null, exames: [item.nome], conferir,
      })
    }
  }

  return recipientes.sort((a, b) =>
    a.lab_nome.localeCompare(b.lab_nome, 'pt-BR')
    || (ORDEM_TUBO.get(a.tubo) ?? 99) - (ORDEM_TUBO.get(b.tubo) ?? 99)
    || (a.amostra ?? '').localeCompare(b.amostra ?? '', 'pt-BR'),
  )
}

/** "Labocani: 1 Roxo EDTA, 1 Soro · Hormonalle: 2 Soro" */
export function resumoTubos(recipientes: RecipienteColeta[]): string {
  const porLab = new Map<string, Map<string, number>>()
  for (const r of recipientes) {
    const m = porLab.get(r.lab_nome) ?? new Map<string, number>()
    const nome = r.tubo ? TUBOS[r.tubo].curto : 'sem tubo definido'
    m.set(nome, (m.get(nome) ?? 0) + 1)
    porLab.set(r.lab_nome, m)
  }
  return Array.from(porLab.entries())
    .map(([lab, m]) => `${lab}: ${Array.from(m.entries()).map(([t, n]) => `${n} ${t}`).join(', ')}`)
    .join(' · ')
}

// ── Etiquetas ─────────────────────────────────────────────────────────────────

export interface EtiquetaTubo {
  pedidoId:  number
  lab:       string
  tubo:      string          // rótulo do tubo
  amostra:   string | null
  numero:    number          // 1..total dentro do pedido
  total:     number
  pet:       string
  especie:   string | null
  tutor:     string
  data:      string          // dd/mm/aaaa
  exames:    string[]
}

export function montarEtiquetas(
  recipientes: RecipienteColeta[],
  ctx: { pedidoId: number; pet: string; especie: string | null; tutor: string; data: string },
): EtiquetaTubo[] {
  return recipientes.map((r, i) => ({
    pedidoId: ctx.pedidoId,
    lab:      r.lab_nome,
    tubo:     r.tubo ? TUBOS[r.tubo].rotulo : 'Tubo a definir',
    amostra:  r.amostra,
    numero:   i + 1,
    total:    recipientes.length,
    pet:      ctx.pet,
    especie:  ctx.especie,
    tutor:    ctx.tutor,
    data:     ctx.data,
    exames:   r.exames,
  }))
}

/**
 * Faixas por folha 10x15: margem de 3mm em cima e embaixo, uma linha de corte
 * antes de cada faixa e outra depois da última (7 faixas de 18mm cabem).
 */
export const ETIQUETA_ALTURA_MM = 18
export const ETIQUETA_CORTE_MM  = 2
export const FOLHA_ALTURA_MM    = 150
export const FOLHA_MARGEM_MM    = 3
export const ETIQUETAS_POR_FOLHA = Math.floor(
  (FOLHA_ALTURA_MM - 2 * FOLHA_MARGEM_MM - ETIQUETA_CORTE_MM) / (ETIQUETA_ALTURA_MM + ETIQUETA_CORTE_MM),
)

export function emFolhas<T>(lista: T[], porFolha = ETIQUETAS_POR_FOLHA): T[][] {
  const out: T[][] = []
  for (let i = 0; i < lista.length; i += porFolha) out.push(lista.slice(i, i + porFolha))
  return out
}
