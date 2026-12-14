'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface GrupoAFaturar {
  clinica_id:          number | null
  vet_id:              number | null
  tipo_pagador:        'clinica' | 'vet'
  pagador_nome:        string
  valor_total:         number
  qtd_pedidos:         number
  pedido_ids:          number[]
  pedidos:             { id: number; valor_total: number; criado_em: string | null }[]
  lab_dia_vencimento:  number | null
  vencimento_sugerido: string
}

interface Fatura {
  id:           number
  clinica_id:   number | null
  vet_id:       number | null
  tipo_pagador: 'clinica' | 'vet'
  pagador_nome: string
  vencimento:   string
  valor_total:  number
  status:       'aberta' | 'paga' | 'cancelada'
  qtd_pedidos:  number
  vencida:      boolean
  pago_em:      string | null
  criado_em:    string
}

interface Resumo {
  total_aberto:  number
  qtd_aberto:    number
  total_vencido: number
  qtd_vencido:   number
}

interface ClinicaPag {
  id: number; nome: string; ativo: boolean
  lab_cobranca: 'na_hora' | 'fatura'; lab_dia_vencimento: number | null
}
interface VetPag {
  id: number; nome: string; clinica_id: number | null
  lab_cobranca: 'na_hora' | 'fatura'; lab_dia_vencimento: number | null
}

