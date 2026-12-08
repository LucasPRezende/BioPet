'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface PedidoLinha {
  id:               number
  criado_em:        string
  origem:           'admin' | 'clinica' | 'vet'
  forma_cobranca:   'na_hora' | 'fatura'
  status:           string
  status_pagamento: string
  valor_total:      number
  custo_total:      number
  lucro:            number
  qtd_itens:        number
  labs:             { id: number; nome: string }[]
  fatura_id:        number | null
  tutores:          { nome: string | null; telefone: string | null } | null
  pets:             { nome: string | null } | null
  clinicas:         { nome: string | null } | null
  veterinarios:     { nome: string | null } | null
}

interface Resumo {
  pedidos:    number
  receita:    number
  custo:      number
  lucro:      number
  margem_pct: number | null
  recebido:   number
  a_receber:  number
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtData(iso: string) {
  return new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

const STATUS_LABEL: Record<string, string> = {
  confirmado: 'Confirmado', coleta_agendada: 'Coleta agendada', coletado: 'Coletado',
  enviado: 'Enviado ao lab', concluido: 'Concluído', cancelado: 'Cancelado',
}
const STATUS_COR: Record<string, string> = {
  confirmado: 'bg-blue-50 text-blue-700', coleta_agendada: 'bg-amber-50 text-amber-700',
  coletado: 'bg-purple-50 text-purple-700', enviado: 'bg-indigo-50 text-indigo-700',
  concluido: 'bg-green-50 text-green-700', cancelado: 'bg-red-50 text-red-600',
}
const PAG_LABEL: Record<string, string> = { pendente: 'Pendente', faturado: 'Faturado', pago: 'Pago' }
const PAG_COR: Record<string, string> = {
  pendente: 'bg-amber-50 text-amber-700', faturado: 'bg-blue-50 text-blue-700', pago: 'bg-green-50 text-green-700',
}

function origemTexto(p: PedidoLinha) {
  if (p.origem === 'clinica') return `Clínica ${p.clinicas?.nome ?? ''}`.trim()
  if (p.origem === 'vet') return `Vet ${p.veterinarios?.nome ?? ''}`.trim()
  return 'Tutor'
}

const SELECT = 'border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
const TH = 'px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide'

// ── Página ────────────────────────────────────────────────────────────────────

export default function PedidosLabPage() {
  const [pedidos, setPedidos] = useState<PedidoLinha[]>([])
  const [resumo,  setResumo]  = useState<Resumo | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro,    setErro]    = useState('')

  const [status,    setStatus]    = useState('')
  const [statusPag, setStatusPag] = useState('')
  const [de,        setDe]        = useState('')
  const [ate,       setAte]       = useState('')
  const [busca,     setBusca]     = useState('')
  const [labId,     setLabId]     = useState('')
  const [labsOpcoes, setLabsOpcoes] = useState<{ id: number; nome: string }[]>([])
  const [buscaDebounced, setBuscaDebounced] = useState('')

  useEffect(() => {
    fetch('/api/labs/laboratorios').then(r => r.json()).then(d => {
      const lista = (d.laboratorios ?? d ?? []) as { id: number; nome: string; ativo?: boolean }[]
      if (Array.isArray(lista)) setLabsOpcoes(lista.filter(l => l.ativo !== false).map(l => ({ id: l.id, nome: l.nome })))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setBuscaDebounced(busca.trim()), 300)
    return () => clearTimeout(t)
  }, [busca])

  const carregar = useCallback(async () => {
    setLoading(true); setErro('')
    const qs = new URLSearchParams()
    if (status) qs.set('status', status)
    if (statusPag) qs.set('status_pagamento', statusPag)
    if (de) qs.set('de', de)
    if (ate) qs.set('ate', ate)
    if (buscaDebounced) qs.set('q', buscaDebounced)
    if (labId) qs.set('laboratorio_id', labId)
    try {
      const res = await fetch(`/api/labs/pedidos?${qs.toString()}`)
      const d = await res.json()
      if (!res.ok) { setErro(d.error ?? 'Erro ao carregar pedidos.'); setPedidos([]); setResumo(null) }
      else { setPedidos(d.pedidos ?? []); setResumo(d.resumo ?? null) }
    } catch {
      setErro('Erro ao carregar pedidos.')
    } finally {
      setLoading(false)
    }
  }, [status, statusPag, de, ate, buscaDebounced, labId])

  useEffect(() => { carregar() }, [carregar])

  const temFiltro = !!(status || statusPag || de || ate || busca || labId)

  return (
    <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#19202d]">Pedidos — Labs Parceiros</h1>
          <p className="text-sm text-gray-400">Exames encaminhados ao Labocani e ao Hormonalle</p>
        </div>
        <Link href="/admin/labs/pedidos/novo"
          className="bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-5 py-2.5 rounded-lg text-sm transition">
          + Novo pedido
        </Link>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
        <div className="flex flex-wrap gap-2 items-end">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Status</p>
            <select value={status} onChange={e => setStatus(e.target.value)} className={SELECT}>
              <option value="">Todos</option>
              {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Laboratório</p>
            <select value={labId} onChange={e => setLabId(e.target.value)} className={SELECT}>
              <option value="">Todos</option>
              {labsOpcoes.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Pagamento</p>
            <select value={statusPag} onChange={e => setStatusPag(e.target.value)} className={SELECT}>
              <option value="">Todos</option>
              {Object.entries(PAG_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">De</p>
            <input type="date" value={de} onChange={e => setDe(e.target.value)} className={SELECT} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Até</p>
            <input type="date" value={ate} onChange={e => setAte(e.target.value)} className={SELECT} />
          </div>
          <div className="flex-1 min-w-[200px]">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Busca</p>
            <input type="text" value={busca} onChange={e => setBusca(e.target.value)}
              placeholder="Nome do responsável ou do pet..." className={`${SELECT} w-full`} />
          </div>
          {temFiltro && (
            <button type="button"
              onClick={() => { setStatus(''); setStatusPag(''); setDe(''); setAte(''); setBusca(''); setLabId('') }}
              className="text-xs text-gray-400 hover:text-[#19202d] px-2 py-2">
              Limpar filtros
            </button>
          )}
        </div>
      </div>

      {/* Totais do filtro */}
      {resumo && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'Valor cobrado', valor: brl(resumo.receita), sub: `${resumo.pedidos} pedido(s), sem cancelados` },
            { label: 'Custo dos labs', valor: brl(resumo.custo), sub: '' },
            { label: 'Lucro', valor: brl(resumo.lucro), sub: resumo.margem_pct !== null ? `margem ${resumo.margem_pct.toLocaleString('pt-BR')}%` : '' },
            { label: 'A receber', valor: brl(resumo.a_receber), sub: `recebido ${brl(resumo.recebido)}` },
          ].map(c => (
            <div key={c.label} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">{c.label}</p>
              <p className={`text-lg font-bold mt-1 ${c.label === 'Lucro' ? 'text-[#8a6e36]' : 'text-[#19202d]'}`}>{c.valor}</p>
              {c.sub && <p className="text-[11px] text-gray-400 mt-0.5">{c.sub}</p>}
            </div>
          ))}
        </div>
      )}

      {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</p>}

      {/* Lista */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {loading ? (
          <p className="text-sm text-gray-400 text-center py-10">Carregando...</p>
        ) : pedidos.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-10">Nenhum pedido encontrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className={`${TH} text-left`}>#</th>
                  <th className={`${TH} text-left`}>Data</th>
                  <th className={`${TH} text-left`}>Responsável / Pet</th>
                  <th className={`${TH} text-left`}>Vai para</th>
                  <th className={`${TH} text-left`}>Origem</th>
                  <th className={`${TH} text-center`}>Exames</th>
                  <th className={`${TH} text-right`}>Valor</th>
                  <th className={`${TH} text-right`}>Custo</th>
                  <th className={`${TH} text-right`}>Lucro</th>
                  <th className={`${TH} text-left`}>Status</th>
                  <th className={`${TH} text-left`}>Pagamento</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {pedidos.map(p => {
                  const cancelado = p.status === 'cancelado'
                  return (
                    <tr key={p.id} className={`hover:bg-gray-50 transition ${cancelado ? 'opacity-60' : ''}`}>
                      <td className="px-4 py-3">
                        <Link href={`/admin/labs/pedidos/${p.id}`} className="font-semibold text-[#8a6e36] hover:underline">
                          #{p.id}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{fmtData(p.criado_em)}</td>
                      <td className="px-4 py-3">
                        <Link href={`/admin/labs/pedidos/${p.id}`} className="block">
                          <p className="font-medium text-[#19202d]">{p.tutores?.nome ?? '—'}</p>
                          <p className="text-[11px] text-gray-400">{p.pets?.nome ?? '—'}</p>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(p.labs ?? []).map(l => (
                            <span key={l.id} className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-[#8a6e36]/10 text-[#8a6e36] whitespace-nowrap">
                              {l.nome}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-600">{origemTexto(p)}</td>
                      <td className="px-4 py-3 text-center text-gray-600">{p.qtd_itens}</td>
                      <td className="px-4 py-3 text-right font-medium text-[#19202d] whitespace-nowrap">{brl(p.valor_total)}</td>
                      <td className="px-4 py-3 text-right text-gray-500 whitespace-nowrap">{brl(p.custo_total)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-[#8a6e36] whitespace-nowrap">{brl(p.lucro)}</td>
                      <td className="px-4 py-3">
                        <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full whitespace-nowrap ${STATUS_COR[p.status] ?? 'bg-gray-100 text-gray-500'}`}>
                          {STATUS_LABEL[p.status] ?? p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full whitespace-nowrap ${PAG_COR[p.status_pagamento] ?? 'bg-gray-100 text-gray-500'}`}>
                          {PAG_LABEL[p.status_pagamento] ?? p.status_pagamento}
                        </span>
                        <p className="text-[10px] text-gray-400 mt-1">{p.forma_cobranca === 'fatura' ? 'fatura' : 'na hora'}</p>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  )
}
