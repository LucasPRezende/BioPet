'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { parseMoeda } from '@/lib/moeda'
import { TIPOS_TUBO, TUBOS, type TipoTubo } from '@/lib/lab-tubos'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface Laboratorio {
  id:                       number
  nome:                     string
  ativo:                    boolean
  pagamento_modo:           'mensal' | 'por_pedido'
  pagamento_dia_vencimento: number | null
  pagamento_prazo_dias:     number
  margem_cliente_pct:       number
  margem_parceiro_pct:      number
  contato:                  string | null
  observacoes:              string | null
}

interface Exame {
  id:                      number
  laboratorio_id:          number
  codigo:                  string | null
  nome:                    string
  categoria:               string | null
  material:                string | null
  prazo_dias_uteis:        number | null
  custo:                   number | null
  preco_cliente:           number | null
  preco_parceiro:          number | null
  sob_consulta:            boolean
  ativo:                   boolean
  preco_cliente_final:     number | null
  preco_parceiro_final:    number | null
  preco_cliente_ajustado:  boolean
  preco_parceiro_ajustado: boolean
  lucro_cliente:           number | null
  lucro_parceiro:          number | null
  tubos?:                  string[] | null
  tubo_sugerido?:          { tubos: TipoTubo[]; origem: 'cadastro' | 'nome' | 'categoria' | 'nenhuma' }
}

type CampoValor = 'custo' | 'preco_cliente' | 'preco_parceiro'

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number | null) =>
  n === null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const paraCampo = (n: number | null) => (n === null ? '' : n.toFixed(2).replace('.', ','))

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

const INPUT = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
const LABEL = 'block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1'

const LINKS = [
  { href: '/admin/labs',            rotulo: 'Catálogo' },
  { href: '/admin/labs/pedidos',    rotulo: 'Pedidos' },
  { href: '/admin/labs/faturas',    rotulo: 'Faturas' },
  { href: '/admin/labs/pagar',      rotulo: 'Pagar labs' },
  { href: '/admin/labs/financeiro', rotulo: 'Financeiro' },
]

async function patchJSON(url: string, body: unknown): Promise<{ ok: boolean; erro?: string }> {
  try {
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    return res.ok ? { ok: true } : { ok: false, erro: data.error ?? 'Erro ao salvar.' }
  } catch {
    return { ok: false, erro: 'Falha de conexão.' }
  }
}

