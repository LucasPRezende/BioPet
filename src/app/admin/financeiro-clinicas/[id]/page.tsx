'use client'

// Financeiro de uma clínica: no topo, sempre, o que a BioPet deve à clínica
// (aluguel, comissões) e o que a clínica deve à BioPet (repasse). Abas com o
// extrato de cada conta no mês escolhido, os aluguéis, os comprovantes e os
// fechamentos mensais.

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import type { ContaExtrato, FinanceiroClinica } from '@/lib/financeiro-clinicas/dados'
import { NOME_CONTA, type Conta } from '@/lib/financeiro-clinicas/regras'
import { BlocosSaldo, BTN_PRIMARIO, LABEL, Sucesso, erroDaResposta } from '@/components/financeiro-clinicas/ui'
import ExtratoConta from '@/components/financeiro-clinicas/ExtratoConta'
import AbaAluguel from '@/components/financeiro-clinicas/AbaAluguel'
import AbaFechamentos from '@/components/financeiro-clinicas/AbaFechamentos'
import ListaLancamentos from '@/components/financeiro-clinicas/ListaLancamentos'
import ModalRegistrarPagamento from '@/components/financeiro-clinicas/ModalRegistrarPagamento'
import {
  ABAS_CLINICA, TEXTO_SENTIDO, abaDaUrl, brl, controleDeRequisicoes, mesAnterior, nomeMes, periodoDoMes, proximoMes, situacaoDoLancamento,
  type AbaClinica,
} from '@/components/financeiro-clinicas/util'

const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

function AbaContaExames({ conta, dados, onRegistrar }: { conta: 'repasse' | 'comissao'; dados: ContaExtrato; onRegistrar: () => void }) {
  const s = dados.saldo
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        <div className="bg-gray-50 rounded-lg py-2"><p className={LABEL}>Total devido</p><p className="text-sm font-bold">{brl(s.devido)}</p></div>
        <div className="bg-gray-50 rounded-lg py-2"><p className={LABEL}>Já pago</p><p className="text-sm font-bold text-green-600">{brl(s.pago)}</p></div>
        <div className="bg-gray-50 rounded-lg py-2">
          <p className={LABEL}>Saldo</p>
          <p className={`text-sm font-bold ${s.saldo < 0 ? 'text-blue-600' : 'text-[#19202d]'}`}>
            {s.saldo < 0 ? `${brl(-s.saldo)} a mais` : brl(s.saldo)}
          </p>
        </div>
        <div className="bg-gray-50 rounded-lg py-2">
          <p className={LABEL}>Aguardando assinatura</p>
          <p className={`text-sm font-bold ${s.aguardando > 0 ? 'text-amber-700' : 'text-gray-300'}`}>{brl(s.aguardando)}</p>
        </div>
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={onRegistrar} className={`px-4 py-2 ${BTN_PRIMARIO}`}>Registrar pagamento</button>
        <p className="text-xs text-gray-500">
          {TEXTO_SENTIDO[conta]}. O pagamento abate os exames mais antigos primeiro e dá baixa neles automaticamente.
        </p>
      </div>
      <ExtratoConta extrato={dados.extrato} />
    </div>
  )
}

