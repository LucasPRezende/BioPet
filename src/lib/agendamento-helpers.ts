import { supabase } from './supabase'
import {
  precoExame,
  precoBioquimica,
  valorLiquido,
  fromComissao,
  formaEfetiva,
  isHorarioEspecial,
  type FormaPagamento,
} from './pricing'
import { gerarPreferenciaMp, expirarPreferenciaMp } from './mp-preference'
import { gerarPixToken } from './pix-token'
import { ehAgrupador } from './comissao-exame'

export interface ExameInput {
  tipo_exame: string
  duracao_minutos: number
  valor: number          // valor líquido (preço de tabela − desconto)
  desconto?: number      // desconto em R$ aplicado a este exame (default 0)
  horario_especial?: boolean
  descricao?: string | null
  /** Comissão da clínica parceira por este exame (snapshot de comissoes_exame). */
  comissao_clinica?: number
}

export interface BioquimicaInput {
  bioquimica_exame_id: number
  valor_pix: number
  valor_cartao: number
  comissao?: number
}

export interface TesteRapidoInput {
  teste_rapido_id: number
  valor_pix: number
  valor_cartao: number
  comissao?: number
}

export interface PcrInput {
  pcr_id: number
  valor_pix: number
  valor_cartao: number
  comissao?: number
}

export { normalizeTelefone } from './telefone'

/**
 * "Agora" no MESMO formato naive (sem timezone) usado em `data_hora`
 * (horário de Brasília, sem offset). NUNCA compare `data_hora` direto contra
 * `new Date().toISOString()` (UTC real) — a coluna é `timestamp` sem
 * timezone, então o Postgres/JS comparam os dois valores como se fossem o
 * mesmo fuso, e Brasília é UTC-3: qualquer agendamento dentro de ~3h já
 * passaria a contar como "no passado" incorretamente. Use esta função pra
 * gerar o "agora" em filtros `.gt('data_hora', ...)` / `.lt('data_hora', ...)`.
 */
export function agoraLocalISO(): string {
  const tz = 'America/Sao_Paulo'
  const agora = new Date()
  const data = agora.toLocaleDateString('en-CA', { timeZone: tz }) // YYYY-MM-DD
  const hora = agora.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }) // HH:MM:SS
  return `${data}T${hora}`
}

// Validade do link público de pagamento PIX já pago, contada da data do exame.
export const PIX_LINK_VALIDADE_DIAS = 7

/**
 * Quanto tempo o link PIX ainda abre DEPOIS de pago: 7 dias contados do exame.
 * O link circula no WhatsApp do tutor e fica lá pra sempre, então o recibo não
 * pode ficar de pé indefinidamente. Vale só para o que já foi pago — enquanto o
 * pagamento está em aberto o link continua válido, porque a cobrança pode ser
 * feita retroativamente.
 *
 * Como `data_hora` é naive (Brasília, sem offset), o "agora" é montado no mesmo
 * formato — comparar contra UTC real adiantaria a expiração em 3h.
 */
