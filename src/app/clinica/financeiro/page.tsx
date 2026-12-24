'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { controleDeRequisicoes } from '@/components/financeiro-clinicas/util'

// Portal da clínica — Financeiro (somente leitura).
// Mostra as contas da clínica com a BioPet, separadas e sem compensação:
//   Repasse dos exames (clínica → BioPet), Comissões e Aluguel (BioPet → clínica).

type Conta = 'repasse' | 'comissao' | 'aluguel'

interface SaldoConta { devido: number; pago: number; saldo: number; aguardando: number }
interface LinhaExtrato {
  data: string; descricao: string; tipo: 'cobranca' | 'pagamento' | 'aguardando' | 'cancelado'
  valor: number; saldo: number; chave: string
}
interface Extrato { saldoAnterior: number; linhas: LinhaExtrato[]; saldoFinal: number }
interface MesAluguel {
  competencia: string; valor: number; vencimento: string; pago: number; falta: number
  situacao: 'quitado' | 'parcial' | 'em_aberto'; vencido: boolean
}
interface ContaView { saldo: SaldoConta; extrato: Extrato }
interface ContaAluguelView extends ContaView {
  situacao: { meses: MesAluguel[]; credito: number; pagoNaSemana: number; semana: { inicio: string; fim: string } }
}
// Observação interna e motivo de cancelamento não vêm para o portal.
interface Lancamento {
  id: number; conta: Conta; tipo: 'pagamento' | 'pagamento_anterior' | 'saldo_inicial' | 'desconto'
  forma?: 'pix' | 'dinheiro' | null; valor: number; data: string
  status: 'confirmado' | 'aguardando_assinatura'; assinado_por?: string | null
  tem_comprovante?: boolean; cancelado?: boolean
}
interface Fechamento { id: number; competencia: string; assinado_por?: string | null; criado_em?: string }
interface Financeiro {
  clinica: { id: number; nome: string }
  hoje: string
  periodo: { inicio: string; fim: string }
  contas: { repasse: ContaView; comissao: ContaView; aluguel: ContaAluguelView | null }
  lancamentos?: Lancamento[]
  fechamentos?: Fechamento[]
}

const NOME_CONTA: Record<Conta, string> = { repasse: 'Repasse dos exames', comissao: 'Comissões', aluguel: 'Aluguel' }
const NOME_TIPO: Record<Lancamento['tipo'], string> = {
  pagamento: 'Pagamento', pagamento_anterior: 'Pagamento anterior', saldo_inicial: 'Saldo inicial', desconto: 'Desconto',
}

