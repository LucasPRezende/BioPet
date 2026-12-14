'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { parseMoeda } from '@/lib/moeda'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface LabResumo {
  id:                       number
  nome:                     string
  ativo:                    boolean
  pagamento_modo:           'mensal' | 'por_pedido'
  pagamento_dia_vencimento: number | null
  pagamento_prazo_dias:     number
}

interface PedidoGrupo {
  id:         number
  enviado_em: string
  tutor_nome: string | null
  pet_nome:   string | null
  custo:      number
  qtd_exames: number
  exames:     { nome: string; custo: number }[]
}

interface ExameResumo { nome: string; qtd: number; custo_total: number }

interface Grupo {
  laboratorio_id:   number
  laboratorio_nome: string
  referencia:       string
  referencia_label: string
  vencimento:       string
  vencido:          boolean
  valor_previsto:   number
  qtd_exames:       number
  item_ids:         number[]
  pedidos:          PedidoGrupo[]
  exames:           ExameResumo[]
}

interface Pagamento {
  id:                  number
  laboratorio_id:      number
  laboratorio_nome:    string
  referencia_label:    string
  vencimento:          string | null
  valor_previsto:      number
  valor_pago:          number
  diferenca:           number
  pago_em:             string
  forma_pagamento:     string | null
  observacoes:         string | null
  qtd_exames:          number
  exames:              ExameResumo[]
  pedido_ids:          number[]
  registrado_por_nome: string | null
}

interface Totais {
  a_pagar: number
  vencido: number
  por_lab: { laboratorio_id: number; nome: string; a_pagar: number; vencido: number; grupos: number }[]
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtData(s: string) {
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

const FORMAS: { v: string; l: string }[] = [
  { v: 'pix',            l: 'Pix' },
  { v: 'transferencia',  l: 'Transferência' },
  { v: 'boleto',         l: 'Boleto' },
  { v: 'dinheiro',       l: 'Dinheiro' },
  { v: 'cartao_credito', l: 'Cartão de crédito' },
  { v: 'cartao_debito',  l: 'Cartão de débito' },
]
const rotuloForma = (v: string | null) => (v ? FORMAS.find(f => f.v === v)?.l ?? v : null)

const INPUT = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
const LABEL = 'block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1'

function regraLab(l: LabResumo) {
  if (l.pagamento_modo === 'por_pedido') {
    return l.pagamento_prazo_dias > 0
      ? `por pedido, ${l.pagamento_prazo_dias} dia${l.pagamento_prazo_dias > 1 ? 's' : ''} após o envio`
      : 'por pedido, à vista no envio'
  }
  return `mensal, vence dia ${l.pagamento_dia_vencimento ?? 10} do mês seguinte`
}

/** Exames feitos no lab, juntando os iguais (3× Hemograma). */
function ListaExames({ exames, compacta = false }: { exames: ExameResumo[]; compacta?: boolean }) {
  if (!exames || exames.length === 0) return null
  return (
    <div className={`border border-gray-100 rounded-lg divide-y divide-gray-50 ${compacta ? 'max-h-40' : 'max-h-56'} overflow-y-auto`}>
      {exames.map(e => (
        <div key={e.nome} className="flex items-center gap-2 px-3 py-1.5 text-xs">
          <span className="w-8 shrink-0 font-bold text-[#8a6e36] text-right">{e.qtd}×</span>
          <span className="flex-1 text-[#19202d]">{e.nome}</span>
          <span className="text-gray-500 whitespace-nowrap">{brl(e.custo_total)}</span>
        </div>
      ))}
    </div>
  )
}

function Diferenca({ valor }: { valor: number }) {
  if (Math.abs(valor) < 0.005) return <span className="text-gray-400">—</span>
  return (
    <span className={valor > 0 ? 'text-red-600 font-semibold' : 'text-green-600 font-semibold'}>
      {valor > 0 ? '+' : '−'} {brl(Math.abs(valor))}
    </span>
  )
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

// ── Modal: registrar pagamento ────────────────────────────────────────────────

function PagarModal({ grupo, onClose, onSaved }: { grupo: Grupo; onClose: () => void; onSaved: () => void }) {
  const [valor,  setValor]  = useState(grupo.valor_previsto.toFixed(2).replace('.', ','))
  const [data,   setData]   = useState(hojeISO())
  const [forma,  setForma]  = useState('pix')
  const [obs,    setObs]    = useState('')
  const [saving, setSaving] = useState(false)
  const [erro,   setErro]   = useState('')

  const v       = parseMoeda(valor)
  const valido  = Number.isFinite(v) && v >= 0
  const dif     = valido ? Math.round((v - grupo.valor_previsto) * 100) / 100 : 0

  async function salvar() {
    if (!valido) { setErro('Informe o valor pago.'); return }
    setSaving(true); setErro('')
    const res = await fetch('/api/labs/pagamentos-lab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        laboratorio_id:  grupo.laboratorio_id,
        item_ids:        grupo.item_ids,
        valor_pago:      v,
        pago_em:         data,
        forma_pagamento: forma,
        observacoes:     obs,
      }),
    })
    const j = await res.json().catch(() => ({}))
    setSaving(false)
    if (res.ok) { onSaved(); return }
    setErro(j.error ?? 'Erro ao registrar pagamento.')
  }