export function pixLinkExpirado(dataHora: string | null | undefined): boolean {
  if (!dataHora) return false
  const naive = String(dataHora).replace(/(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/, '')
  const exame = new Date(naive)
  if (isNaN(exame.getTime())) return false
  const agora = new Date(agoraLocalISO())
  return agora.getTime() > exame.getTime() + PIX_LINK_VALIDADE_DIAS * 24 * 60 * 60 * 1000
}

// Retorna o id do agendamento conflitante, ou null se não houver conflito.
export async function verificarConflito(
  dataHora: string,
  duracaoMin: number,
  { ignorarEncaixe = false }: { ignorarEncaixe?: boolean } = {},
): Promise<number | null> {
  const diaStr  = dataHora.split('T')[0]
  const novaIni = new Date(dataHora)
  const novaFim = new Date(novaIni.getTime() + duracaoMin * 60_000)

  const { data: existentes, error } = await supabase
    .from('agendamentos')
    .select('id, data_hora, duracao_minutos, encaixe')
    .gte('data_hora', `${diaStr}T00:00:00`)
    .lte('data_hora', `${diaStr}T23:59:59`)
    .neq('status', 'cancelado')

  // Não pode tratar falha de consulta como "sem conflito" — isso permitiria
  // dois agendamentos no mesmo horário. Lança pra o handler da rota virar um
  // 500 explícito em vez de um agendamento criado silenciosamente sobreposto.
  if (error) throw new Error(`verificarConflito: falha ao consultar agendamentos — ${error.message}`)

  const conflito = (existentes ?? []).find(ag => {
    if (ignorarEncaixe && ag.encaixe) return false
    const agIni = new Date(ag.data_hora)
    const agFim = new Date(agIni.getTime() + (ag.duracao_minutos ?? 30) * 60_000)
    return novaIni < agFim && novaFim > agIni
  })

  return conflito?.id ?? null
}

// Busca tutor pelo telefone normalizado; cria se não existir. Lança se o insert falhar.
export async function upsertTutor(telNorm: string, nome?: string, cpf?: string): Promise<number> {
  const { data: existing } = await supabase
    .from('tutores')
    .select('id, nome, cpf')
    .eq('telefone', telNorm)
    .maybeSingle()

  if (existing) {
    const updates: Record<string, unknown> = {}
    if (nome && !existing.nome) updates.nome = nome
    if (cpf && !existing.cpf)   updates.cpf  = cpf
    if (Object.keys(updates).length > 0) {
      const { error: errUpdate } = await supabase.from('tutores').update(updates).eq('id', existing.id)
      if (errUpdate) console.error('[upsertTutor] falha ao atualizar tutor', existing.id, errUpdate.message)
    }
    return existing.id
  }

  const { data: created, error } = await supabase
    .from('tutores')
    .insert({ telefone: telNorm, nome: nome ?? null, cpf: cpf ?? null })
    .select('id')
    .single()

  if (error) throw new Error(error.message)
  return created.id
}

export async function insertExames(agendamentoId: number, exames: ExameInput[]): Promise<void> {
  if (exames.length === 0) return
  await supabase.from('agendamento_exames').insert(
    exames.map(e => ({
      agendamento_id:   agendamentoId,
      tipo_exame:       e.tipo_exame,
      duracao_minutos:  e.duracao_minutos,
      valor:            e.valor,
      desconto:         e.desconto ?? 0,
      horario_especial: e.horario_especial ?? false,
      descricao:        e.descricao ?? null,
      comissao_clinica: e.comissao_clinica ?? 0,
    })),
  )
}

export async function insertBioquimica(agendamentoId: number, bio: BioquimicaInput[]): Promise<void> {
  if (bio.length === 0) return
  await supabase.from('agendamento_bioquimica').insert(
    bio.map(b => ({
      agendamento_id:      agendamentoId,
      bioquimica_exame_id: b.bioquimica_exame_id,
      valor_pix:           b.valor_pix,
      valor_cartao:        b.valor_cartao,
      comissao:            b.comissao ?? 0,
    })),
  )
}

export async function insertTestesRapidos(agendamentoId: number, testes: TesteRapidoInput[]): Promise<void> {
  if (testes.length === 0) return
  await supabase.from('agendamento_testes_rapidos').insert(
    testes.map(t => ({
      agendamento_id:  agendamentoId,
      teste_rapido_id: t.teste_rapido_id,
      valor_pix:       t.valor_pix,
      valor_cartao:    t.valor_cartao,
      comissao:        t.comissao ?? 0,
    })),
  )
}

export async function insertPcrs(agendamentoId: number, pcrs: PcrInput[]): Promise<void> {
  if (pcrs.length === 0) return
  await supabase.from('agendamento_pcr').insert(
    pcrs.map(p => ({
      agendamento_id: agendamentoId,
      pcr_id:         p.pcr_id,
      valor_pix:      p.valor_pix,
      valor_cartao:   p.valor_cartao,
      comissao:       p.comissao ?? 0,
    })),
  )
}

/**
 * Sobrescreve a `comissao` de cada sub-exame de bioquímica, teste rápido e
 * PCR com o valor do catálogo no banco. O catálogo público não devolve mais
 * essa coluna (ver /api/comissoes/bioquimica), então o cliente não teria como
 * mandar o número — e, mesmo que mande, é ignorado: quem define o repasse à
 * clínica é o banco. Id fora do catálogo → comissão 0.
 */
export async function resolverComissoes(
  bio: BioquimicaInput[],
  testes: TesteRapidoInput[],
  { gratuito = false, pcrs = [] }: { gratuito?: boolean; pcrs?: PcrInput[] } = {},
): Promise<{ bio: BioquimicaInput[]; testes: TesteRapidoInput[]; pcrs: PcrInput[] }> {
  // Exame gratuito não gera comissão de clínica.
  if (gratuito) {
    return {
      bio:    bio.map(b => ({ ...b, comissao: 0 })),
      testes: testes.map(t => ({ ...t, comissao: 0 })),
      pcrs:   pcrs.map(p => ({ ...p, comissao: 0 })),
    }
  }
  const [bioRes, testeRes, pcrRes] = await Promise.all([
    bio.length > 0
      ? supabase.from('bioquimica_exames').select('id, comissao').in('id', bio.map(b => Number(b.bioquimica_exame_id)))
      : null,
    testes.length > 0
      ? supabase.from('testes_rapidos').select('id, comissao').in('id', testes.map(t => Number(t.teste_rapido_id)))
      : null,
    pcrs.length > 0
      ? supabase.from('exames_pcr').select('id, comissao').in('id', pcrs.map(p => Number(p.pcr_id)))
      : null,
  ])

  const paraMapa = (rows: { id: number; comissao: number | null }[] | null | undefined) =>
    new Map<number, number>((rows ?? []).map(r => [Number(r.id), Number(r.comissao ?? 0)]))

  const mapaBio   = paraMapa(bioRes?.data as { id: number; comissao: number | null }[] | null)
  const mapaTeste = paraMapa(testeRes?.data as { id: number; comissao: number | null }[] | null)
  const mapaPcr   = paraMapa(pcrRes?.data as { id: number; comissao: number | null }[] | null)

  return {
    bio:    bio.map(b => ({ ...b, comissao: mapaBio.get(Number(b.bioquimica_exame_id)) ?? 0 })),
    testes: testes.map(t => ({ ...t, comissao: mapaTeste.get(Number(t.teste_rapido_id)) ?? 0 })),
    pcrs:   pcrs.map(p => ({ ...p, comissao: mapaPcr.get(Number(p.pcr_id)) ?? 0 })),
  }
}

// ─── Pricing como fonte de verdade no backend (Fase 2) ──────────────────────────

const COMISSAO_COLS =
  'tipo_exame, varia_por_horario, preco_pix_comercial, preco_cartao_comercial, ' +
  'preco_pix_fora_horario, preco_cartao_fora_horario, comissao_clinica'

interface ComissaoRowDb {
  tipo_exame:                string
  varia_por_horario:         boolean
  preco_pix_comercial:       number | null
  preco_cartao_comercial:    number | null
  preco_pix_fora_horario:    number | null
  preco_cartao_fora_horario: number | null
  comissao_clinica:          number | null
}

/**
 * Determina no backend se o agendamento cai em horário especial (fonte de verdade),
 * sem confiar em flag do cliente. Espelha o cálculo do front: usa os feriados da
 * tabela `feriados` + o horário comercial de `system_config`
 * (`horario_especial_inicio`/`_fim`, defaults 08:00–17:00), a partir do `data_hora`
 * e da duração total. Encaixe → hora vazia (mesma semântica do front: a checagem
 * passa a depender só da data — fim de semana/feriado).
 */
export async function calcularEspecial(
  dataHora: string,
  totalDuracao: number,
  encaixe: boolean,
): Promise<boolean> {
  const [datePart, timePart = ''] = dataHora.split('T')
  const hora = encaixe ? '' : timePart.slice(0, 5)

  const [{ data: feriadosRows }, { data: horarioRows }] = await Promise.all([
    supabase.from('feriados').select('data'),
    supabase.from('system_config').select('key, value').in('key', ['horario_especial_inicio', 'horario_especial_fim']),
  ])

  const feriados = (feriadosRows ?? []).map((f: { data: string }) => f.data)
  const map = Object.fromEntries((horarioRows ?? []).map((r: { key: string; value: string }) => [r.key, r.value]))
  const inicio = map['horario_especial_inicio'] ?? '08:00'
  const fim    = map['horario_especial_fim']    ?? '17:00'

  return isHorarioEspecial(hora, totalDuracao, datePart, feriados, fim, inicio)
}

/**
 * Recalcula o valor de cada exame a partir de `comissoes_exame` (fonte de verdade),
 * em vez de confiar no `valor` enviado pelo cliente. Aplica o desconto por exame.
 *  - gratuito → todos os valores 0 (não consulta a tabela). Ver [[gratuidade-admin-only]].
 *  - Bioquímica → soma dos sub-exames (`bio`), conforme a forma.
 *  - tipo sem comissão cadastrada → cai para o `valor` enviado (defensivo).
 *
 * O `horario_especial` é RECALCULADO no backend via {@link calcularEspecial}
 * (a partir de `dataHora`/`encaixe`/duração total) — o flag enviado pelo cliente é
 * ignorado, fechando a brecha de manipular o preço mandando especial=false.
 */
export async function precificarExames(
  exames: ExameInput[],
  opts: {
    forma: FormaPagamento; gratuito: boolean; bio: BioquimicaInput[]
    testesRapidos?: TesteRapidoInput[]; pcrs?: PcrInput[]; dataHora: string; encaixe: boolean
    /** Pagamento pela clínica: o repasse à BioPet é preço − comissão da clínica. */
    pagamentoClinica?: boolean
  },
): Promise<ExameInput[]> {
  const totalDuracao = exames.reduce((s, e) => s + (e.duracao_minutos ?? 0), 0)
  const especial = await calcularEspecial(opts.dataHora, totalDuracao, opts.encaixe)

  const tiposTabela = Array.from(
    new Set(exames.filter(e => !ehAgrupador(e.tipo_exame)).map(e => e.tipo_exame)),
  )

  const comMap = new Map<string, ComissaoRowDb>()
  if (!opts.gratuito && tiposTabela.length > 0) {
    const { data } = await supabase
      .from('comissoes_exame')
      .select(COMISSAO_COLS)
      .in('tipo_exame', tiposTabela)
    for (const c of (data ?? []) as unknown as ComissaoRowDb[]) comMap.set(c.tipo_exame, c)
  }

  // Comissão da clínica coletora: só abate o repasse quando o pagamento é pela clínica.
  const comissaoBio   = opts.pagamentoClinica ? opts.bio.reduce((s, b) => s + Number(b.comissao ?? 0), 0) : 0
  const comissaoTeste = opts.pagamentoClinica ? (opts.testesRapidos ?? []).reduce((s, t) => s + Number(t.comissao ?? 0), 0) : 0
  const comissaoPcr   = opts.pagamentoClinica ? (opts.pcrs ?? []).reduce((s, p) => s + Number(p.comissao ?? 0), 0) : 0

  const brutoBio = opts.gratuito
    ? 0
    : Math.max(0, precoBioquimica(
        opts.bio.map(b => ({ valor_pix: Number(b.valor_pix), valor_cartao: Number(b.valor_cartao) })),
        opts.forma,
      ) - comissaoBio)

  const brutoTeste = opts.gratuito
    ? 0
    : Math.max(0, precoBioquimica(
        (opts.testesRapidos ?? []).map(t => ({ valor_pix: Number(t.valor_pix), valor_cartao: Number(t.valor_cartao) })),
        opts.forma,
      ) - comissaoTeste)

  const brutoPcr = opts.gratuito
    ? 0
    : Math.max(0, precoBioquimica(
        (opts.pcrs ?? []).map(p => ({ valor_pix: Number(p.valor_pix), valor_cartao: Number(p.valor_cartao) })),
        opts.forma,
      ) - comissaoPcr)

  return exames.map(e => {
    const desconto = opts.gratuito ? 0 : Number(e.desconto ?? 0)
    let bruto = 0
    let comissaoClinica = 0
    if (!opts.gratuito) {
      if (e.tipo_exame === 'Bioquímica') {
        bruto = brutoBio
      } else if (e.tipo_exame === 'Teste Rápido') {
        bruto = brutoTeste
      } else if (e.tipo_exame === 'PCR') {
        bruto = brutoPcr
      } else {
        const com = comMap.get(e.tipo_exame)
        comissaoClinica = Number(com?.comissao_clinica ?? 0)
        bruto = com
          ? precoExame(fromComissao(com), { forma: opts.forma, especial })
          : Number(e.valor ?? 0)
        // Mesma regra dos sub-exames: a comissão da clínica só abate o repasse
        // quando é a clínica quem paga.
        if (opts.pagamentoClinica) bruto = Math.max(0, bruto - comissaoClinica)
      }
    }
    return {
      tipo_exame:       e.tipo_exame,
      duracao_minutos:  e.duracao_minutos,
      valor:            opts.gratuito ? 0 : valorLiquido(bruto, desconto),
      desconto,
      horario_especial: especial,
      descricao:        e.descricao ?? null,
      comissao_clinica: comissaoClinica,
    }
  })
}

/**
 * Re-deriva e persiste `agendamentos.valor` a partir das partes
 * (`agendamento_exames.valor`, já líquidos) — fonte única de verdade do total,
 * a ser chamada após qualquer mudança de exames. Respeita gratuidade: forma
 * 'gratuito' → 0 sem somar a tabela. Mantém a convenção de gravar `null` quando 0.
 * Retorna o total calculado.
 */
export async function recalcularTotal(agendamentoId: number): Promise<number> {
  const { data: ag } = await supabase
    .from('agendamentos')
    .select('forma_pagamento')
    .eq('id', agendamentoId)
    .single()

  let total = 0
  if ((ag?.forma_pagamento ?? '').toLowerCase() !== 'gratuito') {
    const { data: exames } = await supabase
      .from('agendamento_exames')
      .select('valor')
      .eq('agendamento_id', agendamentoId)
    total = (exames ?? []).reduce((s, e) => s + Number(e.valor ?? 0), 0)
  }

  await supabase
    .from('agendamentos')
    .update({ valor: total > 0 ? total : null })
    .eq('id', agendamentoId)

  return total
}

/**
 * Recalcula pela tabela o valor de TODOS os exames de um agendamento já gravado,
 * com o estado atual dele (data, encaixe, forma, responsável), e fecha o total.
 * Usado na edição pela equipe: o valor que a tela manda é ignorado; só o
 * desconto por exame (já gravado) é respeitado. Bioquímica/Teste Rápido usam os
 * itens gravados no agendamento.
 *
 * Revisão fica de fora: o preço dela vem da revisao_config, não da tabela de
 * exames — recalcular cobraria o exame cheio. Devolve null nesse caso e quando
 * o agendamento não tem linhas de exame (legado).
 */
export async function reprecificarAgendamento(agendamentoId: number): Promise<number | null> {
  const { data: ag, error } = await supabase
    .from('agendamentos')
    .select('data_hora, encaixe, forma_pagamento, pagamento_responsavel, is_revisao')
    .eq('id', agendamentoId)
    .single()
  if (error || !ag) throw new Error(`reprecificarAgendamento: agendamento ${agendamentoId} não encontrado`)
  if (ag.is_revisao) return null

  const [{ data: exames }, { data: bio }, { data: testes }] = await Promise.all([
    supabase.from('agendamento_exames')
      .select('id, tipo_exame, duracao_minutos, valor, desconto, descricao')
      .eq('agendamento_id', agendamentoId)
      .order('id'),
    supabase.from('agendamento_bioquimica')
      .select('bioquimica_exame_id, valor_pix, valor_cartao, comissao')
      .eq('agendamento_id', agendamentoId),
    supabase.from('agendamento_testes_rapidos')
      .select('teste_rapido_id, valor_pix, valor_cartao, comissao')
      .eq('agendamento_id', agendamentoId),
  ])

  // Agendamento antigo sem linhas de exame: o valor está só em agendamentos.valor
  // e recalcular a partir de nada zeraria o total. Não mexe.
  const linhas = (exames ?? []) as (ExameInput & { id: number })[]
  if (linhas.length === 0) return null

  const forma = String(ag.forma_pagamento ?? '').toLowerCase()
  const precificados = await precificarExames(linhas, {
    forma:            formaEfetiva(ag.pagamento_responsavel, forma),
    gratuito:         forma === 'gratuito',
    bio:              (bio ?? []) as BioquimicaInput[],
    testesRapidos:    (testes ?? []) as TesteRapidoInput[],
    dataHora:         String(ag.data_hora),
    encaixe:          !!ag.encaixe,
    pagamentoClinica: ag.pagamento_responsavel === 'clinica',
  })
  for (let i = 0; i < linhas.length; i++) {
    await supabase.from('agendamento_exames')
      .update({ valor: precificados[i].valor, desconto: precificados[i].desconto, horario_especial: precificados[i].horario_especial })
      .eq('id', linhas[i].id)
  }

  return recalcularTotal(agendamentoId)
}

// ─── Reconciliação do link de pagamento (Fase 2 / decisão jun/2026) ─────────────

export interface EstadoPagamento {
  forma_pagamento:       string | null
  entrega_pagamento:     string | null
  pagamento_responsavel: string | null
  valor:                 number | null
  status_pagamento:      string | null
  mp_preference_id:      string | null
  mp_init_point:         string | null
  pix_token:             string | null
}

type TipoLink = 'cartao' | 'pix' | 'nenhum'

/** Que link o agendamento DEVE ter, dado (forma, entrega, responsável). */
function linkDesejado(e: Pick<EstadoPagamento, 'forma_pagamento' | 'entrega_pagamento' | 'pagamento_responsavel'>): TipoLink {
  const forma = (e.forma_pagamento ?? '').toLowerCase()
  if (e.pagamento_responsavel === 'clinica')   return 'nenhum'
  if (forma === 'gratuito')                     return 'nenhum'
  if ((e.entrega_pagamento ?? '') !== 'link')   return 'nenhum'   // presencial / não definido
  if (forma.includes('cartao'))                 return 'cartao'
  if (forma.includes('pix'))                    return 'pix'
  return 'nenhum'                                                  // 'a confirmar' etc.
}

/**
 * Reconcilia o link de pagamento guardado com o estado atual do agendamento, após
 * uma edição. Mantém o invariante: o link gravado está sempre válido e batendo com
 * (forma, entrega, valor), ou ausente — nunca defasado-mas-válido. Regra:
 *  - JÁ PAGO (pago/pago_clinica) → não mexe em nada (mudança de valor é tratada
 *    manualmente pela equipe; não gera nem invalida link).
 *  - cartão → expira a preferência MP antiga + gera nova (quando virou cartão OU o
 *    valor mudou; se continuou cartão com mesmo valor, mantém o link).
 *  - pix    → expira MP antigo (se havia) + garante o link de pix (o pix se
 *    auto-valida pelo valor atual; não precisa regerar por mudança de valor).
 *  - nenhum (presencial/gratuito/clínica) → expira MP antigo (se havia) + limpa.
 * Best-effort: falha ao gerar/expirar no MP NÃO derruba a edição (deixa sem link).
 */
export async function reconciliarLinkPagamento(
  agendamentoId: number,
  antes: EstadoPagamento,
  depois: EstadoPagamento,
): Promise<void> {
  if (['pago', 'pago_clinica'].includes((depois.status_pagamento ?? '').toLowerCase())) return

  const desejado      = linkDesejado(depois)
  const desejadoAntes = linkDesejado(antes)
  const valorMudou    = Math.abs(Number(depois.valor ?? 0) - Number(antes.valor ?? 0)) > 0.01
  const expirarAntigo = async () => { if (antes.mp_preference_id) await expirarPreferenciaMp(antes.mp_preference_id) }
  const limpar = () =>
    supabase.from('agendamentos')
      .update({ mp_init_point: null, mp_preference_id: null, pix_token: null })
      .eq('id', agendamentoId)

  if (desejado === 'cartao') {
    if (desejadoAntes === 'cartao' && !valorMudou) return   // mesmo cartão, mesmo valor → mantém
    await expirarAntigo()
    try {
      await gerarPreferenciaMp(agendamentoId)               // grava mp_init_point/mp_preference_id
    } catch (err) {
      console.error('[reconciliarLink] falha ao gerar preferência MP:', err instanceof Error ? err.message : err)
      await limpar()                                        // best-effort: deixa sem link
    }
  } else if (desejado === 'pix') {
    if (desejadoAntes === 'pix') return                     // já era pix → mantém (auto-valida)
    await expirarAntigo()
    const pixToken = antes.pix_token ?? gerarPixToken()
    await supabase.from('agendamentos')
      .update({ pix_token: pixToken, mp_init_point: `${process.env.NEXT_PUBLIC_URL}/pagamento/pix/${pixToken}`, mp_preference_id: null })
      .eq('id', agendamentoId)
  } else {
    // nenhum: presencial / gratuito / clínica
    if (antes.mp_init_point || antes.mp_preference_id || antes.pix_token) {
      await expirarAntigo()
      await limpar()
    }
  }
}
