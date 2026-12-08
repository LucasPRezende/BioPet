'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface Resumo {
  pedidos:    number
  receita:    number
  custo:      number
  lucro:      number
  margem_pct: number | null
  recebido:   number
  a_receber:  number
}

interface LinhaLab {
  laboratorio_id: number
  nome:           string
  qtd_exames:     number
  receita:        number
  custo:          number
  lucro:          number
  margem_pct:     number | null
}

interface LinhaOrigem {
  origem:     'tutor' | 'clinica' | 'vet'
  rotulo:     string
  pedidos:    number
  receita:    number
  custo:      number
  lucro:      number
  margem_pct: number | null
}

interface TopExame {
  nome:             string
  laboratorio_nome: string
  qtd:              number
  receita:          number
  lucro:            number
}

interface Posicao {
  a_receber_na_hora: { total: number; pedidos: number; tutores: number; parceiros: number }
  faturas_abertas:   { total: number; qtd: number; vencidas: number; qtd_vencidas: number }
  a_faturar:         { total: number; pedidos: number; pagadores: number }
  a_pagar_labs:      { total: number; vencido: number }
}

interface Dados {
  periodo:       { de: string; ate: string }
  resumo:        Resumo
  por_lab:       LinhaLab[]
  por_origem:    LinhaOrigem[]
  top_exames:    TopExame[]
  posicao_atual: Posicao
}

type Modo = 'atual' | 'passado' | 'personalizado'

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)