const brl = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtData = (d: string) => { const [a, m, dia] = d.slice(0, 10).split('-'); return `${dia}/${m}/${a}` }
const fmtMes = (c: string) => {
  const [a, m] = c.split('-').map(Number)
  const nome = new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' })
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${a}`
}
const mesAtualBrasilia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate() }

function situacaoLancamento(l: Lancamento): { texto: string; cls: string } {
  if (l.cancelado) return { texto: 'Cancelado', cls: 'bg-gray-100 text-gray-500' }
  if (l.status === 'aguardando_assinatura') return { texto: 'Aguardando recibo assinado', cls: 'bg-amber-100 text-amber-800' }
  return { texto: 'Confirmado', cls: 'bg-emerald-100 text-emerald-700' }
}

// ── Quadro de saldo de uma conta ────────────────────────────────────────────

function CartaoConta({ titulo, saldo, devedor }: { titulo: string; saldo: SaldoConta; devedor: 'BioPet' | 'Clínica' }) {
  const credito = saldo.saldo < 0
  return (
    <div className="bg-white rounded-xl border shadow-sm p-4 flex-1 min-w-[220px]">
      <p className="text-xs font-bold text-[#19202d] uppercase tracking-wide">{titulo}</p>
      <p className={`text-2xl font-bold mt-1 ${saldo.saldo > 0 ? 'text-[#19202d]' : credito ? 'text-emerald-700' : 'text-gray-400'}`}>
        {brl(Math.abs(saldo.saldo))}
      </p>
      <p className="text-xs text-gray-400 mb-3">
        {saldo.saldo > 0 ? `${devedor === 'BioPet' ? 'A BioPet deve' : 'A clínica deve'}` : credito ? 'Crédito (pago a mais)' : 'Nada em aberto'}
      </p>
      <dl className="text-sm space-y-1">
        <div className="flex justify-between"><dt className="text-gray-500">Total devido</dt><dd className="text-gray-700">{brl(saldo.devido)}</dd></div>
        <div className="flex justify-between"><dt className="text-gray-500">Total pago</dt><dd className="text-gray-700">{brl(saldo.pago)}</dd></div>
        <div className="flex justify-between">
          <dt className="text-gray-500">Aguardando recibo</dt>
          <dd className={saldo.aguardando > 0 ? 'text-amber-700 font-medium' : 'text-gray-700'}>{brl(saldo.aguardando)}</dd>
        </div>
      </dl>
    </div>
  )
}

// ── Extrato de uma conta no período ─────────────────────────────────────────

function TabelaExtrato({ extrato }: { extrato: Extrato }) {
  const corTipo: Record<LinhaExtrato['tipo'], string> = {
    cobranca: 'text-gray-700', pagamento: 'text-emerald-700', aguardando: 'text-amber-700', cancelado: 'text-gray-400 line-through',
  }
  const rotuloTipo: Record<LinhaExtrato['tipo'], string> = {
    cobranca: 'Cobrança', pagamento: 'Pagamento', aguardando: 'Aguardando recibo', cancelado: 'Cancelado',
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 border-b">
          <tr>
            {['Data', 'Descrição', 'Tipo', 'Valor', 'Saldo'].map(h => (
              <th key={h} className={`px-4 py-2.5 text-xs font-bold text-[#19202d] uppercase tracking-wide whitespace-nowrap ${h === 'Valor' || h === 'Saldo' ? 'text-right' : 'text-left'}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          <tr className="bg-gray-50/50">
            <td className="px-4 py-2 text-gray-400" colSpan={4}>Saldo anterior ao período</td>
            <td className="px-4 py-2 text-right font-medium text-gray-700 whitespace-nowrap">{brl(extrato.saldoAnterior)}</td>
          </tr>
          {extrato.linhas.length === 0 && (
            <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-400">Nenhum movimento neste período.</td></tr>
          )}
          {extrato.linhas.map(l => (
            <tr key={l.chave} className="hover:bg-amber-50/30">
              <td className="px-4 py-2 text-gray-400 whitespace-nowrap">{fmtData(l.data)}</td>
              <td className="px-4 py-2 text-gray-700">{l.descricao}</td>
              <td className={`px-4 py-2 whitespace-nowrap ${corTipo[l.tipo]}`}>{rotuloTipo[l.tipo]}</td>
              <td className={`px-4 py-2 text-right whitespace-nowrap ${corTipo[l.tipo]}`}>
                {l.tipo === 'pagamento' ? '− ' : ''}{brl(l.valor)}
              </td>
              <td className="px-4 py-2 text-right text-gray-700 whitespace-nowrap">{brl(l.saldo)}</td>
            </tr>
          ))}
          <tr className="bg-gray-50/50">
            <td className="px-4 py-2 font-semibold text-[#19202d]" colSpan={4}>Saldo no fim do período</td>
            <td className="px-4 py-2 text-right font-bold text-[#19202d] whitespace-nowrap">{brl(extrato.saldoFinal)}</td>
          </tr>
        </tbody>
      </table>
      <p className="px-4 py-2 text-xs text-gray-400">
        Pagamento em dinheiro aguardando o recibo assinado e lançamentos cancelados aparecem na lista, mas não mudam o saldo.
      </p>
    </div>
  )
}