  return (
    <Modal titulo={`Pagar ${grupo.laboratorio_nome} — ${grupo.referencia_label}`} onClose={onClose}>
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-gray-50 rounded-lg py-2"><p className={LABEL}>Previsto</p><p className="text-sm font-bold">{brl(grupo.valor_previsto)}</p></div>
          <div className="bg-gray-50 rounded-lg py-2"><p className={LABEL}>Exames</p><p className="text-sm font-bold">{grupo.qtd_exames}</p></div>
          <div className="bg-gray-50 rounded-lg py-2">
            <p className={LABEL}>Vencimento</p>
            <p className={`text-sm font-bold ${grupo.vencido ? 'text-red-600' : ''}`}>{fmtData(grupo.vencimento)}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Valor pago (R$) *</label>
            <input inputMode="decimal" autoFocus value={valor} onChange={e => setValor(e.target.value)}
              placeholder="0,00" className={INPUT + ' text-right font-semibold'} />
          </div>
          <div>
            <label className={LABEL}>Data do pagamento</label>
            <input type="date" max={hojeISO()} value={data} onChange={e => setData(e.target.value)} className={INPUT} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Forma</label>
            <select value={forma} onChange={e => setForma(e.target.value)} className={INPUT}>
              {FORMAS.map(f => <option key={f.v} value={f.v}>{f.l}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL}>Observação</label>
            <input value={obs} onChange={e => setObs(e.target.value)} maxLength={500} className={INPUT} placeholder="Ex.: NF 1234" />
          </div>
        </div>

        {valido && (
          <div className={`rounded-lg px-4 py-3 text-sm ${Math.abs(dif) < 0.005 ? 'bg-gray-50 text-gray-500' : 'bg-amber-50 border border-amber-200 text-amber-800'}`}>
            {Math.abs(dif) < 0.005
              ? 'Valor igual ao previsto no sistema.'
              : <>Diferença para o previsto: <strong>{dif > 0 ? '+' : '−'} {brl(Math.abs(dif))}</strong>{' '}
                  ({dif > 0 ? 'o lab cobrou mais' : 'o lab cobrou menos'}). Vale anotar o motivo na observação.</>}
          </div>
        )}

        <div>
          <p className={LABEL}>Exames feitos no {grupo.laboratorio_nome}</p>
          <ListaExames exames={grupo.exames} />
        </div>

        <details className="text-xs text-gray-500">
          <summary className="cursor-pointer font-semibold text-[#8a6e36]">Por pedido ({grupo.pedidos.length})</summary>
          <div className="mt-2 max-h-56 overflow-y-auto divide-y divide-gray-50 border border-gray-100 rounded-lg">
            {grupo.pedidos.map(p => (
              <div key={p.id} className="px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <Link href={`/admin/labs/pedidos/${p.id}`} className="font-semibold text-[#8a6e36] hover:underline w-14">#{p.id}</Link>
                  <span className="flex-1 truncate">{[p.pet_nome, p.tutor_nome].filter(Boolean).join(' · ') || '—'}</span>
                  <span className="text-gray-400">{fmtData(p.enviado_em.slice(0, 10))}</span>
                  <span className="w-20 text-right">{brl(p.custo)}</span>
                </div>
                <p className="text-[11px] text-gray-400 pl-16">{(p.exames ?? []).map(e => e.nome).join(' · ')}</p>
              </div>
            ))}
          </div>
        </details>

        {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</p>}

        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-500 py-2.5 rounded-lg text-sm hover:bg-gray-50 transition">Cancelar</button>
          <button onClick={salvar} disabled={saving || !valido}
            className="flex-1 bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
            {saving ? 'Registrando...' : 'Registrar pagamento'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ── Modal: desfazer ───────────────────────────────────────────────────────────

function DesfazerModal({ pag, onClose, onDone }: { pag: Pagamento; onClose: () => void; onDone: () => void }) {
  const [saving, setSaving] = useState(false)
  const [erro,   setErro]   = useState('')

  async function desfazer() {
    setSaving(true); setErro('')
    const res = await fetch(`/api/labs/pagamentos-lab/${pag.id}`, { method: 'DELETE' })
    const j = await res.json().catch(() => ({}))
    setSaving(false)
    if (res.ok) onDone()
    else setErro(j.error ?? 'Erro ao desfazer.')
  }

  return (
    <Modal titulo="Desfazer pagamento" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">
          Desfazer o pagamento de <strong>{brl(pag.valor_pago)}</strong> à <strong>{pag.laboratorio_nome}</strong>{' '}
          ({pag.referencia_label}), registrado em {fmtData(pag.pago_em)}?
        </p>
        <p className="text-xs text-gray-500">
          Os {pag.qtd_exames} exame{pag.qtd_exames === 1 ? '' : 's'} volta{pag.qtd_exames === 1 ? '' : 'm'} para o “a pagar” e o registro é apagado.
          Use só para corrigir um lançamento feito por engano.
        </p>
        {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</p>}
        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-500 py-2.5 rounded-lg text-sm hover:bg-gray-50 transition">Cancelar</button>
          <button onClick={desfazer} disabled={saving}
            className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
            {saving ? 'Desfazendo...' : 'Desfazer'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function PagarLabsPage() {
  const [labs,       setLabs]       = useState<LabResumo[]>([])
  const [grupos,     setGrupos]     = useState<Grupo[]>([])
  const [pagamentos, setPagamentos] = useState<Pagamento[]>([])
  const [totais,     setTotais]     = useState<Totais | null>(null)
  const [loading,    setLoading]    = useState(true)
  const [erro,       setErro]       = useState('')
  const [sucesso,    setSucesso]    = useState('')
  const [filtroLab,  setFiltroLab]  = useState('')
  const [pagar,      setPagar]      = useState<Grupo | null>(null)
  const [desfazer,   setDesfazer]   = useState<Pagamento | null>(null)

  const carregar = useCallback(async () => {
    const res = await fetch('/api/labs/pagamentos-lab')
    const j = await res.json().catch(() => ({}))
    if (res.ok) {
      setLabs(j.laboratorios ?? []); setGrupos(j.a_pagar ?? []); setPagamentos(j.pagamentos ?? [])
      setTotais(j.totais ?? null); setErro('')
    } else {
      setErro(j.error ?? `Erro ${res.status} ao carregar.`)
    }
    setLoading(false)
  }, [])

  useEffect(() => { carregar() }, [carregar])

  function aviso(msg: string) { setSucesso(msg); setTimeout(() => setSucesso(''), 4000) }

  const gruposPorLab = useMemo(() => {
    const m = new Map<number, Grupo[]>()
    for (const g of grupos) m.set(g.laboratorio_id, [...(m.get(g.laboratorio_id) ?? []), g])
    return m
  }, [grupos])

  const labsComGrupos = labs.filter(l => gruposPorLab.has(l.id))
  const historico = filtroLab ? pagamentos.filter(p => String(p.laboratorio_id) === filtroLab) : pagamentos

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-bold text-[#19202d]">Pagar laboratórios</h1>
          <p className="text-sm text-gray-400 mt-0.5">
            O que a BioPet deve aos labs parceiros pelos exames já enviados. O valor previsto é o custo do sistema; registre o que foi pago de fato (a fatura do lab manda).
          </p>
        </div>

        {/* Regras de cada lab */}
        {labs.length > 0 && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Como cada lab é pago</p>
            <ul className="text-sm text-gray-600 space-y-1">
              {labs.map(l => (
                <li key={l.id}>
                  <strong className="text-[#19202d]">{l.nome}</strong>: {regraLab(l)}
                  {!l.ativo && <span className="text-gray-400"> (inativo)</span>}
                </li>
              ))}
            </ul>
            <Link href="/admin/labs" className="inline-block mt-2 text-xs text-[#8a6e36] font-semibold hover:underline">
              Alterar a regra de pagamento dos labs →
            </Link>
          </div>
        )}

        {sucesso && <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">{sucesso}</p>}
        {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

        {/* Resumo */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">A pagar</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#19202d]">{loading || !totais ? '—' : brl(totais.a_pagar)}</p>
            {totais && totais.por_lab.length > 0 && (
              <p className="text-xs text-gray-400 mt-1">{totais.por_lab.map(l => `${l.nome} ${brl(l.a_pagar)}`).join(' · ')}</p>
            )}
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">Vencido</p>
            <p className={`text-2xl sm:text-3xl font-bold ${totais && totais.vencido > 0 ? 'text-red-600' : 'text-gray-400'}`}>
              {loading || !totais ? '—' : brl(totais.vencido)}
            </p>
          </div>
        </div>

        {/* A pagar por lab */}
        {loading ? (
          <p className="text-center py-12 text-gray-400 text-sm">Carregando...</p>
        ) : labsComGrupos.length === 0 ? (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-center py-6 text-gray-400 text-sm">Nada a pagar aos laboratórios.</p>
          </div>
        ) : labsComGrupos.map(l => {
          const gs = gruposPorLab.get(l.id) ?? []
          const tot = totais?.por_lab.find(t => t.laboratorio_id === l.id)
          return (
            <div key={l.id} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-sm font-bold text-[#19202d]">{l.nome}</h2>
                  <p className="text-xs text-gray-400">{regraLab(l)}</p>
                </div>
                {tot && (
                  <p className="text-sm">
                    <span className="font-bold text-[#19202d]">{brl(tot.a_pagar)}</span>
                    {tot.vencido > 0 && <span className="text-red-600 text-xs font-semibold ml-2">{brl(tot.vencido)} vencido</span>}
                  </p>
                )}
              </div>
              <div className="divide-y divide-gray-50">
                {gs.map(g => (
                  <div key={g.referencia} className="px-5 py-3">
                  <div className="flex items-center gap-3 text-sm flex-wrap">
                    <div className="flex-1 min-w-[10rem]">
                      <p className="font-semibold text-[#19202d]">{g.referencia_label}</p>
                      <p className="text-xs text-gray-400">
                        {g.qtd_exames} exame{g.qtd_exames === 1 ? '' : 's'} · {g.pedidos.length} pedido{g.pedidos.length === 1 ? '' : 's'}
                        {g.pedidos.length === 1 && g.pedidos[0].pet_nome && ` · ${g.pedidos[0].pet_nome}`}
                      </p>
                    </div>
                    <div className="w-32">
                      <p className={LABEL}>Vencimento</p>
                      <p className={g.vencido ? 'text-red-600 font-semibold' : 'text-gray-600'}>
                        {fmtData(g.vencimento)}{g.vencido && <span className="text-[10px] uppercase ml-1">vencido</span>}
                      </p>
                    </div>
                    <div className="w-28 text-right">
                      <p className={LABEL}>Previsto</p>
                      <p className="font-bold text-[#19202d]">{brl(g.valor_previsto)}</p>
                    </div>
                    <button onClick={() => setPagar(g)}
                      className="text-xs bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-3 py-2 rounded-lg transition">
                      Registrar pagamento
                    </button>
                  </div>
                  <div className="mt-2">
                    <ListaExames exames={g.exames} compacta />
                    <details className="text-xs text-gray-500 mt-1.5">
                      <summary className="cursor-pointer font-semibold text-[#8a6e36]">Ver por pedido ({g.pedidos.length})</summary>
                      <div className="mt-1.5 space-y-1">
                        {g.pedidos.map(p => (
                          <p key={p.id}>
                            <Link href={`/admin/labs/pedidos/${p.id}`} className="font-semibold text-[#8a6e36] hover:underline">#{p.id}</Link>
                            {' '}{[p.pet_nome, p.tutor_nome].filter(Boolean).join(' · ') || '—'}:{' '}
                            <span className="text-gray-600">{(p.exames ?? []).map(e => e.nome).join(' · ')}</span>
                          </p>
                        ))}
                      </div>
                    </details>
                  </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}

        {/* Histórico */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-sm font-bold text-[#19202d]">Histórico de pagamentos</h2>
            <select value={filtroLab} onChange={e => setFiltroLab(e.target.value)} className="border border-gray-200 rounded-lg px-3 py-1.5 text-xs">
              <option value="">Todos os labs</option>
              {labs.map(l => <option key={l.id} value={String(l.id)}>{l.nome}</option>)}
            </select>
          </div>
          {historico.length === 0 ? (
            <p className="text-center py-10 text-gray-400 text-sm">Nenhum pagamento registrado.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 bg-gray-50">
                    <th className="text-left px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Pago em</th>
                    <th className="text-left px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Lab / referência</th>
                    <th className="text-right px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Previsto</th>
                    <th className="text-right px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Pago</th>
                    <th className="text-right px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Diferença</th>
                    <th className="text-left px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide">Detalhes</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {historico.map(h => (
                    <tr key={h.id}>
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{fmtData(h.pago_em)}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#19202d]">{h.laboratorio_nome}</p>
                        <p className="text-xs text-gray-400">{h.referencia_label} · {h.qtd_exames} exame{h.qtd_exames === 1 ? '' : 's'}</p>
                        {h.exames && h.exames.length > 0 && (
                          <details className="text-xs mt-1">
                            <summary className="cursor-pointer text-[#8a6e36] font-semibold">Ver exames</summary>
                            <div className="mt-1 min-w-[18rem]"><ListaExames exames={h.exames} compacta /></div>
                          </details>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-gray-500 whitespace-nowrap">{brl(h.valor_previsto)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-green-600 whitespace-nowrap">{brl(h.valor_pago)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap"><Diferenca valor={h.diferenca} /></td>
                      <td className="px-4 py-3 text-xs text-gray-500">
                        {[rotuloForma(h.forma_pagamento), h.observacoes].filter(Boolean).join(' — ')}
                        {h.registrado_por_nome && <span className="text-gray-300"> · por {h.registrado_por_nome}</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button onClick={() => setDesfazer(h)} className="text-xs text-red-500 hover:text-red-700 font-semibold">Desfazer</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {pagar && (
        <PagarModal grupo={pagar} onClose={() => setPagar(null)}
          onSaved={() => { setPagar(null); aviso('Pagamento registrado.'); carregar() }} />
      )}
      {desfazer && (
        <DesfazerModal pag={desfazer} onClose={() => setDesfazer(null)}
          onDone={() => { setDesfazer(null); aviso('Pagamento desfeito: os exames voltaram para o a pagar.'); carregar() }} />
      )}
    </div>
  )
}