function Modal({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4 py-6 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-auto" onClick={e => e.stopPropagation()}>
        <div className="bg-[#19202d] px-6 py-4 flex items-center justify-between">
          <h3 className="text-white font-bold text-sm">{titulo}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white text-xl leading-none">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

// ── Configuração do laboratório ───────────────────────────────────────────────

function ConfigLab({ lab, onSaved }: { lab: Laboratorio; onSaved: (msg: string) => void }) {
  const [margemCli,  setMargemCli]  = useState(String(lab.margem_cliente_pct).replace('.', ','))
  const [margemParc, setMargemParc] = useState(String(lab.margem_parceiro_pct).replace('.', ','))
  const [modo,       setModo]       = useState(lab.pagamento_modo)
  const [dia,        setDia]        = useState(lab.pagamento_dia_vencimento ? String(lab.pagamento_dia_vencimento) : '')
  const [prazo,      setPrazo]      = useState(String(lab.pagamento_prazo_dias ?? 0))
  const [contato,    setContato]    = useState(lab.contato ?? '')
  const [obs,        setObs]        = useState(lab.observacoes ?? '')
  const [ativo,      setAtivo]      = useState(lab.ativo)
  const [saving,     setSaving]     = useState(false)
  const [erro,       setErro]       = useState('')

  async function salvar() {
    setErro('')
    const body: Record<string, unknown> = {
      margem_cliente_pct:  margemCli.trim().replace(',', '.'),
      margem_parceiro_pct: margemParc.trim().replace(',', '.'),
      pagamento_modo:      modo,
      contato,
      observacoes:         obs,
      ativo,
    }
    if (modo === 'mensal') body.pagamento_dia_vencimento = dia.trim() === '' ? null : Number(dia)
    else body.pagamento_prazo_dias = prazo.trim() === '' ? 0 : Number(prazo)
    setSaving(true)
    const r = await patchJSON(`/api/labs/laboratorios/${lab.id}`, body)
    setSaving(false)
    if (!r.ok) { setErro(r.erro ?? 'Erro ao salvar.'); return }
    onSaved(`Configuração da ${lab.nome} salva. Vale para os próximos pedidos.`)
  }

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-[#19202d]">Configuração · {lab.nome}</h2>
        <label className="flex items-center gap-2 text-sm text-gray-500 select-none">
          <input type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)} className="rounded border-gray-300" />
          Laboratório ativo
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="space-y-3">
          <p className="text-xs font-semibold text-[#8a6e36]">Preço de venda (sobre o custo)</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Margem cliente %</label>
              <input className={INPUT} inputMode="decimal" value={margemCli} onChange={e => setMargemCli(e.target.value)} />
            </div>
            <div>
              <label className={LABEL}>Margem parceiro %</label>
              <input className={INPUT} inputMode="decimal" value={margemParc} onChange={e => setMargemParc(e.target.value)} />
            </div>
          </div>
          <p className="text-[11px] text-gray-400">
            Cliente = tutor direto. Parceiro = pedido de clínica/vet. Preço = custo × (1 + margem).
          </p>
        </div>

        <div className="space-y-3">
          <p className="text-xs font-semibold text-[#8a6e36]">Como a BioPet paga o lab</p>
          <div className="flex gap-2">
            {(['mensal', 'por_pedido'] as const).map(m => (
              <button key={m} type="button" onClick={() => setModo(m)}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition ${modo === m
                  ? 'bg-[#19202d] text-white border-[#19202d]'
                  : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}>
                {m === 'mensal' ? 'Mensal' : 'Por pedido'}
              </button>
            ))}
          </div>
          {modo === 'mensal' ? (
            <div>
              <label className={LABEL}>Dia do vencimento (mês seguinte)</label>
              <input className={INPUT} inputMode="numeric" placeholder="10" value={dia} onChange={e => setDia(e.target.value)} />
              <p className="text-[11px] text-gray-400 mt-1">Acumula os envios do mês. Vazio = dia 10.</p>
            </div>
          ) : (
            <div>
              <label className={LABEL}>Prazo após o envio (dias)</label>
              <input className={INPUT} inputMode="numeric" value={prazo} onChange={e => setPrazo(e.target.value)} />
              <p className="text-[11px] text-gray-400 mt-1">Cada pedido é pago à parte. 0 = à vista.</p>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div>
            <label className={LABEL}>Contato</label>
            <textarea className={INPUT} rows={2} value={contato} onChange={e => setContato(e.target.value)} />
          </div>
          <div>
            <label className={LABEL}>Observações</label>
            <textarea className={INPUT} rows={2} value={obs} onChange={e => setObs(e.target.value)} />
          </div>
        </div>
      </div>

      {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</p>}
      <div className="flex justify-end">
        <button onClick={salvar} disabled={saving}
          className="bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-5 py-2.5 rounded-lg text-sm transition disabled:opacity-40">
          {saving ? 'Salvando...' : 'Salvar configuração'}
        </button>
      </div>
    </div>
  )
}

// ── Célula de valor editável ──────────────────────────────────────────────────

function CelulaValor({
  exame, campo, onSalvar,
}: {
  exame: Exame
  campo: CampoValor
  onSalvar: (exame: Exame, campo: CampoValor, valor: number | null) => Promise<boolean>
}) {
  const [editando, setEditando] = useState(false)
  const [texto,    setTexto]    = useState('')
  const [salvando, setSalvando] = useState(false)
  const [invalido, setInvalido] = useState(false)
  const enviando = useRef(false)   // Enter + blur não podem salvar duas vezes

  const mostrado = campo === 'custo' ? exame.custo
    : campo === 'preco_cliente' ? exame.preco_cliente_final : exame.preco_parceiro_final
  const ajustado = campo === 'preco_cliente' ? exame.preco_cliente_ajustado
    : campo === 'preco_parceiro' ? exame.preco_parceiro_ajustado : false

  if (exame.sob_consulta && campo !== 'custo') {
    return <span className="text-[10px] font-bold text-orange-600">SOB CONSULTA</span>
  }

  function abrir() {
    setTexto(paraCampo(mostrado))
    setInvalido(false)
    setEditando(true)
  }

  async function confirmar() {
    const limpo = texto.trim()
    if (limpo === paraCampo(mostrado)) { setEditando(false); return }
    // Custo vazio não é permitido em exame com preço; preço vazio = volta à margem.
    const valor = limpo === '' ? null : parseMoeda(limpo)
    if (valor !== null && (!Number.isFinite(valor) || valor < 0)) { setInvalido(true); return }
    if (enviando.current) return
    enviando.current = true
    setSalvando(true)
    const ok = await onSalvar(exame, campo, valor)
    setSalvando(false)
    enviando.current = false
    if (ok) setEditando(false)
  }

  if (editando) {
    return (
      <input
        autoFocus
        value={texto}
        disabled={salvando}
        inputMode="decimal"
        onChange={e => { setTexto(e.target.value); setInvalido(false) }}
        onBlur={confirmar}
        onKeyDown={e => {
          if (e.key === 'Enter') confirmar()
          if (e.key === 'Escape') setEditando(false)
        }}
        placeholder={campo === 'custo' ? '' : 'margem'}
        className={`w-24 border rounded-lg px-2 py-1 text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#8a6e36] ${invalido ? 'border-red-400' : 'border-gray-200'}`}
      />
    )
  }

  return (
    <div className="flex items-center justify-end gap-1">
      <button type="button" onClick={abrir} title="Clique para ajustar"
        className={`px-1.5 py-0.5 rounded text-xs whitespace-nowrap hover:bg-[#8a6e36]/10 ${ajustado ? 'font-semibold text-[#8a6e36] bg-[#8a6e36]/10' : 'text-gray-700'}`}>
        {brl(mostrado)}
      </button>
      {ajustado && (
        <button type="button" title="Ajustado à mão — voltar a usar a margem do lab"
          onClick={() => onSalvar(exame, campo, null)}
          className="text-[10px] text-gray-400 hover:text-[#8a6e36] leading-none">↺</button>
      )}
    </div>
  )
}

// ── Modal: novo exame / editar dados ──────────────────────────────────────────

function ExameModal({
  lab, exame, categorias, onClose, onSaved,
}: {
  lab: Laboratorio
  exame: Exame | null
  categorias: string[]
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [nome,      setNome]      = useState(exame?.nome ?? '')
  const [categoria, setCategoria] = useState(exame?.categoria ?? '')
  const [material,  setMaterial]  = useState(exame?.material ?? '')
  const [prazo,     setPrazo]     = useState(exame?.prazo_dias_uteis !== null && exame?.prazo_dias_uteis !== undefined ? String(exame.prazo_dias_uteis) : '')
  const [custo,     setCusto]     = useState(paraCampo(exame?.custo ?? null))
  const [sob,       setSob]       = useState(exame?.sob_consulta ?? false)
  // null = automático (sugestão do sistema); lista = correção da equipe
  const tubosIniciais = exame?.tubos && exame.tubos.length > 0 ? (exame.tubos as TipoTubo[]) : null
  const [tubosSel,  setTubosSel]  = useState<TipoTubo[] | null>(tubosIniciais)
  const [saving,    setSaving]    = useState(false)
  const [erro,      setErro]      = useState('')

  const custoNum = custo.trim() === '' ? null : parseMoeda(custo)
  const previa = (margem: number) =>
    custoNum !== null && Number.isFinite(custoNum) ? Math.round(custoNum * (1 + margem / 100) * 100) / 100 : null

  async function salvar() {
    setErro('')
    if (!nome.trim()) { setErro('Informe o nome do exame.'); return }
    if (custoNum !== null && (!Number.isFinite(custoNum) || custoNum < 0)) { setErro('Custo inválido.'); return }
    if (!sob && custoNum === null) { setErro('Informe o custo do laboratório (ou marque sob consulta).'); return }
    const body = {
      nome:             nome.trim(),
      categoria:        categoria.trim() || null,
      material:         material.trim() || null,
      prazo_dias_uteis: prazo.trim() === '' ? null : Number(prazo),
      custo:            custoNum,
      sob_consulta:     sob,
      // Só manda o tubo se mudou (o campo depende da migration v60).
      ...(JSON.stringify(tubosSel) !== JSON.stringify(tubosIniciais) ? { tubos: tubosSel } : {}),
    }
    setSaving(true)
    try {
      const res = exame
        ? await fetch(`/api/labs/exames/${exame.id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          })
        : await fetch('/api/labs/exames', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, laboratorio_id: lab.id }),
          })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setErro(data.error ?? 'Erro ao salvar.'); setSaving(false); return }
      onSaved(exame ? 'Exame atualizado.' : `Exame criado na ${lab.nome}.`)
    } catch {
      setErro('Falha de conexão.')
      setSaving(false)
    }
  }

  return (
    <Modal titulo={exame ? 'Editar exame' : `Novo exame · ${lab.nome}`} onClose={onClose}>
      <div className="p-6 space-y-4">
        <div>
          <label className={LABEL}>Nome</label>
          <input className={INPUT} value={nome} onChange={e => setNome(e.target.value)} autoFocus />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Categoria</label>
            <input className={INPUT} list="labs-categorias" value={categoria} onChange={e => setCategoria(e.target.value)} />
            <datalist id="labs-categorias">
              {categorias.map(c => <option key={c} value={c} />)}
            </datalist>
          </div>
          <div>
            <label className={LABEL}>Material</label>
            <input className={INPUT} value={material} onChange={e => setMaterial(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Prazo (dias úteis)</label>
            <input className={INPUT} inputMode="numeric" value={prazo} onChange={e => setPrazo(e.target.value)} />
          </div>
          <div>
            <label className={LABEL}>Custo do lab (R$)</label>
            <input className={INPUT} inputMode="decimal" value={custo} onChange={e => setCusto(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={LABEL}>Tubo de coleta</label>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setTubosSel(null)}
              className={`text-xs px-2.5 py-1 rounded-full border transition ${tubosSel === null ? 'bg-[#19202d] text-white border-[#19202d]' : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}>
              Automático{exame?.tubo_sugerido && tubosSel === null && exame.tubo_sugerido.origem !== 'cadastro'
                ? `: ${exame.tubo_sugerido.tubos.map(x => TUBOS[x].curto).join(' + ') || 'sem sugestão'}` : ''}
            </button>
            {TIPOS_TUBO.map(tp => {
              const marcado = tubosSel?.includes(tp) ?? false
              return (
                <button key={tp} type="button"
                  onClick={() => setTubosSel(atual => {
                    const base = atual ?? []
                    const novo = base.includes(tp) ? base.filter(x => x !== tp) : [...base, tp]
                    return novo.length === 0 ? null : novo
                  })}
                  className={`text-xs px-2.5 py-1 rounded-full border transition ${marcado ? 'text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                  style={marcado ? { background: TUBOS[tp].cor, borderColor: TUBOS[tp].cor } : undefined}>
                  {TUBOS[tp].curto}
                </button>
              )
            })}
          </div>
          <p className="text-[11px] text-gray-400 mt-1">Automático: o sistema deduz pelo nome e pela categoria. Marque um ou mais tubos para fixar.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 select-none">
          <input type="checkbox" checked={sob} onChange={e => setSob(e.target.checked)} className="rounded border-gray-300" />
          Sob consulta (sem preço fechado — não entra em pedido)
        </label>
        {!sob && custoNum !== null && Number.isFinite(custoNum) && (
          <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
            Pela margem: cliente <b>{brl(previa(lab.margem_cliente_pct))}</b> · parceiro <b>{brl(previa(lab.margem_parceiro_pct))}</b>.
            {' '}Ajuste à mão direto na tabela, se precisar.
          </p>
        )}
        {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</p>}
        <div className="flex gap-3 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 border border-gray-200 text-gray-500 py-2.5 rounded-lg text-sm hover:bg-gray-50 transition">
            Cancelar
          </button>
          <button type="button" onClick={salvar} disabled={saving}
            className="flex-1 bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-40">
            {saving ? 'Salvando...' : exame ? 'Salvar' : 'Criar exame'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function LabsCatalogoPage() {
  const [labs,     setLabs]     = useState<Laboratorio[]>([])
  const [exames,   setExames]   = useState<Exame[]>([])
  const [loading,  setLoading]  = useState(true)
  const [erro,     setErro]     = useState('')
  const [sucesso,  setSucesso]  = useState('')
  const [labId,    setLabId]    = useState<number | null>(null)
  const [busca,    setBusca]    = useState('')
  const [catFiltro, setCatFiltro] = useState('')
  const [verInativos, setVerInativos] = useState(false)
  const [modal,    setModal]    = useState<{ exame: Exame | null } | null>(null)
  const [versaoConfig, setVersaoConfig] = useState(0)

  const carregar = useCallback(async () => {
    try {
      const res = await fetch('/api/labs/exames?incluir_inativos=1')
      const d = await res.json()
      if (!res.ok) { setErro(d.error ?? 'Erro ao carregar o catálogo.'); return }
      setLabs(d.laboratorios)
      setExames(d.exames)
      setLabId(prev => prev ?? d.laboratorios[0]?.id ?? null)
    } catch {
      setErro('Erro ao carregar o catálogo.')
    }
  }, [])

  useEffect(() => { carregar().finally(() => setLoading(false)) }, [carregar])

  function aviso(msg: string) { setSucesso(msg); setErro(''); setTimeout(() => setSucesso(''), 4000) }

  const lab = labs.find(l => l.id === labId) ?? null

  const doLab = useMemo(() => exames.filter(e => e.laboratorio_id === labId), [exames, labId])

  const categorias = useMemo(() => {
    const vistas: string[] = []
    for (const e of doLab) if (e.categoria && !vistas.includes(e.categoria)) vistas.push(e.categoria)
    return vistas
  }, [doLab])

  const visiveis = useMemo(() => {
    const termos = normalizar(busca.trim()).split(/\s+/).filter(Boolean)
    return doLab.filter(e => {
      if (!verInativos && !e.ativo) return false
      if (catFiltro && e.categoria !== catFiltro) return false
      if (termos.length) {
        const alvo = normalizar(`${e.codigo ?? ''} ${e.nome} ${e.categoria ?? ''}`)
        if (!termos.every(t => alvo.includes(t))) return false
      }
      return true
    })
  }, [doLab, busca, catFiltro, verInativos])

  const inativos = doLab.filter(e => !e.ativo).length

  async function salvarValor(exame: Exame, campo: CampoValor, valor: number | null): Promise<boolean> {
    if (campo === 'custo' && valor === null && !exame.sob_consulta) {
      setErro('Exame com preço precisa de custo. Para tirar o custo, marque como sob consulta (editar exame).')
      return false
    }
    const r = await patchJSON(`/api/labs/exames/${exame.id}`, { [campo]: valor })
    if (!r.ok) { setErro(r.erro ?? 'Erro ao salvar.'); return false }
    await carregar()
    aviso(valor === null && campo !== 'custo' ? 'Preço voltou a seguir a margem do lab.' : 'Valor salvo.')
    return true
  }

  async function alternarAtivo(exame: Exame) {
    const r = await patchJSON(`/api/labs/exames/${exame.id}`, { ativo: !exame.ativo })
    if (!r.ok) { setErro(r.erro ?? 'Erro ao salvar.'); return }
    setExames(prev => prev.map(e => (e.id === exame.id ? { ...e, ativo: !e.ativo } : e)))
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#19202d]">Labs Parceiros · Catálogo</h1>
            <p className="text-sm text-gray-400 mt-0.5">
              Custo de cada laboratório e preço de venda. O preço segue a margem do lab, a não ser que seja ajustado à mão.
            </p>
          </div>
          <nav className="flex flex-wrap gap-1.5">
            {LINKS.map(l => (
              <a key={l.href} href={l.href}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${l.href === '/admin/labs'
                  ? 'bg-[#19202d] text-white border-[#19202d]'
                  : 'border-gray-200 text-gray-500 bg-white hover:bg-gray-50'}`}>
                {l.rotulo}
              </a>
            ))}
          </nav>
        </div>

        {sucesso && <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">{sucesso}</p>}
        {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

        {loading ? (
          <p className="text-sm text-gray-400">Carregando catálogo...</p>
        ) : labs.length === 0 ? (
          <p className="text-sm text-gray-400">Nenhum laboratório cadastrado — rode a migration v58 e o seed do catálogo.</p>
        ) : (
          <>
            {/* Abas por laboratório */}
            <div className="flex flex-wrap gap-2 border-b border-gray-200">
              {labs.map(l => (
                <button key={l.id}
                  onClick={() => { setLabId(l.id); setCatFiltro(''); setBusca('') }}
                  className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 transition ${l.id === labId
                    ? 'border-[#8a6e36] text-[#19202d]'
                    : 'border-transparent text-gray-400 hover:text-gray-600'}`}>
                  {l.nome}
                  <span className="ml-1.5 text-[10px] text-gray-400">
                    {exames.filter(e => e.laboratorio_id === l.id && e.ativo).length}
                  </span>
                  {!l.ativo && <span className="ml-1.5 text-[9px] font-bold text-gray-400 uppercase">inativo</span>}
                </button>
              ))}
            </div>

            {lab && (
              <ConfigLab
                key={`${lab.id}-${versaoConfig}`}
                lab={lab}
                onSaved={msg => { aviso(msg); carregar().then(() => setVersaoConfig(v => v + 1)) }}
              />
            )}

            {/* Filtros */}
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text" value={busca} onChange={e => setBusca(e.target.value)}
                placeholder="Buscar exame..."
                className="flex-1 min-w-[200px] border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8a6e36]"
              />
              <select value={catFiltro} onChange={e => setCatFiltro(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8a6e36] max-w-xs">
                <option value="">Todas as categorias</option>
                {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              {inativos > 0 && (
                <label className="flex items-center gap-2 text-sm text-gray-500 select-none">
                  <input type="checkbox" checked={verInativos} onChange={e => setVerInativos(e.target.checked)} className="rounded border-gray-300" />
                  Mostrar inativos ({inativos})
                </label>
              )}
              <button onClick={() => setModal({ exame: null })} disabled={!lab}
                className="bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-4 py-2 rounded-lg text-sm transition disabled:opacity-40">
                + Novo exame
              </button>
            </div>

            <p className="text-xs text-gray-400 -mt-3">
              {visiveis.length} exame(s) · clique no custo ou no preço para ajustar ·
              <span className="text-[#8a6e36] font-semibold"> dourado</span> = ajustado à mão (↺ volta à margem)
            </p>

            {/* Tabela */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
              <table className="w-full text-sm min-w-[980px]">
                <thead>
                  <tr className="text-left text-[10px] font-bold text-gray-400 uppercase tracking-wide border-b border-gray-100">
                    <th className="px-4 py-3">Exame</th>
                    <th className="px-2 py-3">Categoria</th>
                    <th className="px-2 py-3">Tubo</th>
                    <th className="px-2 py-3">Prazo</th>
                    <th className="px-2 py-3 text-right">Custo</th>
                    <th className="px-2 py-3 text-right">Preço cliente</th>
                    <th className="px-2 py-3 text-right">Preço parceiro</th>
                    <th className="px-2 py-3 text-right">Lucro cli. / parc.</th>
                    <th className="px-4 py-3 text-center">Ativo</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map(e => (
                    <tr key={e.id} className={`border-b border-gray-50 hover:bg-gray-50/60 ${!e.ativo ? 'opacity-45' : ''}`}>
                      <td className="px-4 py-2 max-w-[360px]">
                        <button type="button" onClick={() => setModal({ exame: e })} title="Editar dados do exame"
                          className="text-left font-medium text-[#19202d] leading-tight hover:text-[#8a6e36]">
                          {e.nome}
                        </button>
                        {e.sob_consulta && (
                          <span className="ml-1.5 text-[9px] font-bold text-orange-600 bg-orange-50 rounded px-1 py-0.5 align-middle">SOB CONSULTA</span>
                        )}
                        {e.material && <div className="text-[11px] text-gray-400 leading-tight">Material: {e.material}</div>}
                      </td>
                      <td className="px-2 py-2 text-[11px] text-gray-500 max-w-[180px]">{e.categoria ?? '—'}</td>
                      <td className="px-2 py-2 min-w-[90px]">
                        {e.tubo_sugerido && e.tubo_sugerido.tubos.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
                            title={e.tubo_sugerido.origem === 'cadastro' ? 'Corrigido pela equipe' : e.tubo_sugerido.origem === 'nome' ? 'Sugerido pelo nome do exame' : 'Sugerido pela categoria — conferir'}>
                            {e.tubo_sugerido.tubos.map((tp, i, arr) => (
                              <span key={tp} className="inline-flex items-center gap-1 text-[10px] text-gray-600 whitespace-nowrap">
                                <span className="h-2 w-2 rounded-full" style={{ background: TUBOS[tp].cor }} />
                                {TUBOS[tp].curto}
                                {i === arr.length - 1 && e.tubo_sugerido!.origem === 'categoria' && <span className="text-[9px] font-bold text-amber-600">?</span>}
                                {i === arr.length - 1 && e.tubo_sugerido!.origem === 'cadastro' && <span className="text-[9px] font-bold text-green-600">✓</span>}
                              </span>
                            ))}
                          </div>
                        ) : <span className="text-[10px] text-amber-600">a definir</span>}
                      </td>
                      <td className="px-2 py-2 text-xs text-gray-500 whitespace-nowrap">
                        {e.prazo_dias_uteis !== null ? `${e.prazo_dias_uteis} d.u.` : '—'}
                      </td>
                      <td className="px-2 py-2 text-right"><CelulaValor exame={e} campo="custo" onSalvar={salvarValor} /></td>
                      <td className="px-2 py-2 text-right"><CelulaValor exame={e} campo="preco_cliente" onSalvar={salvarValor} /></td>
                      <td className="px-2 py-2 text-right"><CelulaValor exame={e} campo="preco_parceiro" onSalvar={salvarValor} /></td>
                      <td className="px-2 py-2 text-right text-xs whitespace-nowrap">
                        {e.sob_consulta ? <span className="text-gray-300">—</span> : (
                          <>
                            <span className={e.lucro_cliente !== null && e.lucro_cliente < 0 ? 'text-red-600 font-semibold' : 'text-green-700'}>
                              {brl(e.lucro_cliente)}
                            </span>
                            <span className="text-gray-300"> / </span>
                            <span className={e.lucro_parceiro !== null && e.lucro_parceiro < 0 ? 'text-red-600 font-semibold' : 'text-green-700'}>
                              {brl(e.lucro_parceiro)}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-2 text-center">
                        <input type="checkbox" checked={e.ativo} onChange={() => alternarAtivo(e)} className="rounded border-gray-300" />
                      </td>
                    </tr>
                  ))}
                  {visiveis.length === 0 && (
                    <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-gray-400">
                      {doLab.length === 0 ? 'Nenhum exame neste laboratório — rode o seed (supabase/seed_labs_v58.sql) ou crie um exame.' : 'Nenhum exame com esses filtros.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      {modal && lab && (
        <ExameModal
          lab={lab}
          exame={modal.exame}
          categorias={categorias}
          onClose={() => setModal(null)}
          onSaved={msg => { setModal(null); aviso(msg); carregar() }}
        />
      )}
    </div>
  )
}
