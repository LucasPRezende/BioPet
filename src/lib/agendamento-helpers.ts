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
/**
 * Encaixe é "só o dia, sem horário fixo": grava sempre meia-noite da data,
 * igual ao formulário do admin e à remarcação na agenda. Assim a hora que um
 * cliente qualquer mande não vira horário falso na agenda nem nas mensagens.
 */
export function dataHoraDoEncaixe(dataHora: string): string {
  const dia = dataHora.trim().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? `${dia}T00:00:00` : dataHora
}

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
    .select('id, data_hora, duracao_minutos, encaixe, status')
    .gte('data_hora', `${diaStr}T00:00:00`)
    .lte('data_hora', `${diaStr}T23:59:59`)
    .not('status', 'in', '("cancelado","faltou")')

  // Não pode tratar falha de consulta como "sem conflito" — isso permitiria
  // dois agendamentos no mesmo horário. Lança pra o handler da rota virar um
  // 500 explícito em vez de um agendamento criado silenciosamente sobreposto.
  if (error) throw new Error(`verificarConflito: falha ao consultar agendamentos — ${error.message}`)

  const conflito = (existentes ?? []).find((ag: { id: number; data_hora: string; duracao_minutos: number | null; encaixe: boolean | null; status?: string | null }) => {
    if (ag.status === 'cancelado' || ag.status === 'faltou') return false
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

export class CatalogoInvalidoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CatalogoInvalidoError'
  }
}

