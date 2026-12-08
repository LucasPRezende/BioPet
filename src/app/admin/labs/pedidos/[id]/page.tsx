'use client'

import { useState, useEffect, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { TUBOS, type TipoTubo } from '@/lib/lab-tubos'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface PedidoItem {
  id:               number
  laboratorio_id:   number
  codigo:           string | null
  nome:             string
  prazo_dias_uteis: number | null
  custo_snapshot:   number
  preco_snapshot:   number
  lucro:            number
  lab_laboratorios: { nome: string } | null
}

interface Pedido {
  id:               number
  origem:           'admin' | 'clinica' | 'vet'
  tipo_cobranca:    string
  forma_cobranca:   'na_hora' | 'fatura'
  status:           string
  status_pagamento: string
  valor_total:      number
  custo_total:      number
  lucro:            number
  forma_pagamento:  string | null
  pago_em:          string | null
  fatura_id:        number | null
  enviado_em:       string | null
  concluido_em:     string | null
  cancelado_em:     string | null
  observacoes:      string | null
  criado_em:        string
  tutores:          { nome: string | null; telefone: string | null } | null
  pets:             { nome: string | null; especie: string | null } | null
  clinicas:         { nome: string | null } | null
  veterinarios:     { nome: string | null } | null
  fatura:           { id: number; status: string; vencimento: string } | null
  itens:            PedidoItem[]
  tubos:            Recipiente[]
  resumo_tubos:     string
  erro_tubos:       string | null
  cobranca:         Cobranca
}

interface Recipiente {
  laboratorio_id: number
  lab_nome:       string
  tubo:           TipoTubo | null
  amostra:        string | null
  exames:         string[]
  conferir:       boolean
}

interface Cobranca {
  disponivel:   boolean
  pode_cobrar:  boolean
  motivo:       string | null
  destinatario: { tipo: 'tutor' | 'clinica' | 'vet'; nome: string; telefone: string } | null
  link:         string | null
  pago_pelo_mp: boolean
  enviada_em:   string | null
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtDataHora(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}
function fmtData(s: string) {
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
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
const FATURA_LABEL: Record<string, string> = { aberta: 'Aberta', paga: 'Paga', cancelada: 'Cancelada' }

// Mesma lista de FORMAS_PAGAMENTO (src/lib/lab-financeiro.ts).
const FORMAS: { v: string; label: string }[] = [
  { v: 'pix', label: 'Pix' },
  { v: 'dinheiro', label: 'Dinheiro' },
  { v: 'cartao_credito', label: 'Cartão de crédito' },
  { v: 'cartao_debito', label: 'Cartão de débito' },
  { v: 'transferencia', label: 'Transferência' },
  { v: 'boleto', label: 'Boleto' },
]
const formaLabel = (v: string | null) => FORMAS.find(f => f.v === v)?.label ?? v ?? '—'

// Próximos passos do ciclo (espelha transicaoValida; o backend é quem decide).
const AVANCOS: Record<string, { status: string; label: string }[]> = {
  confirmado:      [{ status: 'coleta_agendada', label: 'Coleta agendada' }, { status: 'coletado', label: 'Coletado' }],
  coleta_agendada: [{ status: 'coletado', label: 'Coletado' }],
  coletado:        [{ status: 'enviado', label: 'Enviado ao lab' }],
  enviado:         [{ status: 'concluido', label: 'Resultado recebido' }],
}
const PODE_CANCELAR_STATUS = ['confirmado', 'coleta_agendada', 'coletado']

// "da clínica X" / "do vet Y" / "do responsável" (já com a preposição).
function doPagador(p: Pedido) {
  if (p.origem === 'clinica') return `da clínica ${p.clinicas?.nome ?? ''}`.trim()
  if (p.origem === 'vet') return `do vet ${p.veterinarios?.nome ?? ''}`.trim()
  return 'do responsável'
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function PedidoLabDetalhePage() {
  const params = useParams()
  const id = Number(params.id)

  const [pedido,  setPedido]  = useState<Pedido | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro,    setErro]    = useState('')
  const [acao,    setAcao]    = useState(false)
  const [forma,   setForma]   = useState('pix')
  const [observacoes, setObservacoes] = useState('')
  const [salvandoObs, setSalvandoObs] = useState(false)
  const [obsSalva,    setObsSalva]    = useState(false)
  const [cobrando,    setCobrando]    = useState(false)
  const [avisoCobranca, setAvisoCobranca] = useState('')
  const [mensagemManual, setMensagemManual] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/labs/pedidos/${id}`)
      const d = await res.json()
      if (!res.ok) { setErro(d.error ?? 'Erro ao carregar pedido.'); return }
      setPedido(d)
      setObservacoes(d.observacoes ?? '')
    } catch {
      setErro('Erro ao carregar pedido.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { carregar() }, [carregar])

  async function chamar(url: string, method: string, body?: unknown) {
    setAcao(true); setErro('')
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) setErro(d.error ?? 'Não foi possível concluir a ação.')
      await carregar()
    } catch {
      setErro('Não foi possível concluir a ação.')
    } finally {
      setAcao(false)
    }
  }

  const mudarStatus = (status: string) => chamar(`/api/labs/pedidos/${id}`, 'PATCH', { status })

  function cancelar() {
    if (!confirm('Cancelar este pedido? Ele deixa de contar em valor, custo e lucro.')) return
    mudarStatus('cancelado')
  }

  const marcarPago = () => chamar(`/api/labs/pedidos/${id}/pagamento`, 'POST', { forma_pagamento: forma })

  function desfazerPagamento() {
    if (!confirm('Desfazer o pagamento? O pedido volta a ficar pendente.')) return
    chamar(`/api/labs/pedidos/${id}/pagamento`, 'DELETE')
  }

  async function cobrarWhatsApp() {
    if (!pedido) return
    const dest = pedido.cobranca.destinatario
    const jaEnviada = !!pedido.cobranca.enviada_em
    if (!confirm(`${jaEnviada ? 'Reenviar' : 'Enviar'} a cobrança de ${brl(pedido.valor_total)} pelo WhatsApp para ${dest?.nome ?? 'o pagador'}?`)) return
    setCobrando(true); setErro(''); setAvisoCobranca(''); setMensagemManual(null)
    try {
      const res = await fetch(`/api/labs/pedidos/${id}/cobranca`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErro(d.error ?? 'Não foi possível enviar a cobrança.')
        if (d.mensagem) setMensagemManual(d.mensagem)
      } else {
        setAvisoCobranca(`Cobrança enviada para ${d.destinatario?.nome ?? 'o pagador'}. A baixa é automática quando pagarem.`)
      }
      await carregar()
    } catch {
      setErro('Não foi possível enviar a cobrança.')
    } finally {
      setCobrando(false)
    }
  }

  async function salvarObservacoes() {
    setSalvandoObs(true); setObsSalva(false); setErro('')
    const res = await fetch(`/api/labs/pedidos/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ observacoes }),
    })
    if (res.ok) setObsSalva(true)
    else setErro((await res.json().catch(() => ({}))).error ?? 'Erro ao salvar observações.')
    setSalvandoObs(false)
  }

  if (loading && !pedido) return <div className="p-8 text-sm text-gray-400">Carregando...</div>
  if (!pedido) return <div className="p-8 text-sm text-red-600">{erro || 'Pedido não encontrado.'}</div>

  const porLab = new Map<string, PedidoItem[]>()
  for (const item of pedido.itens) {
    const nome = item.lab_laboratorios?.nome ?? '?'
    porLab.set(nome, [...(porLab.get(nome) ?? []), item])
  }

  const avancos = AVANCOS[pedido.status] ?? []
  const cancelado = pedido.status === 'cancelado'

  return (
    <main className="max-w-5xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-[#19202d]">Pedido #{pedido.id}</h1>
            <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full ${STATUS_COR[pedido.status] ?? 'bg-gray-100 text-gray-500'}`}>
              {STATUS_LABEL[pedido.status] ?? pedido.status}
            </span>
          </div>
          <p className="text-sm text-gray-400">Criado em {fmtDataHora(pedido.criado_em)}</p>
        </div>
        <Link href="/admin/labs/pedidos" className="text-sm text-gray-400 hover:text-[#19202d] transition">← Voltar</Link>
      </div>

      {erro && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">{erro}</p>}

      <div className="grid gap-6 md:grid-cols-3">
        <div className="md:col-span-2 space-y-6">
          {/* Itens */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Exames</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-wide border-b border-gray-100">
                    <th className="text-left py-2 pr-2">Exame</th>
                    <th className="text-center py-2 px-2">Prazo</th>
                    <th className="text-right py-2 px-2">Custo</th>
                    <th className="text-right py-2 px-2">Preço</th>
                    <th className="text-right py-2 pl-2">Lucro</th>
                  </tr>
                </thead>
                {Array.from(porLab.entries()).map(([labNome, itens]) => (
                  <tbody key={labNome}>
                    <tr><td colSpan={5} className="pt-3 pb-1 text-xs font-bold text-[#8a6e36]">{labNome}</td></tr>
                    {itens.map(item => (
                      <tr key={item.id} className="border-b border-gray-50 last:border-0">
                        <td className="py-1.5 pr-2">
                          <p className="text-[#19202d] font-medium">{item.nome}</p>
                          {item.codigo && <p className="text-[11px] text-gray-400">{item.codigo}</p>}
                        </td>
                        <td className="py-1.5 px-2 text-center text-gray-500 whitespace-nowrap">
                          {item.prazo_dias_uteis !== null ? `${item.prazo_dias_uteis}d úteis` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-gray-500 whitespace-nowrap">{brl(item.custo_snapshot)}</td>
                        <td className="py-1.5 px-2 text-right text-[#19202d] font-medium whitespace-nowrap">{brl(item.preco_snapshot)}</td>
                        <td className="py-1.5 pl-2 text-right text-[#8a6e36] font-semibold whitespace-nowrap">{brl(item.lucro)}</td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <div className="border-t border-gray-100 mt-3 pt-3 space-y-1">
              <div className="flex items-center justify-between font-bold text-[#19202d]">
                <span>Total ({pedido.tipo_cobranca === 'parceiro' ? 'preço parceiro' : 'preço cliente'})</span>
                <span>{brl(pedido.valor_total)}</span>
              </div>
              <div className="flex items-center justify-between text-sm text-gray-500">
                <span>Custo dos labs</span>
                <span>{brl(pedido.custo_total)}</span>
              </div>
              <div className="flex items-center justify-between text-sm font-semibold text-[#8a6e36]">
                <span>Lucro</span>
                <span>{brl(pedido.lucro)}</span>
              </div>
            </div>
          </div>

          {/* Tubos de coleta */}
          {!cancelado && (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Tubos de coleta (sugestão)</p>
                  {pedido.resumo_tubos && <p className="text-xs text-gray-500 mt-0.5">{pedido.resumo_tubos}</p>}
                </div>
                {pedido.tubos.length > 0 && (
                  <a href={`/api/labs/pedidos/${pedido.id}/etiquetas`} target="_blank" rel="noopener noreferrer"
                    className="bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-4 py-2 rounded-lg text-sm transition">
                    Imprimir etiquetas (10x15)
                  </a>
                )}
              </div>
              {pedido.erro_tubos && <p className="text-xs text-red-600 mb-2">Não deu para montar os tubos: {pedido.erro_tubos}</p>}
              {Array.from(new Set(pedido.tubos.map(r => r.lab_nome))).map(lab => (
                <div key={lab} className="mb-3 last:mb-0">
                  <p className="text-xs font-bold text-[#8a6e36] mb-1.5">Vai para {lab}</p>
                  <div className="space-y-1.5">
                    {pedido.tubos.filter(r => r.lab_nome === lab).map((r, i) => (
                      <div key={i} className="flex items-start gap-2 text-sm border border-gray-100 rounded-lg px-3 py-2">
                        <span className="mt-1 h-3 w-3 rounded-full shrink-0" style={{ background: r.tubo ? TUBOS[r.tubo].cor : '#d1d5db' }} />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[#19202d]">
                            {r.tubo ? TUBOS[r.tubo].rotulo : 'Tubo a definir'}
                            {r.amostra && <span className="ml-2 text-[11px] font-bold border border-gray-300 rounded px-1.5 py-0.5">Amostra {r.amostra}</span>}
                          </p>
                          <p className="text-xs text-gray-500">{r.exames.join(' · ')}</p>
                        </div>
                        {r.conferir && (
                          <span title="Tubo deduzido pela categoria do exame (ou sem pista). Confira e, se precisar, corrija no catálogo."
                            className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 whitespace-nowrap">
                            Conferir
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-gray-400 mt-3">
                O sistema deduz o tubo pelo nome e pela categoria do exame. Exame de labs diferentes nunca divide tubo. Para corrigir um exame, edite o tubo no Catálogo.
              </p>
            </div>
          )}

          {/* Andamento */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Andamento</p>
            {avancos.length === 0 && !PODE_CANCELAR_STATUS.includes(pedido.status) ? (
              <p className="text-sm text-gray-400">
                {cancelado ? 'Pedido cancelado.' : pedido.status === 'concluido' ? 'Pedido concluído.' : 'Sem ações disponíveis.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {avancos.map(a => (
                  <button key={a.status} type="button" onClick={() => mudarStatus(a.status)} disabled={acao}
                    className="bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-4 py-2 rounded-lg text-sm transition disabled:opacity-40">
                    {a.label}
                  </button>
                ))}
                {PODE_CANCELAR_STATUS.includes(pedido.status) && (
                  <button type="button" onClick={cancelar} disabled={acao}
                    className="border border-red-200 text-red-600 hover:bg-red-50 font-semibold px-4 py-2 rounded-lg text-sm transition disabled:opacity-40">
                    Cancelar pedido
                  </button>
                )}
              </div>
            )}
            <div className="mt-3 text-[11px] text-gray-400 space-y-0.5">
              {pedido.enviado_em && <p>Enviado ao lab em {fmtDataHora(pedido.enviado_em)}</p>}
              {pedido.concluido_em && <p>Resultado recebido em {fmtDataHora(pedido.concluido_em)}</p>}
              {pedido.cancelado_em && <p>Cancelado em {fmtDataHora(pedido.cancelado_em)}</p>}
            </div>
          </div>

          {/* Observações */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Observações</p>
            <textarea value={observacoes} onChange={e => { setObservacoes(e.target.value); setObsSalva(false) }} rows={3}
              className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]" />
            <div className="flex items-center justify-end gap-3 mt-2">
              {obsSalva && <span className="text-xs text-green-600">Salvo.</span>}
              <button type="button" onClick={salvarObservacoes} disabled={salvandoObs}
                className="text-xs font-semibold text-[#8a6e36] hover:text-[#6f5729] transition disabled:opacity-40">
                {salvandoObs ? 'Salvando...' : 'Salvar observações'}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {/* Paciente */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-2">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Paciente</p>
            <p className="text-sm font-semibold text-[#19202d]">{pedido.pets?.nome ?? '—'}
              {pedido.pets?.especie && <span className="text-xs text-gray-400 font-normal ml-1">({pedido.pets.especie})</span>}
            </p>
            <p className="text-sm text-gray-600">{pedido.tutores?.nome ?? '—'}</p>
            {pedido.tutores?.telefone && <p className="text-xs text-gray-400">{pedido.tutores.telefone}</p>}
            <p className="text-xs text-gray-500 pt-1 border-t border-gray-50">
              Origem: {pedido.origem === 'clinica' ? `Clínica ${pedido.clinicas?.nome ?? ''}` : pedido.origem === 'vet' ? `Vet ${pedido.veterinarios?.nome ?? ''}` : 'Tutor (direto)'}
            </p>
          </div>

          {/* Pagamento */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Pagamento</p>
              <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full ${PAG_COR[pedido.status_pagamento] ?? 'bg-gray-100 text-gray-500'}`}>
                {PAG_LABEL[pedido.status_pagamento] ?? pedido.status_pagamento}
              </span>
            </div>

            {pedido.forma_cobranca === 'fatura' ? (
              pedido.fatura ? (
                <div className="text-sm">
                  <Link href={`/admin/labs/faturas/${pedido.fatura.id}`} className="font-semibold text-[#8a6e36] hover:underline">
                    Fatura #{pedido.fatura.id}
                  </Link>
                  <p className="text-xs text-gray-500 mt-1">
                    {FATURA_LABEL[pedido.fatura.status] ?? pedido.fatura.status} · vence em {fmtData(pedido.fatura.vencimento)}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-gray-600">
                  {cancelado ? 'Pedido cancelado — fora da cobrança.' : `Entra na fatura ${doPagador(pedido)}.`}
                </p>
              )
            ) : pedido.status_pagamento === 'pago' ? (
              <div className="space-y-2">
                <p className="text-sm text-gray-600">
                  Pago por {formaLabel(pedido.forma_pagamento)}
                  {pedido.pago_em && <span className="text-xs text-gray-400"> em {fmtDataHora(pedido.pago_em)}</span>}
                </p>
                {pedido.cobranca.pago_pelo_mp ? (
                  <p className="text-xs text-gray-400">Pago pelo link do Mercado Pago. Estorno, só pelo painel do Mercado Pago.</p>
                ) : (
                  <button type="button" onClick={desfazerPagamento} disabled={acao}
                    className="text-xs font-semibold text-red-500 hover:text-red-700 transition disabled:opacity-40">
                    Desfazer pagamento
                  </button>
                )}
              </div>
            ) : cancelado ? (
              <p className="text-sm text-gray-400">Pedido cancelado.</p>
            ) : pedido.status_pagamento === 'pendente' ? (
              <div className="space-y-2">
                <p className="text-xs text-gray-500">Paga na hora — {brl(pedido.valor_total)}, cobrado {doPagador(pedido)}.</p>

                <div className="rounded-lg border border-green-100 bg-green-50/50 p-3 space-y-2">
                  <p className="text-xs font-semibold text-green-800">Cobrar pelo WhatsApp</p>
                  {!pedido.cobranca.disponivel ? (
                    <p className="text-xs text-gray-500">Disponível depois que a migration v60 rodar no banco.</p>
                  ) : pedido.cobranca.destinatario ? (
                    <p className="text-xs text-gray-600">
                      Para {pedido.cobranca.destinatario.nome} ({pedido.cobranca.destinatario.telefone}), com link do Mercado Pago (PIX ou cartão). A baixa é automática.
                    </p>
                  ) : (
                    <p className="text-xs text-amber-700">{pedido.cobranca.motivo}</p>
                  )}
                  {pedido.cobranca.enviada_em && (
                    <p className="text-[11px] text-gray-500">Enviada em {fmtDataHora(pedido.cobranca.enviada_em)}</p>
                  )}
                  {pedido.cobranca.disponivel && pedido.cobranca.pode_cobrar && (
                    <button type="button" onClick={cobrarWhatsApp} disabled={cobrando || acao}
                      className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-2 rounded-lg text-sm transition disabled:opacity-40">
                      {cobrando ? 'Enviando...' : pedido.cobranca.enviada_em ? 'Reenviar cobrança' : 'Enviar cobrança'}
                    </button>
                  )}
                  {pedido.cobranca.link && (
                    <button type="button" onClick={() => { navigator.clipboard.writeText(pedido.cobranca.link ?? ''); setAvisoCobranca('Link copiado.') }}
                      className="text-[11px] font-semibold text-green-800 hover:underline">
                      Copiar link de pagamento
                    </button>
                  )}
                  {avisoCobranca && <p className="text-[11px] text-green-700">{avisoCobranca}</p>}
                  {mensagemManual && (
                    <textarea readOnly value={mensagemManual} rows={6}
                      className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-[11px] bg-white" />
                  )}
                </div>

                <p className="text-[11px] text-gray-400 pt-1">Ou, se pagou no balcão:</p>
                <select value={forma} onChange={e => setForma(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8a6e36]">
                  {FORMAS.map(f => <option key={f.v} value={f.v}>{f.label}</option>)}
                </select>
                <button type="button" onClick={marcarPago} disabled={acao}
                  className="w-full bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-40">
                  Marcar pago
                </button>
              </div>
            ) : (
              <p className="text-sm text-gray-400">Situação de pagamento antiga: {pedido.status_pagamento}.</p>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
