'use client'

// Financeiro das clínicas: um quadro por clínica com o saldo de cada conta
// (repasse, comissões e aluguel), a lista global de comprovantes e a
// exportação da planilha (CSV) do período.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ResumoClinica } from '@/lib/financeiro-clinicas/dados'
import type { Conta } from '@/lib/financeiro-clinicas/regras'
import { BlocosSaldo, INPUT, LABEL, Sucesso, erroDaResposta } from '@/components/financeiro-clinicas/ui'
import ListaLancamentos, { type ItemLancamento } from '@/components/financeiro-clinicas/ListaLancamentos'
import {
  brl, controleDeRequisicoes, periodoDoMes, totaisDoResumo, urlComprovantes, urlExportar, type SituacaoLancamento,
} from '@/components/financeiro-clinicas/util'

type Aba = 'clinicas' | 'comprovantes'

const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

export default function FinanceiroClinicasPage() {
  const router = useRouter()
  const [aba, setAba] = useState<Aba>('clinicas')
  const [resumo, setResumo] = useState<ResumoClinica[] | null>(null)
  const [todasClinicas, setTodasClinicas] = useState<{ id: number; nome: string }[]>([])
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')

  // Período (filtro dos comprovantes e da planilha) — padrão: mês atual
  const padrao = periodoDoMes(hojeISO().slice(0, 7))
  const [inicio, setInicio] = useState(padrao.inicio)
  const [fim, setFim] = useState(padrao.fim)
  const [fClinica, setFClinica] = useState('')
  const [fConta, setFConta] = useState<Conta | ''>('')
  const [fSituacao, setFSituacao] = useState<SituacaoLancamento | ''>('')
  const [itens, setItens] = useState<ItemLancamento[] | null>(null)
  const [limitado, setLimitado] = useState(false)
  const [erroComp, setErroComp] = useState('')

  const carregarResumo = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/financeiro-clinicas/resumo')
      if (res.status === 401) { router.push('/login'); return }
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao carregar')); setResumo([]); return }
      const j = await res.json() as { clinicas: ResumoClinica[] }
      setResumo(j.clinicas ?? []); setErro('')
    } catch {
      setErro('Erro de conexão ao carregar.'); setResumo([])
    }
  }, [router])

  // Trocar filtro rápido: só a resposta da busca mais nova vale
  const buscasComp = useRef(controleDeRequisicoes())

  const carregarComprovantes = useCallback(async () => {
    const vale = buscasComp.current.iniciar()
    setItens(null); setErroComp('')
    try {
      const res = await fetch(urlComprovantes({ clinica_id: fClinica, conta: fConta, inicio, fim, situacao: fSituacao }))
      if (!vale()) return
      if (!res.ok) {
        const msg = await erroDaResposta(res, 'Erro ao carregar')
        if (vale()) { setErroComp(msg); setItens([]) }
        return
      }
      const j = await res.json() as { itens: ItemLancamento[]; limitado?: boolean }
      if (!vale()) return
      setItens(j.itens ?? []); setLimitado(!!j.limitado)
    } catch {
      if (vale()) { setErroComp('Erro de conexão ao carregar.'); setItens([]) }
    }
  }, [fClinica, fConta, inicio, fim, fSituacao])

  useEffect(() => { carregarResumo() }, [carregarResumo])
  useEffect(() => {
    if (aba === 'comprovantes' && inicio && fim && inicio <= fim) carregarComprovantes()
  }, [aba, inicio, fim, carregarComprovantes])
  useEffect(() => {
    fetch('/api/admin/clinicas')
      .then(r => r.ok ? r.json() : [])
      .then((d: { id: number; nome: string }[]) => setTodasClinicas(Array.isArray(d) ? d.map(c => ({ id: c.id, nome: c.nome })) : []))
      .catch(() => {})
  }, [])

  const totais = useMemo(() => totaisDoResumo(resumo ?? []), [resumo])
  const aguardandoTotal = (resumo ?? []).reduce((s, c) => s + c.aguardando_assinatura, 0)
  const periodoOk = !!inicio && !!fim && inicio <= fim

  function aviso(msg: string) { setSucesso(msg); setTimeout(() => setSucesso(''), 5000) }

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-[#19202d]">Financeiro das clínicas</h1>
            <p className="text-sm text-gray-400 mt-0.5">
              Repasse dos exames, comissões e aluguel de cada clínica. As contas são separadas: uma não abate a outra.
            </p>
          </div>
          <select value="" onChange={e => e.target.value && router.push(`/admin/financeiro-clinicas/${e.target.value}`)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white">
            <option value="">Abrir uma clínica…</option>
            {todasClinicas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>

        <Sucesso>{sucesso}</Sucesso>
        {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

        {/* Totais */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4">
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">BioPet deve às clínicas</p>
            <p className="text-2xl font-bold text-amber-700">{resumo ? brl(totais.biopetDeve) : '—'}</p>
            <p className="text-[11px] text-gray-400">Aluguel + comissões</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Clínicas devem à BioPet</p>
            <p className="text-2xl font-bold text-indigo-700">{resumo ? brl(totais.clinicasDevem) : '—'}</p>
            <p className="text-[11px] text-gray-400">Repasse dos exames</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Recibos aguardando assinatura</p>
            <p className={`text-2xl font-bold ${aguardandoTotal > 0 ? 'text-amber-600' : 'text-gray-300'}`}>{resumo ? aguardandoTotal : '—'}</p>
            <p className="text-[11px] text-gray-400">Pagamentos em dinheiro fora do saldo</p>
          </div>
        </div>

        {/* Período + planilha */}
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex items-end gap-3 flex-wrap">
          <div>
            <label className={LABEL}>De</label>
            <input type="date" value={inicio} onChange={e => setInicio(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Até</label>
            <input type="date" value={fim} onChange={e => setFim(e.target.value)} className={INPUT} />
          </div>
          {periodoOk ? (
            <a href={urlExportar(inicio, fim, fClinica || null)}
              className="px-4 py-2 bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold rounded-lg text-sm transition">
              ⬇ Exportar planilha (CSV)
            </a>
          ) : (
            <span className="text-xs text-red-600">O início precisa ser antes do fim.</span>
          )}
          <p className="text-[11px] text-gray-400 flex-1 min-w-[180px]">
            A planilha traz os lançamentos do período{fClinica ? ' da clínica escolhida nos comprovantes' : ' de todas as clínicas'}.
          </p>
        </div>

        {/* Abas */}
        <div className="flex gap-1 border-b border-gray-200">
          {([['clinicas', 'Clínicas'], ['comprovantes', 'Comprovantes']] as [Aba, string][]).map(([id, rotulo]) => (
            <button key={id} onClick={() => setAba(id)}
              className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition ${
                aba === id ? 'border-[#c4a35a] text-[#19202d]' : 'border-transparent text-gray-400 hover:text-[#19202d]'
              }`}>
              {rotulo}
              {id === 'comprovantes' && aguardandoTotal > 0 && (
                <span className="ml-1.5 bg-amber-500 text-white text-[10px] font-bold rounded-full px-1.5">{aguardandoTotal}</span>
              )}
            </button>
          ))}
        </div>

        {aba === 'clinicas' && (
          resumo === null ? (
            <p className="text-center py-12 text-gray-400 text-sm">Carregando...</p>
          ) : resumo.length === 0 ? (
            <p className="text-center py-12 text-gray-400 text-sm">
              Nenhuma clínica com valores ainda. Use “Abrir uma clínica…” para cadastrar um aluguel ou registrar um pagamento.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {resumo.map(c => (
                <div key={c.clinica_id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
                  <div className="h-1 bg-gold-stripe" />
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/admin/financeiro-clinicas/${c.clinica_id}`} className="font-bold text-[#19202d] hover:underline">
                        {c.clinica_nome}
                      </Link>
                      {c.aguardando_assinatura > 0 && (
                        <span className="text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                          {c.aguardando_assinatura} aguardando assinatura
                        </span>
                      )}
                    </div>
                    <BlocosSaldo contas={c.contas} compacto />
                    <Link href={`/admin/financeiro-clinicas/${c.clinica_id}`}
                      className="block text-center text-sm font-semibold text-[#8a6e36] border border-gray-200 rounded-lg py-2 hover:bg-gray-50 transition">
                      Abrir financeiro →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {aba === 'comprovantes' && (
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 flex items-end gap-3 flex-wrap">
              <div>
                <label className={LABEL}>Clínica</label>
                <select value={fClinica} onChange={e => setFClinica(e.target.value)} className={INPUT}>
                  <option value="">Todas</option>
                  {todasClinicas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL}>Conta</label>
                <select value={fConta} onChange={e => setFConta(e.target.value as Conta | '')} className={INPUT}>
                  <option value="">Todas</option>
                  <option value="repasse">Repasse dos exames</option>
                  <option value="comissao">Comissões</option>
                  <option value="aluguel">Aluguel</option>
                </select>
              </div>
              <div>
                <label className={LABEL}>Situação</label>
                <select value={fSituacao} onChange={e => setFSituacao(e.target.value as SituacaoLancamento | '')} className={INPUT}>
                  <option value="">Todas</option>
                  <option value="aguardando">Aguardando assinatura</option>
                  <option value="confirmado">Confirmados</option>
                  <option value="cancelado">Cancelados</option>
                </select>
              </div>
              <p className="text-[11px] text-gray-400 pb-2">Período: o escolhido acima.</p>
            </div>
            {erroComp && <p className="text-sm text-red-600 bg-red-50 border-b border-red-200 px-4 py-3">{erroComp}</p>}
            {!periodoOk ? (
              <p className="text-center py-10 text-gray-400 text-sm">Escolha um período válido.</p>
            ) : itens === null ? (
              <p className="text-center py-10 text-gray-400 text-sm">Carregando...</p>
            ) : (
              <>
                <ListaLancamentos itens={itens} mostrarClinica vazio="Nenhum lançamento com esses filtros."
                  onAtualizado={msg => { aviso(msg); carregarComprovantes(); carregarResumo() }} />
                {limitado && (
                  <p className="text-xs text-amber-700 bg-amber-50 border-t border-amber-200 px-4 py-2">
                    Mostrando só os lançamentos mais recentes. Diminua o período para ver todos.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