export async function insertExames(agendamentoId: number, exames: ExameInput[]): Promise<void> {
  if (exames.length === 0) return
  const { error } = await supabase.from('agendamento_exames').insert(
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
  if (error) throw new Error(`insertExames: falha ao gravar exames — ${error.message}`)
}

export async function insertBioquimica(agendamentoId: number, bio: BioquimicaInput[]): Promise<void> {
  if (bio.length === 0) return
  const { error } = await supabase.from('agendamento_bioquimica').insert(
    bio.map(b => ({
      agendamento_id:      agendamentoId,
      bioquimica_exame_id: b.bioquimica_exame_id,
      valor_pix:           b.valor_pix,
      valor_cartao:        b.valor_cartao,
      comissao:            b.comissao ?? 0,
    })),
  )
  if (error) throw new Error(`insertBioquimica: falha ao gravar sub-exames — ${error.message}`)
}

export async function insertTestesRapidos(agendamentoId: number, testes: TesteRapidoInput[]): Promise<void> {
  if (testes.length === 0) return
  const { error } = await supabase.from('agendamento_testes_rapidos').insert(
    testes.map(t => ({
      agendamento_id:  agendamentoId,
      teste_rapido_id: t.teste_rapido_id,
      valor_pix:       t.valor_pix,
      valor_cartao:    t.valor_cartao,
      comissao:        t.comissao ?? 0,
    })),
  )
  if (error) throw new Error(`insertTestesRapidos: falha ao gravar testes rápidos — ${error.message}`)
}

export async function insertPcrs(agendamentoId: number, pcrs: PcrInput[]): Promise<void> {
  if (pcrs.length === 0) return
  const { error } = await supabase.from('agendamento_pcr').insert(
    pcrs.map(p => ({
      agendamento_id: agendamentoId,
      pcr_id:         p.pcr_id,
      valor_pix:      p.valor_pix,
      valor_cartao:   p.valor_cartao,
      comissao:       p.comissao ?? 0,
    })),
  )
  if (error) throw new Error(`insertPcrs: falha ao gravar PCRs — ${error.message}`)
}

interface SubCatalogoRow {
  id:           number
  preco_pix:    number | null
  preco_cartao: number | null
  comissao:     number | null
  ativo?:       boolean | null
}

/**
 * Resolve no banco os preços (`valor_pix`, `valor_cartao`) e a `comissao` de cada
 * sub-exame de bioquímica, teste rápido e PCR, ignorando o que o cliente enviou.
 * O catálogo público não devolve a comissão (ver /api/comissoes/bioquimica), e
 * mesmo o preço que a tela manda é só informativo: quem define é o banco.
 *
 * - `gratuito = true`: exame gratuito não gera comissão de clínica (comissão 0),
 *   mas o preço de catálogo continua sendo o do banco.
 * - `validarExistencia = true` (rotas de criação): ID inválido/inexistente (ou
 *   inativo, quando `exigirAtivo = true`) lança {@link CatalogoInvalidoError} → HTTP 400.
 * - Sem `validarExistencia` (compatibilidade defensiva): ID fora do catálogo
 *   fica com comissão 0 e preserva o `valor_pix`/`valor_cartao` recebidos.
 */
export async function resolverComissoes(
  bio: BioquimicaInput[],
  testes: TesteRapidoInput[],
  {
    gratuito = false,
    pcrs = [],
    validarExistencia = false,
    exigirAtivo = false,
  }: { gratuito?: boolean; pcrs?: PcrInput[]; validarExistencia?: boolean; exigirAtivo?: boolean } = {},
): Promise<{ bio: BioquimicaInput[]; testes: TesteRapidoInput[]; pcrs: PcrInput[] }> {
  const bioIds   = Array.from(new Set(bio.map(b => Number(b.bioquimica_exame_id))))
  const testeIds = Array.from(new Set(testes.map(t => Number(t.teste_rapido_id))))
  const pcrIds   = Array.from(new Set(pcrs.map(p => Number(p.pcr_id))))

  if (validarExistencia) {
    const invalido = (ids: number[]) => ids.some(id => !Number.isInteger(id) || id <= 0)
    if (invalido(bioIds))   throw new CatalogoInvalidoError('ID de exame de bioquímica inválido.')
    if (invalido(testeIds)) throw new CatalogoInvalidoError('ID de teste rápido inválido.')
    if (invalido(pcrIds))   throw new CatalogoInvalidoError('ID de PCR inválido.')
  }

  const COLS = 'id, preco_pix, preco_cartao, comissao, ativo'
  const [bioRes, testeRes, pcrRes] = await Promise.all([
    bioIds.length > 0   ? supabase.from('bioquimica_exames').select(COLS).in('id', bioIds)   : null,
    testeIds.length > 0 ? supabase.from('testes_rapidos').select(COLS).in('id', testeIds)    : null,
    pcrIds.length > 0   ? supabase.from('exames_pcr').select(COLS).in('id', pcrIds)          : null,
  ])

  if (bioRes?.error)   throw new Error(`resolverComissoes: falha ao consultar bioquimica_exames — ${bioRes.error.message}`)
  if (testeRes?.error) throw new Error(`resolverComissoes: falha ao consultar testes_rapidos — ${testeRes.error.message}`)
  if (pcrRes?.error)   throw new Error(`resolverComissoes: falha ao consultar exames_pcr — ${pcrRes.error.message}`)

  const paraMapa = (rows: SubCatalogoRow[] | null | undefined) =>
    new Map<number, SubCatalogoRow>((rows ?? []).map(r => [Number(r.id), r]))

  const mapaBio   = paraMapa(bioRes?.data as SubCatalogoRow[] | null)
  const mapaTeste = paraMapa(testeRes?.data as SubCatalogoRow[] | null)
  const mapaPcr   = paraMapa(pcrRes?.data as SubCatalogoRow[] | null)

  /** Preço e comissão do catálogo para um item; null = fora do catálogo (modo defensivo). */
  const resolver = (
    mapa: Map<number, SubCatalogoRow>, id: number, rotulo: string,
    enviado: { valor_pix?: number; valor_cartao?: number },
  ): { valor_pix: number; valor_cartao: number; comissao: number } | null => {
    const row = mapa.get(id)
    if (!row) {
      if (validarExistencia) throw new CatalogoInvalidoError(`${rotulo} #${id} não encontrado.`)
      return null
    }
    if (exigirAtivo && row.ativo === false) throw new CatalogoInvalidoError(`${rotulo} #${id} está inativo.`)
    const pix    = Number(row.preco_pix ?? enviado.valor_pix ?? 0)
    const cartao = Number(row.preco_cartao ?? row.preco_pix ?? enviado.valor_cartao ?? pix)
    return { valor_pix: pix, valor_cartao: cartao, comissao: gratuito ? 0 : Number(row.comissao ?? 0) }
  }

  return {
    bio: bio.map(b => {
      const id = Number(b.bioquimica_exame_id)
      const r  = resolver(mapaBio, id, 'Exame de bioquímica', b)
      return r ? { bioquimica_exame_id: id, ...r } : { ...b, comissao: 0 }
    }),
    testes: testes.map(t => {
      const id = Number(t.teste_rapido_id)
      const r  = resolver(mapaTeste, id, 'Teste rápido', t)
      return r ? { teste_rapido_id: id, ...r } : { ...t, comissao: 0 }
    }),
    pcrs: pcrs.map(p => {
      const id = Number(p.pcr_id)
      const r  = resolver(mapaPcr, id, 'PCR', p)
      return r ? { pcr_id: id, ...r } : { ...p, comissao: 0 }
    }),
  }
}

/**
 * Sobrescreve `duracao_minutos` de cada exame com o valor oficial de `comissoes_exame`
 * (default 30 min quando não cadastrado), impedindo que o cliente envie duração 0/1 min
 * para burlar `verificarConflito` ou o cálculo de fim do horário comercial.
 */
export async function resolverDuracoesExames(exames: ExameInput[]): Promise<ExameInput[]> {
  if (exames.length === 0) return []
  const tipos = Array.from(new Set(exames.map(e => e.tipo_exame)))
  const { data, error } = await supabase
    .from('comissoes_exame')
    .select('tipo_exame, duracao_minutos')
    .in('tipo_exame', tipos)
  if (error) throw new Error(`resolverDuracoesExames: falha ao consultar comissoes_exame — ${error.message}`)

  const mapa = new Map<string, number>()
  for (const r of (data ?? []) as { tipo_exame: string; duracao_minutos?: number | null }[]) {
    if (r.duracao_minutos != null && Number(r.duracao_minutos) > 0) {
      mapa.set(r.tipo_exame, Number(r.duracao_minutos))
    }
  }
  return exames.map(e => ({
    ...e,
    duracao_minutos: mapa.get(e.tipo_exame) ?? 30,
  }))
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
  const { data: ag, error: errAg } = await supabase
    .from('agendamentos')
    .select('forma_pagamento')
    .eq('id', agendamentoId)
    .single()
  if (errAg) throw new Error(`recalcularTotal: falha ao ler agendamento ${agendamentoId} — ${errAg.message}`)

  let total = 0
  if ((ag?.forma_pagamento ?? '').toLowerCase() !== 'gratuito') {
    const { data: exames, error: errEx } = await supabase
      .from('agendamento_exames')
      .select('valor')
      .eq('agendamento_id', agendamentoId)
    if (errEx) throw new Error(`recalcularTotal: falha ao ler exames — ${errEx.message}`)
    total = (exames ?? []).reduce((s, e) => s + Number(e.valor ?? 0), 0)
  }

  const { error: errUpd } = await supabase
    .from('agendamentos')
    .update({ valor: total > 0 ? total : null })
    .eq('id', agendamentoId)
  if (errUpd) throw new Error(`recalcularTotal: falha ao atualizar total — ${errUpd.message}`)

  return total
}

/**
 * Recalcula pela tabela o valor de TODOS os exames de um agendamento já gravado,
 * com o estado atual dele (data, encaixe, forma, responsável), e fecha o total.
 * Usado na edição pela equipe: o valor que a tela manda é ignorado; só o
 * desconto por exame (já gravado) é respeitado. Bioquímica/Teste Rápido/PCR usam
 * os itens gravados no agendamento.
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

  const [exRes, bioRes, testesRes, pcrRes] = await Promise.all([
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
    // Sem os PCRs gravados, o exame "PCR" seria repreçado a R$ 0 na edição.
    supabase.from('agendamento_pcr')
      .select('pcr_id, valor_pix, valor_cartao, comissao')
      .eq('agendamento_id', agendamentoId),
  ])
  if (exRes.error)     throw new Error(`reprecificarAgendamento: falha ao ler exames — ${exRes.error.message}`)
  if (bioRes.error)    throw new Error(`reprecificarAgendamento: falha ao ler bioquímica — ${bioRes.error.message}`)
  if (testesRes.error) throw new Error(`reprecificarAgendamento: falha ao ler testes rápidos — ${testesRes.error.message}`)
  if (pcrRes.error)    throw new Error(`reprecificarAgendamento: falha ao ler PCRs — ${pcrRes.error.message}`)

  // Agendamento antigo sem linhas de exame: o valor está só em agendamentos.valor
  // e recalcular a partir de nada zeraria o total. Não mexe.
  const linhas = (exRes.data ?? []) as (ExameInput & { id: number })[]
  if (linhas.length === 0) return null

  const forma = String(ag.forma_pagamento ?? '').toLowerCase()
  const precificados = await precificarExames(linhas, {
    forma:            formaEfetiva(ag.pagamento_responsavel, forma),
    gratuito:         forma === 'gratuito',
    bio:              (bioRes.data ?? []) as BioquimicaInput[],
    testesRapidos:    (testesRes.data ?? []) as TesteRapidoInput[],
    pcrs:             (pcrRes.data ?? []) as PcrInput[],
    dataHora:         String(ag.data_hora),
    encaixe:          !!ag.encaixe,
    pagamentoClinica: ag.pagamento_responsavel === 'clinica',
  })
  for (let i = 0; i < linhas.length; i++) {
    const { error: errUpd } = await supabase.from('agendamento_exames')
      .update({ valor: precificados[i].valor, desconto: precificados[i].desconto, horario_especial: precificados[i].horario_especial })
      .eq('id', linhas[i].id)
    if (errUpd) throw new Error(`reprecificarAgendamento: falha ao atualizar exame ${linhas[i].id} — ${errUpd.message}`)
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

/**
 * Cancelou ou faltou: encerra a cobrança em aberto para o tutor não pagar um
 * exame que não vai acontecer. Só limpa o link gravado se o MP confirmou — se
 * falhar, o id fica para nova tentativa e o webhook trata um pagamento que
 * ainda assim entre. Nunca derruba o cancelamento.
 */
export async function encerrarLinkPagamento(agendamentoId: number): Promise<void> {
  try {
    const { data: ag } = await supabase
      .from('agendamentos')
      .select('mp_preference_id, mp_payment_id')
      .eq('id', agendamentoId)
      .single()
    if (!ag?.mp_preference_id) return
    // PIX já pago: o id guardado é o do próprio pagamento, não há o que encerrar.
    if (ag.mp_preference_id === ag.mp_payment_id) return
    if (await expirarPreferenciaMp(ag.mp_preference_id)) {
      await supabase.from('agendamentos')
        .update({ mp_preference_id: null, mp_init_point: null })
        .eq('id', agendamentoId)
    }
  } catch (err) {
    console.error('[encerrarLink] falha:', err instanceof Error ? err.message : err)
  }
}

/**
 * Compara dois timestamps naive de agendamento até o minuto (`YYYY-MM-DDTHH:MM`),
 * ignorando variações de segundos (`:00` vs ausente) para saber se houve remarcação real.
 */
export function mesmaDataHoraAgendamento(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const norm = (s: string | null | undefined) => String(s ?? '').trim().slice(0, 16)
  return norm(a) === norm(b)
}