function FinanceiroClinicaConteudo() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const clinicaId = Number(params?.id)

  const [mes, setMes] = useState(() => hojeISO().slice(0, 7))
  const [dados, setDados] = useState<FinanceiroClinica | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const [aba, setAba] = useState<AbaClinica>(() => abaDaUrl(searchParams?.get('aba')))
  const [contaPagamento, setContaPagamento] = useState<Conta | null>(null)
  const [filtroConta, setFiltroConta] = useState<Conta | ''>('')
  // Trocar de mês rápido: só a resposta da carga mais nova vale
  const requisicoes = useRef(controleDeRequisicoes())

  const carregar = useCallback(async () => {
    const vale = requisicoes.current.iniciar()
    if (!Number.isInteger(clinicaId) || clinicaId <= 0) { setErro('Clínica inválida.'); setCarregando(false); return }
    const p = periodoDoMes(mes)
    setCarregando(true)
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/clinica/${clinicaId}?inicio=${p.inicio}&fim=${p.fim}`)
      if (!vale()) return
      if (res.status === 401) { router.push('/login'); return }
      if (!res.ok) {
        const msg = await erroDaResposta(res, 'Erro ao carregar')
        if (vale()) setErro(msg)
        return
      }
      const json = await res.json() as FinanceiroClinica
      if (!vale()) return
      setDados(json); setErro('')
    } catch {
      if (vale()) setErro('Erro de conexão ao carregar.')
    } finally {
      if (vale()) setCarregando(false)
    }
  }, [clinicaId, mes, router])

  useEffect(() => { carregar() }, [carregar])

  function aviso(msg: string) { setSucesso(msg); setTimeout(() => setSucesso(''), 6000) }
  function trocarAba(a: AbaClinica) {
    setAba(a)
    router.replace(`/admin/financeiro-clinicas/${clinicaId}?aba=${a}`, { scroll: false })
  }

  const hoje = dados?.hoje ?? hojeISO()
  const mesHoje = hoje.slice(0, 7)
  const temAluguel = !!dados?.contas.aluguel?.contratos.some(c => !c.removido_em)
  const aguardando = (dados?.lancamentos ?? []).filter(l => situacaoDoLancamento(l) === 'aguardando').length
  const lancamentos = (dados?.lancamentos ?? []).filter(l => !filtroConta || l.conta === filtroConta)

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="max-w-5xl mx-auto px-4 py-8 space-y-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <Link href="/admin/financeiro-clinicas" className="text-xs text-[#8a6e36] hover:underline font-semibold">← Financeiro das clínicas</Link>
            <h1 className="text-xl font-bold text-[#19202d] mt-1">{dados?.clinica.nome ?? (carregando ? 'Carregando...' : 'Clínica')}</h1>
            {aguardando > 0 && (
              <button onClick={() => trocarAba('comprovantes')} className="mt-1 text-[11px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                {aguardando} recibo{aguardando > 1 ? 's' : ''} aguardando assinatura
              </button>
            )}
          </div>
          {/* Mês do extrato */}
          <div className="flex items-center bg-white border border-gray-200 rounded-lg overflow-hidden">
            <button type="button" onClick={() => setMes(m => mesAnterior(m))} title="Mês anterior"
              className="px-2.5 py-2 text-sm text-gray-600 hover:bg-gray-50 transition">‹</button>
            <input type="month" value={mes} max={mesHoje} onChange={e => e.target.value && setMes(e.target.value)}
              aria-label="Mês do extrato" className="px-2 py-1.5 text-sm text-[#19202d] focus:outline-none border-x border-gray-100" />
            <button type="button" onClick={() => setMes(m => (m < mesHoje ? proximoMes(m) : m))} title="Próximo mês" disabled={mes >= mesHoje}
              className="px-2.5 py-2 text-sm text-gray-600 hover:bg-gray-50 transition disabled:opacity-30">›</button>
          </div>
        </div>

        <Sucesso>{sucesso}</Sucesso>
        {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

        {dados && (
          <>
            {/* Saldo de hoje, sempre visível */}
            <div className="space-y-1">
              <BlocosSaldo contas={{ repasse: dados.contas.repasse.saldo, comissao: dados.contas.comissao.saldo, aluguel: dados.contas.aluguel?.saldo ?? null }} />
              <p className="text-[11px] text-gray-400">Saldos de hoje. O extrato das abas mostra {nomeMes(mes)}.</p>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
              <div className="flex gap-1 border-b border-gray-100 px-3 overflow-x-auto">
                {ABAS_CLINICA.map(a => (
                  <button key={a.id} onClick={() => trocarAba(a.id)}
                    className={`px-3 py-3 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap transition ${
                      aba === a.id ? 'border-[#c4a35a] text-[#19202d]' : 'border-transparent text-gray-400 hover:text-[#19202d]'
                    }`}>
                    {a.rotulo}
                    {a.id === 'comprovantes' && aguardando > 0 && (
                      <span className="ml-1.5 bg-amber-500 text-white text-[10px] font-bold rounded-full px-1.5">{aguardando}</span>
                    )}
                  </button>
                ))}
              </div>

              <div className={`p-4 sm:p-5 ${carregando ? 'opacity-60' : ''}`}>
                {(aba === 'repasse' || aba === 'comissao') && (
                  <AbaContaExames conta={aba} dados={dados.contas[aba]} onRegistrar={() => setContaPagamento(aba)} />
                )}
                {aba === 'aluguel' && (
                  <AbaAluguel clinicaId={clinicaId} aluguel={dados.contas.aluguel} hoje={hoje}
                    onRegistrar={() => setContaPagamento('aluguel')}
                    onAtualizado={msg => { aviso(msg); carregar() }} />
                )}
                {aba === 'comprovantes' && (
                  <div className="space-y-3">
                    <div className="flex items-end gap-3 flex-wrap">
                      <div>
                        <label className={LABEL}>Conta</label>
                        <select value={filtroConta} onChange={e => setFiltroConta(e.target.value as Conta | '')}
                          className="border border-gray-200 rounded-lg px-3 py-2 text-sm">
                          <option value="">Todas</option>
                          <option value="repasse">{NOME_CONTA.repasse}</option>
                          <option value="comissao">{NOME_CONTA.comissao}</option>
                          {dados.contas.aluguel && <option value="aluguel">{NOME_CONTA.aluguel}</option>}
                        </select>
                      </div>
                      <button onClick={() => setContaPagamento(filtroConta || 'repasse')} className={`px-4 py-2 ${BTN_PRIMARIO}`}>
                        Registrar pagamento
                      </button>
                      <p className="text-[11px] text-gray-400 flex-1 min-w-[180px]">Todos os lançamentos da clínica, mais novos primeiro.</p>
                    </div>
                    <div className="border border-gray-100 rounded-xl overflow-hidden">
                      <ListaLancamentos itens={lancamentos} vazio="Nenhum lançamento registrado."
                        onAtualizado={msg => { aviso(msg); carregar() }} />
                    </div>
                  </div>
                )}
                {aba === 'fechamentos' && (
                  <AbaFechamentos clinicaId={clinicaId} fechamentos={dados.fechamentos} hoje={hoje}
                    onAtualizado={msg => { aviso(msg); carregar() }} />
                )}
              </div>
            </div>
          </>
        )}
        {!dados && carregando && <p className="text-center py-12 text-gray-400 text-sm">Carregando...</p>}
      </main>

      {contaPagamento && dados && (
        <ModalRegistrarPagamento
          clinicaId={clinicaId}
          clinicaNome={dados.clinica.nome}
          contaInicial={contaPagamento === 'aluguel' && !temAluguel ? 'repasse' : contaPagamento}
          temAluguel={temAluguel}
          abertos={{
            repasse:  dados.contas.repasse.saldo.saldo,
            comissao: dados.contas.comissao.saldo.saldo,
            aluguel:  dados.contas.aluguel?.saldo.saldo ?? 0,
          }}
          hoje={hoje}
          onClose={() => setContaPagamento(null)}
          onSalvo={msg => { aviso(msg); carregar() }}
        />
      )}
    </div>
  )
}

export default function FinanceiroClinicaPage() {
  return (
    <Suspense fallback={<p className="text-center py-12 text-gray-400 text-sm">Carregando...</p>}>
      <FinanceiroClinicaConteudo />
    </Suspense>
  )
}