type Filtro = '' | 'aberta' | 'vencida' | 'paga' | 'cancelada'

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtData(s: string | null | undefined) {
  if (!s) return '—'
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

const numFatura = (id: number) => String(id).padStart(5, '0')

const INPUT = 'border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
const CARD  = 'bg-white rounded-2xl shadow-sm border border-gray-100 p-5'
const TH    = 'text-left text-[10px] font-bold text-gray-400 uppercase tracking-wide py-2 px-2'

function StatusTag({ f }: { f: Fatura }) {
  if (f.status === 'aberta' && f.vencida) return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-600">Vencida</span>
  if (f.status === 'aberta')    return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Aberta</span>
  if (f.status === 'paga')      return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-green-50 text-green-700">Paga</span>
  return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">Cancelada</span>
}

// ── Linha "a faturar" ─────────────────────────────────────────────────────────

function LinhaAFaturar({ g, hoje, onGerada, onErro }: {
  g: GrupoAFaturar; hoje: string
  onGerada: (id: number, nome: string) => void
  onErro: (msg: string) => void
}) {
  const [venc, setVenc]       = useState(g.vencimento_sugerido)
  const [salvando, setSalv]   = useState(false)
  const [aberto, setAberto]   = useState(false)

  async function gerar() {
    if (!venc) { onErro('Informe o vencimento.'); return }
    setSalv(true)
    const res = await fetch('/api/labs/faturas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(g.clinica_id !== null ? { clinica_id: g.clinica_id } : { vet_id: g.vet_id }),
        vencimento: venc,
        pedido_ids: g.pedido_ids,
      }),
    })
    const j = await res.json().catch(() => ({}))
    setSalv(false)
    if (!res.ok) { onErro(j.error ?? 'Erro ao gerar a fatura.'); return }
    onGerada(j.fatura.id, g.pagador_nome)
  }

  return (
    <>
      <tr className="border-t border-gray-100">
        <td className="py-3 px-2">
          <p className="text-sm font-semibold text-[#19202d]">{g.pagador_nome}</p>
          <p className="text-[11px] text-gray-400">
            {g.tipo_pagador === 'clinica' ? 'Clínica' : 'Veterinário(a)'}
            {g.lab_dia_vencimento ? ` · vence dia ${g.lab_dia_vencimento}` : ' · sem dia fixo (7 dias)'}
          </p>
        </td>
        <td className="py-3 px-2 text-sm">
          <button onClick={() => setAberto(a => !a)} className="text-[#8a6e36] hover:underline">
            {g.qtd_pedidos} pedido{g.qtd_pedidos > 1 ? 's' : ''}
          </button>
        </td>
        <td className="py-3 px-2 text-sm font-bold text-[#19202d] text-right whitespace-nowrap">{brl(g.valor_total)}</td>
        <td className="py-3 px-2">
          <input type="date" min={hoje} value={venc} onChange={e => setVenc(e.target.value)} className={INPUT + ' py-1.5'} />
        </td>
        <td className="py-3 px-2 text-right">
          <button onClick={gerar} disabled={salvando}
            className="bg-[#19202d] text-white text-xs font-semibold px-3 py-2 rounded-lg hover:bg-[#2a3345] disabled:opacity-50 whitespace-nowrap">
            {salvando ? 'Gerando...' : 'Gerar fatura'}
          </button>
        </td>
      </tr>
      {aberto && (
        <tr>
          <td colSpan={5} className="px-2 pb-3">
            <div className="bg-gray-50 rounded-lg px-3 py-2 text-xs text-gray-600 space-y-0.5">
              {g.pedidos.map(p => (
                <div key={p.id} className="flex justify-between">
                  <span>Pedido #{p.id} · {fmtData(p.criado_em)}</span>
                  <span className="font-semibold">{brl(p.valor_total)}</span>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

// ── Linha de configuração (como o parceiro paga) ─────────────────────────────

function LinhaConfig({ tipo, id, nome, detalhe, cobranca, dia, onSalvo, onErro }: {
  tipo: 'clinica' | 'vet'; id: number; nome: string; detalhe?: string
  cobranca: 'na_hora' | 'fatura'; dia: number | null
  onSalvo: (msg: string) => void; onErro: (msg: string) => void
}) {
  const [cob, setCob]       = useState(cobranca)
  const [d, setD]           = useState(dia ? String(dia) : '')
  const [salvando, setSalv] = useState(false)
  const [orig, setOrig]     = useState({ cob: cobranca, d: dia ? String(dia) : '' })
  const sujo = cob !== orig.cob || d !== orig.d

  async function salvar() {
    const diaNum = d === '' ? null : Number(d)
    if (diaNum !== null && (!Number.isInteger(diaNum) || diaNum < 1 || diaNum > 28)) {
      onErro('Dia de vencimento deve ser de 1 a 28.'); return
    }
    setSalv(true)
    const res = await fetch('/api/labs/pagadores', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo, id, lab_cobranca: cob, lab_dia_vencimento: diaNum }),
    })
    const j = await res.json().catch(() => ({}))
    setSalv(false)
    if (!res.ok) { onErro(j.error ?? 'Erro ao salvar.'); return }
    setOrig({ cob, d })
    onSalvo(`${nome}: ${cob === 'fatura' ? 'fatura' : 'paga na hora'} (vale para os próximos pedidos).`)
  }

  return (
    <tr className="border-t border-gray-100">
      <td className="py-2 px-2">
        <p className="text-sm text-[#19202d]">{nome}</p>
        {detalhe && <p className="text-[11px] text-gray-400">{detalhe}</p>}
      </td>
      <td className="py-2 px-2">
        <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-xs">
          {(['na_hora', 'fatura'] as const).map(op => (
            <button key={op} onClick={() => setCob(op)}
              className={`px-3 py-1.5 font-semibold ${cob === op ? 'bg-[#19202d] text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
              {op === 'na_hora' ? 'Na hora' : 'Fatura'}
            </button>
          ))}
        </div>
      </td>
      <td className="py-2 px-2">
        <input type="number" min={1} max={28} value={d} onChange={e => setD(e.target.value)}
          disabled={cob !== 'fatura'} placeholder={cob === 'fatura' ? '—' : ''}
          className={INPUT + ' py-1.5 w-20 disabled:bg-gray-50 disabled:text-gray-300'} />
      </td>
      <td className="py-2 px-2 text-right">
        <button onClick={salvar} disabled={!sujo || salvando}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#19202d] text-[#19202d] hover:bg-[#19202d] hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[#19202d]">
          {salvando ? 'Salvando...' : 'Salvar'}
        </button>
      </td>
    </tr>
  )
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function FaturasLabsPage() {
  const [hoje, setHoje]             = useState('')
  const [aFaturar, setAFaturar]     = useState<GrupoAFaturar[]>([])
  const [faturas, setFaturas]       = useState<Fatura[]>([])
  const [resumo, setResumo]         = useState<Resumo | null>(null)
  const [filtro, setFiltro]         = useState<Filtro>('aberta')
  const [loading, setLoading]       = useState(true)
  const [erro, setErro]             = useState('')
  const [sucesso, setSucesso]       = useState<{ msg: string; faturaId?: number } | null>(null)

  const [clinicas, setClinicas]     = useState<ClinicaPag[]>([])
  const [vets, setVets]             = useState<VetPag[]>([])
  const [busca, setBusca]           = useState('')
  const [soFatura, setSoFatura]     = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    const res = await fetch(`/api/labs/faturas${filtro ? `?status=${filtro}` : ''}`)
    const j = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok) { setErro(j.error ?? 'Erro ao carregar.'); return }
    setHoje(j.hoje)
    setAFaturar(j.a_faturar ?? [])
    setFaturas(j.faturas ?? [])
    setResumo(j.resumo ?? null)
  }, [filtro])

  const carregarPagadores = useCallback(async () => {
    const res = await fetch('/api/labs/pagadores')
    const j = await res.json().catch(() => ({}))
    if (!res.ok) { setErro(j.error ?? 'Erro ao carregar parceiros.'); return }
    setClinicas(j.clinicas ?? [])
    setVets(j.vets ?? [])
  }, [])

  useEffect(() => { carregar() }, [carregar])
  useEffect(() => { carregarPagadores() }, [carregarPagadores])

  const nomeClinica = useMemo(() => new Map(clinicas.map(c => [c.id, c.nome])), [clinicas])

  const termo = busca.trim().toLowerCase()
  const clinicasFiltradas = clinicas.filter(c =>
    (!termo || c.nome.toLowerCase().includes(termo)) && (!soFatura || c.lab_cobranca === 'fatura'))
  const vetsFiltrados = vets.filter(v =>
    (!termo || v.nome.toLowerCase().includes(termo)) && (!soFatura || v.lab_cobranca === 'fatura'))

  const totalAFaturar = aFaturar.reduce((s, g) => s + g.valor_total, 0)

  const FILTROS: { v: Filtro; label: string }[] = [
    { v: 'aberta', label: 'Abertas' }, { v: 'vencida', label: 'Vencidas' },
    { v: 'paga', label: 'Pagas' }, { v: 'cancelada', label: 'Canceladas' }, { v: '', label: 'Todas' },
  ]

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-bold text-[#19202d]">Faturas de Labs Parceiros</h1>
          <p className="text-sm text-gray-400 mt-0.5">
            Cobrança de clínicas e veterinários parceiros que pagam por fatura (Labocani e Hormonalle). Tutor sempre paga na hora.
          </p>
        </div>

        {sucesso && (
          <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
            <span>{sucesso.msg}</span>
            {sucesso.faturaId && (
              <Link href={`/admin/labs/faturas/${sucesso.faturaId}`} className="font-semibold underline whitespace-nowrap">
                Abrir fatura nº {numFatura(sucesso.faturaId)}
              </Link>
            )}
          </p>
        )}
        {erro && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex justify-between gap-3">
            <span>{erro}</span>
            <button onClick={() => setErro('')} className="text-red-400 hover:text-red-600">×</button>
          </p>
        )}

        {/* Resumo */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4">
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">A faturar</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#8a6e36]">{loading && !resumo ? '—' : brl(totalAFaturar)}</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">Em aberto</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#19202d]">{resumo ? brl(resumo.total_aberto) : '—'}</p>
            {resumo && <p className="text-[11px] text-gray-400 mt-0.5">{resumo.qtd_aberto} fatura{resumo.qtd_aberto === 1 ? '' : 's'}</p>}
          </div>
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">Vencido</p>
            <p className={`text-2xl sm:text-3xl font-bold ${resumo && resumo.total_vencido > 0 ? 'text-red-600' : 'text-[#19202d]'}`}>
              {resumo ? brl(resumo.total_vencido) : '—'}
            </p>
            {resumo && <p className="text-[11px] text-gray-400 mt-0.5">{resumo.qtd_vencido} fatura{resumo.qtd_vencido === 1 ? '' : 's'}</p>}
          </div>
        </div>

        {/* (a) A faturar */}
        <section className={CARD}>
          <h2 className="text-sm font-bold text-[#19202d]">A faturar</h2>
          <p className="text-xs text-gray-400 mt-0.5 mb-3">
            Pedidos de parceiros em fatura que ainda não entraram em nenhuma. O vencimento vem do dia configurado no parceiro e pode ser trocado antes de gerar.
          </p>
          {loading && aFaturar.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center">Carregando...</p>
          ) : aFaturar.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center">Nada a faturar no momento.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={TH}>Pagador</th>
                    <th className={TH}>Pedidos</th>
                    <th className={TH + ' text-right'}>Total</th>
                    <th className={TH}>Vencimento</th>
                    <th className={TH}></th>
                  </tr>
                </thead>
                <tbody>
                  {aFaturar.map(g => (
                    <LinhaAFaturar
                      key={`${g.clinica_id ?? 'v'}-${g.vet_id ?? 'c'}-${g.pedido_ids.join(',')}`}
                      g={g} hoje={hoje}
                      onErro={m => { setErro(m); setSucesso(null); carregar() }}
                      onGerada={(id, nome) => { setErro(''); setSucesso({ msg: `Fatura gerada para ${nome}.`, faturaId: id }); carregar() }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* (b) Faturas */}
        <section className={CARD}>
          <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
            <h2 className="text-sm font-bold text-[#19202d]">Faturas</h2>
            <div className="flex gap-1 flex-wrap">
              {FILTROS.map(f => (
                <button key={f.label} onClick={() => setFiltro(f.v)}
                  className={`text-xs font-semibold px-3 py-1.5 rounded-lg ${filtro === f.v ? 'bg-[#19202d] text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          {loading ? (
            <p className="text-sm text-gray-400 py-6 text-center">Carregando...</p>
          ) : faturas.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center">Nenhuma fatura neste filtro.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={TH}>Nº</th>
                    <th className={TH}>Pagador</th>
                    <th className={TH}>Vencimento</th>
                    <th className={TH + ' text-right'}>Valor</th>
                    <th className={TH}>Status</th>
                    <th className={TH}></th>
                  </tr>
                </thead>
                <tbody>
                  {faturas.map(f => (
                    <tr key={f.id} className="border-t border-gray-100">
                      <td className="py-2.5 px-2 text-sm font-mono text-gray-500">{numFatura(f.id)}</td>
                      <td className="py-2.5 px-2">
                        <p className="text-sm text-[#19202d]">{f.pagador_nome}</p>
                        <p className="text-[11px] text-gray-400">{f.qtd_pedidos} pedido{f.qtd_pedidos === 1 ? '' : 's'}</p>
                      </td>
                      <td className={`py-2.5 px-2 text-sm whitespace-nowrap ${f.vencida ? 'text-red-600 font-semibold' : 'text-gray-600'}`}>
                        {fmtData(f.vencimento)}
                      </td>
                      <td className="py-2.5 px-2 text-sm font-bold text-[#19202d] text-right whitespace-nowrap">{brl(f.valor_total)}</td>
                      <td className="py-2.5 px-2"><StatusTag f={f} /></td>
                      <td className="py-2.5 px-2 text-right">
                        <Link href={`/admin/labs/faturas/${f.id}`} className="text-xs font-semibold text-[#8a6e36] hover:underline whitespace-nowrap">
                          Abrir →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* (c) Como cada parceiro paga */}
        <section className={CARD}>
          <h2 className="text-sm font-bold text-[#19202d]">Como cada parceiro paga</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            <strong>Na hora:</strong> paga cada pedido, como o tutor. <strong>Fatura:</strong> os pedidos acumulam e a equipe gera a fatura com vencimento no dia escolhido (1 a 28; vazio = 7 dias depois de gerar).
          </p>
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mt-2">
            A mudança vale para os <strong>próximos pedidos</strong>. Pedidos já lançados continuam com a forma de cobrança com que foram criados.
            Pedido lançado como clínica é cobrado da clínica; pedido lançado como vet é cobrado do próprio vet, mesmo que ele atenda numa clínica.
          </p>

          <div className="flex gap-3 items-center flex-wrap mt-4 mb-2">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nome..." className={INPUT + ' flex-1 min-w-[200px]'} />
            <label className="text-xs text-gray-500 flex items-center gap-1.5">
              <input type="checkbox" checked={soFatura} onChange={e => setSoFatura(e.target.checked)} />
              Só quem paga por fatura
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={TH}>Clínicas</th>
                  <th className={TH}>Cobrança</th>
                  <th className={TH}>Dia venc.</th>
                  <th className={TH}></th>
                </tr>
              </thead>
              <tbody>
                {clinicasFiltradas.length === 0 && (
                  <tr><td colSpan={4} className="text-xs text-gray-400 py-3 px-2">Nenhuma clínica.</td></tr>
                )}
                {clinicasFiltradas.map(c => (
                  <LinhaConfig key={`c${c.id}`} tipo="clinica" id={c.id} nome={c.nome}
                    detalhe={c.ativo ? undefined : 'Inativa'}
                    cobranca={c.lab_cobranca} dia={c.lab_dia_vencimento}
                    onErro={m => { setErro(m); setSucesso(null) }}
                    onSalvo={m => { setErro(''); setSucesso({ msg: m }); carregarPagadores() }} />
                ))}
              </tbody>
              <thead>
                <tr>
                  <th className={TH + ' pt-6'}>Veterinários</th>
                  <th className={TH + ' pt-6'}></th>
                  <th className={TH + ' pt-6'}></th>
                  <th className={TH + ' pt-6'}></th>
                </tr>
              </thead>
              <tbody>
                {vetsFiltrados.length === 0 && (
                  <tr><td colSpan={4} className="text-xs text-gray-400 py-3 px-2">Nenhum veterinário.</td></tr>
                )}
                {vetsFiltrados.map(v => (
                  <LinhaConfig key={`v${v.id}`} tipo="vet" id={v.id} nome={v.nome}
                    detalhe={v.clinica_id ? `Atende em ${nomeClinica.get(v.clinica_id) ?? 'clínica'} (pedido lançado como vet é cobrado dele)` : 'Sem clínica'}
                    cobranca={v.lab_cobranca} dia={v.lab_dia_vencimento}
                    onErro={m => { setErro(m); setSucesso(null) }}
                    onSalvo={m => { setErro(''); setSucesso({ msg: m }); carregarPagadores() }} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  )
}