function fmtData(s: string) {
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

function mesDe(ano: number, mes1a12: number) {
  const ultimo = new Date(Date.UTC(ano, mes1a12, 0)).getUTCDate()
  const mm = String(mes1a12).padStart(2, '0')
  return { de: `${ano}-${mm}-01`, ate: `${ano}-${mm}-${String(ultimo).padStart(2, '0')}` }
}

function periodoDo(modo: Modo, de: string, ate: string) {
  const [y, m] = hojeISO().split('-').map(Number)
  if (modo === 'atual') return mesDe(y, m)
  if (modo === 'passado') return m === 1 ? mesDe(y - 1, 12) : mesDe(y, m - 1)
  return { de, ate }
}

const TH = 'px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-wide'
const INPUT = 'border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'

function Card({ titulo, valor, cor, sub }: { titulo: string; valor: string; cor?: string; sub?: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
      <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 sm:mb-2">{titulo}</p>
      <p className={`text-2xl font-bold ${cor ?? 'text-[#19202d]'}`}>{valor}</p>
      {sub && <div className="text-xs text-gray-400 mt-1">{sub}</div>}
    </div>
  )
}

function CardPosicao({ titulo, valor, href, linkTxt, children, alerta }: {
  titulo: string; valor: string; href: string; linkTxt: string; children?: React.ReactNode; alerta?: boolean
}) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex flex-col">
      <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">{titulo}</p>
      <p className="text-xl font-bold text-[#19202d]">{valor}</p>
      <div className={`text-xs mt-1 flex-1 ${alerta ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>{children}</div>
      <Link href={href} className="mt-3 text-xs text-[#8a6e36] font-semibold hover:underline">{linkTxt} →</Link>
    </div>
  )
}

/** Barra horizontal simples (sem biblioteca de gráfico). */
function Barra({ valor, maximo }: { valor: number; maximo: number }) {
  const largura = maximo > 0 ? Math.max(0, Math.min(100, (valor / maximo) * 100)) : 0
  return (
    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mt-1">
      <div className={`h-full rounded-full ${valor < 0 ? 'bg-red-400' : 'bg-[#8a6e36]'}`} style={{ width: `${largura}%` }} />
    </div>
  )
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function FinanceiroLabsPage() {
  const inicial = periodoDo('atual', '', '')
  const [modo,    setModo]    = useState<Modo>('atual')
  const [de,      setDe]      = useState(inicial.de)
  const [ate,     setAte]     = useState(inicial.ate)
  const [dados,   setDados]   = useState<Dados | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro,    setErro]    = useState('')

  const carregar = useCallback(async (p: { de: string; ate: string }) => {
    setLoading(true)
    const res = await fetch(`/api/labs/financeiro?de=${p.de}&ate=${p.ate}`)
    const j = await res.json().catch(() => ({}))
    if (res.ok) { setDados(j); setErro('') }
    else setErro(j.error ?? `Erro ${res.status} ao carregar.`)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (modo !== 'personalizado') {
      const p = periodoDo(modo, '', '')
      setDe(p.de); setAte(p.ate)
      carregar(p)
    }
  }, [modo, carregar])

  function aplicarPersonalizado() {
    if (!de || !ate) { setErro('Informe as duas datas.'); return }
    if (de > ate) { setErro('A data inicial é depois da final.'); return }
    carregar({ de, ate })
  }

  const r = dados?.resumo
  const pos = dados?.posicao_atual
  const maxLucroLab = Math.max(0, ...(dados?.por_lab ?? []).map(l => l.lucro))
  const maxReceitaOrigem = Math.max(0, ...(dados?.por_origem ?? []).map(o => o.receita))
  const maxLucroExame = Math.max(0, ...(dados?.top_exames ?? []).map(e => e.lucro))

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-[#19202d]">Financeiro dos labs</h1>
            <p className="text-sm text-gray-400 mt-0.5">
              Exames encaminhados à Labocani e à Hormonalle: o que foi cobrado, o custo dos labs e o lucro. Pedidos cancelados não contam.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex rounded-lg border border-gray-200 overflow-hidden text-xs font-semibold">
              {([['atual', 'Mês atual'], ['passado', 'Mês passado'], ['personalizado', 'Personalizado']] as [Modo, string][]).map(([m, l]) => (
                <button key={m} onClick={() => setModo(m)}
                  className={`px-3 py-1.5 transition ${modo === m ? 'bg-[#19202d] text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
                  {l}
                </button>
              ))}
            </div>
            {modo === 'personalizado' && (
              <div className="flex items-center gap-2">
                <input type="date" value={de} onChange={e => setDe(e.target.value)} className={INPUT} />
                <span className="text-xs text-gray-400">até</span>
                <input type="date" value={ate} onChange={e => setAte(e.target.value)} className={INPUT} />
                <button onClick={aplicarPersonalizado}
                  className="bg-[#19202d] hover:bg-[#232d3f] text-white text-xs font-semibold px-3 py-2 rounded-lg transition">
                  Aplicar
                </button>
              </div>
            )}
          </div>
        </div>

        {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

        {dados && (
          <p className="text-xs text-gray-400">
            Período: {fmtData(dados.periodo.de)} a {fmtData(dados.periodo.ate)} (pela data em que o pedido foi criado) · {dados.resumo.pedidos} pedido{dados.resumo.pedidos === 1 ? '' : 's'}
          </p>
        )}

        {/* Resultado do período */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <Card titulo="Receita" valor={loading || !r ? '—' : brl(r.receita)}
            sub={r && <>recebido {brl(r.recebido)} · a receber {brl(r.a_receber)}</>} />
          <Card titulo="Custo labs" valor={loading || !r ? '—' : brl(r.custo)} cor="text-gray-600" />
          <Card titulo="Lucro" valor={loading || !r ? '—' : brl(r.lucro)} cor={r && r.lucro < 0 ? 'text-red-600' : 'text-green-600'} />
          <Card titulo="Margem" valor={loading || !r ? '—' : pct(r.margem_pct)} cor="text-[#8a6e36]" sub="lucro ÷ receita" />
        </div>

        {/* Posição atual */}
        <div>
          <h2 className="text-sm font-bold text-[#19202d] mb-2">Posição hoje <span className="text-xs font-normal text-gray-400">(não depende do período)</span></h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            <CardPosicao titulo="A receber na hora" valor={pos ? brl(pos.a_receber_na_hora.total) : '—'}
              href="/admin/labs/pedidos" linkTxt="Ver pedidos">
              {pos && <>{pos.a_receber_na_hora.pedidos} pedido{pos.a_receber_na_hora.pedidos === 1 ? '' : 's'} · tutores {brl(pos.a_receber_na_hora.tutores)}
                {pos.a_receber_na_hora.parceiros > 0 && <> · clínicas/vets {brl(pos.a_receber_na_hora.parceiros)}</>}</>}
            </CardPosicao>
            <CardPosicao titulo="Faturas em aberto" valor={pos ? brl(pos.faturas_abertas.total) : '—'}
              href="/admin/labs/faturas" linkTxt="Ver faturas" alerta={!!pos && pos.faturas_abertas.vencidas > 0}>
              {pos && (pos.faturas_abertas.vencidas > 0
                ? <>{pos.faturas_abertas.qtd_vencidas} vencida{pos.faturas_abertas.qtd_vencidas === 1 ? '' : 's'}: {brl(pos.faturas_abertas.vencidas)}</>
                : <>{pos.faturas_abertas.qtd} fatura{pos.faturas_abertas.qtd === 1 ? '' : 's'}, nenhuma vencida</>)}
            </CardPosicao>
            <CardPosicao titulo="A faturar" valor={pos ? brl(pos.a_faturar.total) : '—'}
              href="/admin/labs/faturas" linkTxt="Gerar faturas">
              {pos && <>{pos.a_faturar.pedidos} pedido{pos.a_faturar.pedidos === 1 ? '' : 's'} de {pos.a_faturar.pagadores} clínica{pos.a_faturar.pagadores === 1 ? '' : 's'}/vet{pos.a_faturar.pagadores === 1 ? '' : 's'}</>}
            </CardPosicao>
            <CardPosicao titulo="A pagar aos labs" valor={pos ? brl(pos.a_pagar_labs.total) : '—'}
              href="/admin/labs/pagar" linkTxt="Pagar laboratórios" alerta={!!pos && pos.a_pagar_labs.vencido > 0}>
              {pos && (pos.a_pagar_labs.vencido > 0 ? <>{brl(pos.a_pagar_labs.vencido)} vencido</> : <>nada vencido</>)}
            </CardPosicao>
          </div>
        </div>

        {/* Por lab */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100"><h2 className="text-sm font-bold text-[#19202d]">Por laboratório</h2></div>
          {!dados || dados.por_lab.length === 0 ? (
            <p className="text-center py-8 text-gray-400 text-sm">{loading ? 'Carregando...' : 'Nenhum exame no período.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-gray-100 bg-gray-50">
                  <th className={`${TH} text-left`}>Laboratório</th>
                  <th className={`${TH} text-right`}>Exames</th>
                  <th className={`${TH} text-right`}>Receita</th>
                  <th className={`${TH} text-right`}>Custo</th>
                  <th className={`${TH} text-right`}>Lucro</th>
                  <th className={`${TH} text-right`}>Margem</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {dados.por_lab.map(l => (
                    <tr key={l.laboratorio_id}>
                      <td className="px-4 py-3 font-medium text-[#19202d] w-1/3">{l.nome}<Barra valor={l.lucro} maximo={maxLucroLab} /></td>
                      <td className="px-4 py-3 text-right text-gray-500">{l.qtd_exames}</td>
                      <td className="px-4 py-3 text-right">{brl(l.receita)}</td>
                      <td className="px-4 py-3 text-right text-gray-500">{brl(l.custo)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${l.lucro < 0 ? 'text-red-600' : 'text-green-600'}`}>{brl(l.lucro)}</td>
                      <td className="px-4 py-3 text-right text-[#8a6e36] font-semibold">{pct(l.margem_pct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Por origem */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100"><h2 className="text-sm font-bold text-[#19202d]">Por quem pediu</h2></div>
            {!dados ? (
              <p className="text-center py-8 text-gray-400 text-sm">{loading ? 'Carregando...' : '—'}</p>
            ) : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-gray-100 bg-gray-50">
                  <th className={`${TH} text-left`}>Origem</th>
                  <th className={`${TH} text-right`}>Pedidos</th>
                  <th className={`${TH} text-right`}>Receita</th>
                  <th className={`${TH} text-right`}>Lucro</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {dados.por_origem.map(o => (
                    <tr key={o.origem}>
                      <td className="px-4 py-3 font-medium text-[#19202d] w-2/5">{o.rotulo}<Barra valor={o.receita} maximo={maxReceitaOrigem} /></td>
                      <td className="px-4 py-3 text-right text-gray-500">{o.pedidos}</td>
                      <td className="px-4 py-3 text-right">{brl(o.receita)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${o.lucro < 0 ? 'text-red-600' : 'text-green-600'}`}>{brl(o.lucro)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Top exames */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100"><h2 className="text-sm font-bold text-[#19202d]">Exames que mais deram lucro</h2></div>
            {!dados || dados.top_exames.length === 0 ? (
              <p className="text-center py-8 text-gray-400 text-sm">{loading ? 'Carregando...' : 'Nenhum exame no período.'}</p>
            ) : (
              <div className="divide-y divide-gray-50">
                {dados.top_exames.map((e, i) => (
                  <div key={`${e.laboratorio_nome}-${e.nome}-${i}`} className="px-5 py-2.5 text-sm">
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-gray-300 w-4">{i + 1}</span>
                      <span className="flex-1 min-w-0">
                        <span className="font-medium text-[#19202d] truncate block" title={e.nome}>{e.nome}</span>
                        <span className="text-xs text-gray-400">{e.laboratorio_nome} · {e.qtd}×</span>
                      </span>
                      <span className="font-semibold text-green-600 whitespace-nowrap">{brl(e.lucro)}</span>
                    </div>
                    <div className="pl-7"><Barra valor={e.lucro} maximo={maxLucroExame} /></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
