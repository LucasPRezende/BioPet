'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { TabelaRelatorio, CardTotal } from '@/components/RelatorioRepasseTabela'

interface AgClinica {
  id:                          number
  tipo_exame:                  string
  exame_detalhe:               string
  data_hora:                   string
  valor:                       number | null
  status_pagamento:            string
  pet_nome:                    string
  tutor_nome:                  string
  pagamento_responsavel:       string | null
  repasse_confirmado:          boolean
  repasse_em:                  string | null
  comissao_clinica:            boolean
  comissao_valor:              number
  comissao_exame:              string
  comissao_clinica_confirmada: boolean
  comissao_clinica_em:         string | null
}

interface ClinicaRow {
  clinica_id:        number
  clinica_nome:      string
  total:             number
  total_valor:       number
  a_receber:         number
  recebido:          number
  repasse_pendente:  number
  pendente_mp:       number
  comissao_pendente: number
  comissao_paga:     number
  agendamentos:      AgClinica[]
}

function formatBRL(n: number | null | undefined) {
  return Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(dt: string) {
  return new Date(dt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

// Só o primeiro nome — a coluna Tutor é só pra identificar o tutor de relance,
// o relatório precisa é imprimir sem cortar as outras colunas.
function primeiroNome(nome: string) {
  return nome.split(' ')[0] || nome
}

function saldoInfo(saldo: number) {
  if (Math.abs(saldo) < 0.005) return { texto: 'Quitado — nada em aberto', valor: 0, cor: 'gray' as const }
  if (saldo > 0) return { texto: 'Clínica deve à BioPet', valor: saldo, cor: 'indigo' as const }
  return { texto: 'BioPet deve à clínica', valor: -saldo, cor: 'amber' as const }
}

function examesRepasse(c: ClinicaRow) {
  return c.agendamentos.filter(ag => ag.pagamento_responsavel === 'clinica')
}

function examesComissao(c: ClinicaRow) {
  return c.agendamentos.filter(ag => ag.comissao_clinica)
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function isFullMonth(inicio: string, fim: string) {
  const i = new Date(`${inicio}T12:00:00`)
  const f = new Date(`${fim}T12:00:00`)
  if (i.getFullYear() !== f.getFullYear() || i.getMonth() !== f.getMonth()) return false
  if (i.getDate() !== 1) return false
  const lastDay = new Date(i.getFullYear(), i.getMonth() + 1, 0).getDate()
  return f.getDate() === lastDay
}

function RelatorioRepasseContent() {
  const searchParams = useSearchParams()
  const router = useRouter()

  const hoje = new Date()
  const mesParam = searchParams.get('mes')
  const anoParam = searchParams.get('ano')
  const refAno = anoParam ? Number(anoParam) : hoje.getFullYear()
  const refMes = mesParam ? Number(mesParam) - 1 : hoje.getMonth()
  const inicioDefault = new Date(refAno, refMes, 1).toLocaleDateString('en-CA')
  const fimDefault = new Date(refAno, refMes + 1, 0).toLocaleDateString('en-CA')

  const inicio = searchParams.get('inicio') ?? inicioDefault
  const fim = searchParams.get('fim') ?? fimDefault
  const mesInputValue = inicio.slice(0, 7)

  function mudarMes(anoMes: string) {
    if (!/^\d{4}-\d{2}$/.test(anoMes)) return
    const [a, m] = anoMes.split('-').map(Number)
    const novoInicio = new Date(a, m - 1, 1).toLocaleDateString('en-CA')
    const novoFim = new Date(a, m, 0).toLocaleDateString('en-CA')
    const params = new URLSearchParams()
    params.set('inicio', novoInicio)
    params.set('fim', novoFim)
    if (selecionada !== 'todas') params.set('clinica', selecionada)
    router.replace(`/admin/relatorio/repasse?${params.toString()}`)
  }

  function deslocarMes(delta: number) {
    const base = new Date(`${inicio.slice(0, 7)}-15T12:00:00`)
    base.setMonth(base.getMonth() + delta)
    const ym = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`
    mudarMes(ym)
  }

  const [clinicas, setClinicas] = useState<ClinicaRow[]>([])
  const [loading, setLoading] = useState(true)
  const [selecionada, setSelecionada] = useState<string>(searchParams.get('clinica') ?? 'todas')

  useEffect(() => {
    setLoading(true)
    fetch(`/api/admin/relatorio/clinicas?inicio=${inicio}&fim=${fim}`)
      .then(r => (r.status === 401 || r.status === 403) ? (router.push('/login'), null) : r.json())
      .then(d => setClinicas(d?.clinicas ?? []))
      .finally(() => setLoading(false))
  }, [inicio, fim, router])

  const periodoLabel = isFullMonth(inicio, fim)
    ? capitalize(new Date(`${inicio}T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))
    : inicio === fim
      ? new Date(`${inicio}T12:00:00`).toLocaleDateString('pt-BR')
      : `${new Date(`${inicio}T12:00:00`).toLocaleDateString('pt-BR')} — ${new Date(`${fim}T12:00:00`).toLocaleDateString('pt-BR')}`

  const clinicasFiltradas = (selecionada === 'todas'
    ? clinicas
    : clinicas.filter(c => String(c.clinica_id) === selecionada)
  ).filter(c => examesRepasse(c).length > 0 || examesComissao(c).length > 0)

  const totalExames = clinicasFiltradas.reduce((s, c) => s + examesRepasse(c).length, 0)
  const valorTotal  = clinicasFiltradas.reduce((s, c) => s + examesRepasse(c).reduce((ss, ag) => ss + (ag.valor ?? 0), 0), 0)
  const jaRepassado = clinicasFiltradas.reduce((s, c) => s + examesRepasse(c).filter(ag => ag.repasse_confirmado).reduce((ss, ag) => ss + (ag.valor ?? 0), 0), 0)
  const pendente    = clinicasFiltradas.reduce((s, c) => s + examesRepasse(c).filter(ag => !ag.repasse_confirmado).reduce((ss, ag) => ss + (ag.valor ?? 0), 0), 0)

  const totalComissaoExames = clinicasFiltradas.reduce((s, c) => s + examesComissao(c).length, 0)
  const comissaoPaga        = clinicasFiltradas.reduce((s, c) => s + examesComissao(c).filter(ag => ag.comissao_clinica_confirmada).reduce((ss, ag) => ss + ag.comissao_valor, 0), 0)
  const comissaoPendente    = clinicasFiltradas.reduce((s, c) => s + examesComissao(c).filter(ag => !ag.comissao_clinica_confirmada).reduce((ss, ag) => ss + ag.comissao_valor, 0), 0)

  // Saldo = o que falta acertar agora: repasse pendente (clínica deve à BioPet)
  // menos comissão a pagar (BioPet deve à clínica). Não entra o que já foi
  // repassado/pago — só o que ainda está em aberto.
  const saldoGeral = pendente - comissaoPendente

  const geradoEm = new Date().toLocaleString('pt-BR')
  const clinicaSelecionadaNome = selecionada !== 'todas'
    ? clinicas.find(c => String(c.clinica_id) === selecionada)?.clinica_nome
    : undefined

  return (
    <div className="min-h-screen bg-gray-50 py-6 px-4 print:bg-white print:p-0">
      <style>{'@media print { @page { margin: 10mm; size: A4; } }'}</style>
      <div className="max-w-3xl mx-auto space-y-4 print:max-w-none print:space-y-0">

        {/* Controles — ocultos na impressão */}
        <div className="flex items-center justify-between gap-3 flex-wrap print:hidden">
          <button
            onClick={() => router.push('/admin/dashboard')}
            className="px-4 py-2 bg-white border rounded-lg text-sm font-semibold text-[#19202d] hover:bg-gray-50 transition"
          >
            ← Voltar ao Dashboard
          </button>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center bg-white border rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => deslocarMes(-1)}
                title="Mês anterior"
                className="px-2.5 py-2 text-sm text-gray-600 hover:bg-gray-50 transition"
              >
                ‹
              </button>
              <input
                type="month"
                value={mesInputValue}
                onChange={e => mudarMes(e.target.value)}
                aria-label="Mês de referência"
                className="px-2 py-1.5 text-sm text-[#19202d] focus:outline-none border-x border-gray-100"
              />
              <button
                type="button"
                onClick={() => deslocarMes(1)}
                title="Próximo mês"
                className="px-2.5 py-2 text-sm text-gray-600 hover:bg-gray-50 transition"
              >
                ›
              </button>
            </div>
            <select
              value={selecionada}
              onChange={e => setSelecionada(e.target.value)}
              className="border rounded-lg px-3 py-2 text-sm bg-white text-[#19202d]"
            >
              <option value="todas">Todas as clínicas</option>
              {clinicas.map(c => (
                <option key={c.clinica_id} value={String(c.clinica_id)}>{c.clinica_nome}</option>
              ))}
            </select>
            <button
              onClick={() => window.print()}
              className="px-4 py-2 bg-[#19202d] text-white rounded-lg text-sm font-semibold hover:bg-[#232d3f] transition"
            >
              🖨️ Imprimir / Salvar PDF
            </button>
            {/* Pagamentos de repasse/comissão agora ficam no Financeiro da clínica */}
            <Link
              href={selecionada === 'todas' ? '/admin/financeiro-clinicas' : `/admin/financeiro-clinicas/${selecionada}`}
              className="text-xs text-[#8a6e36] hover:underline font-semibold print:hidden"
            >
              Abrir financeiro da clínica →
            </Link>
          </div>
        </div>

        {loading ? (
          <div className="text-center py-16 text-gray-400 print:hidden">Carregando...</div>
        ) : (
          <div data-folha className="bg-white rounded-2xl shadow-2xl print:shadow-none print:rounded-none overflow-hidden print:overflow-visible">
            <div className="h-1.5 bg-gold-stripe" />
            <div className="p-8 print:px-0 print:pb-0">

              {/* Cabeçalho */}
              <div className="flex items-start justify-between border-b-2 border-[#19202d] pb-4 mb-6 flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  <img src="/logo.png" alt="BioPet" className="w-10 h-10 object-contain" />
                  <div>
                    <p className="font-extrabold text-[#19202d] text-lg leading-tight">BioPet Medicina Veterinária</p>
                    <p className="text-gray-500 text-sm">
                      Relatório de repasse — clínicas parceiras{clinicaSelecionadaNome ? ` · ${clinicaSelecionadaNome}` : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400 uppercase tracking-wide">Período de referência</p>
                  <p className="font-bold text-[#19202d]">{periodoLabel}</p>
                </div>
              </div>

              {/* Saldo geral — quem deve a quem, considerando só o que está em aberto */}
              {(pendente > 0 || comissaoPendente > 0) && (() => {
                const s = saldoInfo(saldoGeral)
                const cores = {
                  gray:   'bg-gray-50 border-gray-200 text-gray-500',
                  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-700',
                  amber:  'bg-amber-50 border-amber-200 text-amber-700',
                }[s.cor]
                return (
                  <div className={`rounded-lg border px-3 py-2 mb-6 flex items-center justify-between flex-wrap gap-2 ${cores}`}>
                    <p className="text-[10px] font-bold uppercase tracking-wide">Saldo geral do período</p>
                    <p className="text-sm font-bold">
                      {s.texto}{s.valor > 0 ? ` — ${formatBRL(s.valor)}` : ''}
                    </p>
                  </div>
                )
              })()}

              {/* Cards de totais */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <CardTotal rotulo="Total de exames" valor={String(totalExames)} tom="gray" />
                <CardTotal rotulo="Valor total" valor={formatBRL(valorTotal)} tom="gray" />
                <CardTotal rotulo="Já repassado" valor={formatBRL(jaRepassado)} tom="green" />
                <CardTotal rotulo="Pendente" valor={formatBRL(pendente)} tom="indigo" />
              </div>

              {/* Cards de totais — comissão de teste rápido (BioPet recebeu direto) */}
              {totalComissaoExames > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
                  <CardTotal rotulo="Exames com comissão" valor={String(totalComissaoExames)} tom="gray" />
                  <CardTotal rotulo="Comissão paga" valor={formatBRL(comissaoPaga)} tom="green" />
                  <CardTotal rotulo="Comissão a pagar" valor={formatBRL(comissaoPendente)} tom="amber" />
                </div>
              )}

              {/* Seções por clínica */}
              {clinicasFiltradas.length === 0 && (
                <p className="text-center text-gray-400 py-10">Nenhum exame de repasse ou comissão no período selecionado.</p>
              )}
              <div className="space-y-5">
                {clinicasFiltradas.map(c => {
                  const exames = examesRepasse(c).slice().sort((a, b) => new Date(a.data_hora).getTime() - new Date(b.data_hora).getTime())
                  const repassadoC = exames.filter(ag => ag.repasse_confirmado).reduce((s, ag) => s + (ag.valor ?? 0), 0)
                  const pendenteC  = exames.filter(ag => !ag.repasse_confirmado).reduce((s, ag) => s + (ag.valor ?? 0), 0)
                  const comissaoExames = examesComissao(c).slice().sort((a, b) => new Date(a.data_hora).getTime() - new Date(b.data_hora).getTime())
                  const comissaoPagaC     = comissaoExames.filter(ag => ag.comissao_clinica_confirmada).reduce((s, ag) => s + ag.comissao_valor, 0)
                  const comissaoPendenteC = comissaoExames.filter(ag => !ag.comissao_clinica_confirmada).reduce((s, ag) => s + ag.comissao_valor, 0)
                  const saldoC = saldoInfo(pendenteC - comissaoPendenteC)
                  return (
                    <div key={c.clinica_id} className="break-inside-avoid space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <p className="font-extrabold text-[#19202d]">{c.clinica_nome}</p>
                        {(pendenteC > 0 || comissaoPendenteC > 0) && (
                          <p className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                            saldoC.cor === 'gray' ? 'bg-gray-50 text-gray-500 border-gray-200'
                            : saldoC.cor === 'indigo' ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            {saldoC.texto}{saldoC.valor > 0 ? ` — ${formatBRL(saldoC.valor)}` : ''}
                          </p>
                        )}
                      </div>
                      {exames.length > 0 && (
                        <div>
                          <div className="bg-[#19202d] text-white px-4 py-2.5 rounded-t-lg flex items-center justify-between flex-wrap gap-1">
                            <p className="font-bold text-sm">Repasse</p>
                            <p className="text-xs text-gray-300">
                              {exames.length} exame{exames.length !== 1 ? 's' : ''} · repassado {formatBRL(repassadoC)} · pendente {formatBRL(pendenteC)}
                            </p>
                          </div>
                          <TabelaRelatorio
                            colunaValor="Valor"
                            linhas={exames.map(ag => ({
                              id:     ag.id,
                              data:   formatDate(ag.data_hora),
                              pet:    ag.pet_nome,
                              tutor:  primeiroNome(ag.tutor_nome),
                              exame:  ag.exame_detalhe,
                              valor:  formatBRL(ag.valor ?? 0),
                              status: ag.repasse_confirmado ? 'Repassado' : 'Pendente',
                              statusClasse: ag.repasse_confirmado ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-indigo-50 text-indigo-700 border border-indigo-200',
                            }))}
                          />
                        </div>
                      )}

                      {comissaoExames.length > 0 && (
                        <div>
                          <div className="bg-[#19202d] text-white px-4 py-2.5 rounded-t-lg flex items-center justify-between flex-wrap gap-1">
                            <p className="font-bold text-sm">Comissão (BioPet recebeu direto)</p>
                            <p className="text-xs text-gray-300">
                              {comissaoExames.length} exame{comissaoExames.length !== 1 ? 's' : ''} · pago {formatBRL(comissaoPagaC)} · a pagar {formatBRL(comissaoPendenteC)}
                            </p>
                          </div>
                          <TabelaRelatorio
                            colunaValor="Comissão"
                            linhas={comissaoExames.map(ag => ({
                              id:     ag.id,
                              data:   formatDate(ag.data_hora),
                              pet:    ag.pet_nome,
                              tutor:  primeiroNome(ag.tutor_nome),
                              exame:  ag.comissao_exame,
                              valor:  formatBRL(ag.comissao_valor),
                              status: ag.comissao_clinica_confirmada ? 'Pago' : 'A pagar',
                              statusClasse: ag.comissao_clinica_confirmada ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-amber-50 text-amber-700 border border-amber-200',
                            }))}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <p className="text-xs text-gray-400 mt-8 pt-4 border-t">
                Relatório gerado em {geradoEm} · BioPet Medicina Veterinária
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function RelatorioRepassePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-50" />}>
      <RelatorioRepasseContent />
    </Suspense>
  )
}