function MesesAluguel({ conta }: { conta: ContaAluguelView }) {
  const s = conta.situacao
  const rotulo = { quitado: 'Quitado', parcial: 'Parcial', em_aberto: 'Em aberto' } as const
  const cor = { quitado: 'bg-emerald-100 text-emerald-700', parcial: 'bg-amber-100 text-amber-800', em_aberto: 'bg-gray-100 text-gray-600' } as const
  const meses = s.meses.slice().reverse()
  return (
    <div>
      <div className="flex flex-wrap gap-4 px-4 py-3 text-sm text-gray-600 border-b">
        <span>Pago nesta semana ({fmtData(s.semana.inicio)} a {fmtData(s.semana.fim)}): <b className="text-[#19202d]">{brl(s.pagoNaSemana)}</b></span>
        {s.credito > 0 && <span>Crédito para os próximos meses: <b className="text-emerald-700">{brl(s.credito)}</b></span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              {['Mês', 'Vencimento', 'Valor', 'Pago', 'Falta', 'Situação'].map(h => (
                <th key={h} className={`px-4 py-2.5 text-xs font-bold text-[#19202d] uppercase tracking-wide whitespace-nowrap ${['Valor', 'Pago', 'Falta'].includes(h) ? 'text-right' : 'text-left'}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {meses.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400">Nenhum mês de aluguel.</td></tr>}
            {meses.map(m => {
              const pct = m.valor > 0 ? Math.min(100, Math.round((m.pago / m.valor) * 100)) : 100
              return (
                <tr key={m.competencia}>
                  <td className="px-4 py-2 text-gray-700 whitespace-nowrap">{fmtMes(m.competencia)}</td>
                  <td className={`px-4 py-2 whitespace-nowrap ${m.vencido ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
                    {fmtData(m.vencimento)}{m.vencido ? ' (vencido)' : ''}
                  </td>
                  <td className="px-4 py-2 text-right text-gray-700 whitespace-nowrap">{brl(m.valor)}</td>
                  <td className="px-4 py-2 text-right text-gray-700 whitespace-nowrap">
                    {brl(m.pago)}
                    <div className="h-1.5 bg-gray-100 rounded mt-1 w-24 ml-auto overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right text-gray-700 whitespace-nowrap">{brl(m.falta)}</td>
                  <td className="px-4 py-2"><span className={`text-xs px-2 py-0.5 rounded-full ${cor[m.situacao]}`}>{rotulo[m.situacao]}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────

export default function ClinicaFinanceiroPage() {
  const router = useRouter()
  const [mes, setMes] = useState(mesAtualBrasilia)
  const [dados, setDados] = useState<Financeiro | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [aba, setAba] = useState<Conta>('repasse')
  const [todosPagamentos, setTodosPagamentos] = useState(false)
  // Trocar de mês rápido: só a resposta da carga mais nova vale
  const requisicoes = useRef(controleDeRequisicoes())

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}$/.test(mes)) return
    const vale = requisicoes.current.iniciar()
    setLoading(true)
    setErro('')
    const params = new URLSearchParams({ inicio: `${mes}-01`, fim: `${mes}-${String(ultimoDia(mes)).padStart(2, '0')}` })
    try {
      const res = await fetch(`/api/clinica/financeiro?${params.toString()}`)
      if (!vale()) return
      if (res.status === 401) { router.push('/clinica/login'); return }
      const json = await res.json().catch(() => null)
      if (!vale()) return
      if (!res.ok) { setErro(json?.error ?? 'Não foi possível carregar o financeiro.'); setDados(null) }
      else setDados(json as Financeiro)
    } catch {
      if (vale()) setErro('Não foi possível carregar o financeiro.')
    } finally {
      if (vale()) setLoading(false)
    }
  }, [mes, router])

  useEffect(() => { load() }, [load])

  const contasExtrato = useMemo<Conta[]>(
    () => (dados?.contas.aluguel ? ['repasse', 'comissao', 'aluguel'] : ['repasse', 'comissao']),
    [dados],
  )
  const contaAba = dados ? (aba === 'aluguel' ? dados.contas.aluguel : dados.contas[aba]) : null

  const pagamentos = useMemo(() => {
    if (!dados) return []
    const todos = dados.lancamentos ?? []
    return todosPagamentos
      ? todos
      : todos.filter(l => l.data >= dados.periodo.inicio && l.data <= dados.periodo.fim)
  }, [dados, todosPagamentos])

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#19202d]">Financeiro</h1>
          <p className="text-sm text-gray-400">Contas da clínica com a BioPet. Cada conta é separada; uma não abate a outra.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-500">
          Mês do extrato
          <input
            type="month"
            value={mes}
            onChange={e => setMes(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]"
          />
        </label>
      </div>

      {loading && !dados ? (
        <div className="text-center py-16 text-gray-400">Carregando...</div>
      ) : erro ? (
        <div className="text-center py-16 bg-white rounded-xl shadow-sm border text-gray-500">{erro}</div>
      ) : !dados ? null : (
        <>
          {/* Saldos (sempre todos, inclusive zero) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-[#19202d] uppercase tracking-wide">BioPet deve à clínica</h2>
              <div className="flex flex-wrap gap-3">
                {dados.contas.aluguel && <CartaoConta titulo={NOME_CONTA.aluguel} saldo={dados.contas.aluguel.saldo} devedor="BioPet" />}
                <CartaoConta titulo={NOME_CONTA.comissao} saldo={dados.contas.comissao.saldo} devedor="BioPet" />
              </div>
            </section>
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-[#19202d] uppercase tracking-wide">Clínica deve à BioPet</h2>
              <div className="flex flex-wrap gap-3">
                <CartaoConta titulo={NOME_CONTA.repasse} saldo={dados.contas.repasse.saldo} devedor="Clínica" />
              </div>
            </section>
          </div>
          <p className="text-xs text-gray-400 -mt-3">Saldos até hoje ({fmtData(dados.hoje)}). O extrato abaixo mostra só o mês escolhido.</p>

          {/* Extrato por conta */}
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="h-1 bg-gold-stripe" />
            <div className="flex flex-wrap items-center gap-1 px-3 pt-3 border-b">
              {contasExtrato.map(c => (
                <button
                  key={c}
                  onClick={() => setAba(c)}
                  className={`px-3 py-2 text-sm font-medium rounded-t-lg transition ${aba === c ? 'bg-[#19202d] text-white' : 'text-gray-500 hover:bg-gray-100'}`}
                >
                  {NOME_CONTA[c]}
                </button>
              ))}
              <span className="ml-auto text-xs text-gray-400 pb-2">{fmtMes(mes)}{loading ? ' · atualizando…' : ''}</span>
            </div>
            {contaAba ? (
              <>
                <TabelaExtrato extrato={contaAba.extrato} />
                {aba === 'aluguel' && dados.contas.aluguel && (
                  <div className="border-t">
                    <p className="px-4 pt-4 text-sm font-bold text-[#19202d]">Meses do aluguel</p>
                    <MesesAluguel conta={dados.contas.aluguel} />
                  </div>
                )}
              </>
            ) : (
              <p className="px-4 py-6 text-center text-gray-400 text-sm">Esta conta não existe para a clínica.</p>
            )}
          </div>

          {/* Pagamentos */}
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="h-1 bg-gold-stripe" />
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b">
              <h2 className="font-bold text-[#19202d]">
                Pagamentos
                <span className="ml-2 text-sm font-normal text-gray-400">({pagamentos.length})</span>
              </h2>
              <label className="flex items-center gap-2 text-sm text-gray-500">
                <input type="checkbox" checked={todosPagamentos} onChange={e => setTodosPagamentos(e.target.checked)} />
                Mostrar todos (não só o mês)
              </label>
            </div>
            {pagamentos.length === 0 ? (
              <p className="px-4 py-8 text-center text-gray-400 text-sm">Nenhum pagamento {todosPagamentos ? 'registrado' : 'neste mês'}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      {['Data', 'Conta', 'Tipo', 'Valor', 'Situação', 'Comprovante'].map(h => (
                        <th key={h} className={`px-4 py-2.5 text-xs font-bold text-[#19202d] uppercase tracking-wide whitespace-nowrap ${h === 'Valor' ? 'text-right' : 'text-left'}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {pagamentos.map(l => {
                      const sit = situacaoLancamento(l)
                      return (
                        <tr key={l.id} className={`hover:bg-amber-50/30 ${l.cancelado ? 'opacity-70' : ''}`}>
                          <td className="px-4 py-2 text-gray-400 whitespace-nowrap">{fmtData(l.data)}</td>
                          <td className="px-4 py-2 text-gray-700 whitespace-nowrap">{NOME_CONTA[l.conta]}</td>
                          <td className="px-4 py-2 text-gray-600 whitespace-nowrap">
                            {NOME_TIPO[l.tipo]}{l.forma ? ` · ${l.forma === 'pix' ? 'PIX' : 'Dinheiro'}` : ''}
                          </td>
                          <td className={`px-4 py-2 text-right whitespace-nowrap font-medium ${l.cancelado ? 'line-through text-gray-400' : 'text-[#19202d]'}`}>{brl(l.valor)}</td>
                          <td className="px-4 py-2">
                            <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${sit.cls}`}>{sit.texto}</span>
                            {l.assinado_por && <p className="text-xs text-gray-400 mt-1">Assinado por {l.assinado_por}</p>}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            {l.tem_comprovante ? (
                              <a
                                href={`/api/clinica/financeiro/comprovante/${l.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#8a6e36] hover:underline font-medium"
                              >
                                Ver comprovante
                              </a>
                            ) : <span className="text-gray-300">—</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {(dados.fechamentos?.length ?? 0) > 0 && (
            <div className="bg-white rounded-xl shadow-sm border p-4">
              <h2 className="font-bold text-[#19202d] mb-2">Fechamentos assinados</h2>
              <ul className="text-sm text-gray-600 space-y-1">
                {(dados.fechamentos ?? []).map(f => (
                  <li key={f.id}>
                    {fmtMes(f.competencia)}{f.assinado_por ? ` — assinado por ${f.assinado_por}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}
