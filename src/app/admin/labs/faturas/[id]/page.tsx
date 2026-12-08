'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { FORMAS_PAGAMENTO, dataSP } from '@/lib/lab-financeiro'

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface Fatura {
  id:              number
  clinica_id:      number | null
  vet_id:          number | null
  vencimento:      string
  valor_total:     number
  status:          'aberta' | 'paga' | 'cancelada'
  cancelada_em?:   string | null
  forma_pagamento: string | null
  pago_em:         string | null
  observacoes:     string | null
  criado_em:       string
  vencida:         boolean
}

interface Pagador {
  tipo:      'clinica' | 'vet'
  id:        number
  nome:      string
  email?:    string | null
  telefone?: string | null
  endereco?: string | null
}

interface Pedido {
  id:          number
  data:        string
  tutor:       string | null
  pet:         string | null
  especie:     string | null
  valor_total: number
  itens:       { id: number; codigo: string | null; nome: string; preco: number }[]
}

interface Dados {
  hoje:         string
  fatura:       Fatura
  pagador:      Pagador | null
  pedidos:      Pedido[]
  soma_pedidos: number
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtData(s: string | null | undefined) {
  if (!s) return '—'
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

/** Data de um timestamp no fuso de Brasília, em dd/mm/aaaa. */
const fmtInstante = (s: string | null | undefined) => (s ? fmtData(dataSP(s)) : '—')

const numFatura = (id: number) => String(id).padStart(5, '0')

const ROTULO_FORMA: Record<string, string> = {
  pix: 'Pix', dinheiro: 'Dinheiro', cartao_credito: 'Cartão de crédito',
  cartao_debito: 'Cartão de débito', transferencia: 'Transferência', boleto: 'Boleto',
}

const INPUT = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
const LABEL = 'block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1'

/** Texto curto para colar no WhatsApp do parceiro. */
function mensagemCobranca(d: Dados): string {
  const { fatura, pagador, pedidos } = d
  const linhas: string[] = []
  linhas.push(`Olá${pagador?.nome ? `, ${pagador.nome}` : ''}! Segue a fatura BioPet nº ${numFatura(fatura.id)} dos exames de laboratório parceiro.`)
  linhas.push('')
  linhas.push(`*Valor total:* ${brl(fatura.valor_total)}`)
  linhas.push(`*Vencimento:* ${fmtData(fatura.vencimento)}`)
  if (pedidos.length) {
    linhas.push('')
    linhas.push(`*Pedidos (${pedidos.length}):*`)
    const LIMITE = 15
    for (const p of pedidos.slice(0, LIMITE)) {
      const quem = [p.pet, p.tutor ? `(${p.tutor})` : ''].filter(Boolean).join(' ')
      const exames = p.itens.map(i => i.nome).join(', ')
      linhas.push(`• ${fmtInstante(p.data).slice(0, 5)} — ${quem || `Pedido #${p.id}`}${exames ? `: ${exames}` : ''} — ${brl(p.valor_total)}`)
    }
    if (pedidos.length > LIMITE) linhas.push(`• … e mais ${pedidos.length - LIMITE} pedido(s)`)
  }
  linhas.push('')
  linhas.push('Qualquer dúvida, é só chamar. Obrigado!')
  return linhas.join('\n')
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function FaturaLabPage() {
  const params = useParams<{ id: string }>()
  const id = params?.id

  const [dados, setDados]     = useState<Dados | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro]       = useState('')
  const [aviso, setAviso]     = useState('')
  const [salvando, setSalv]   = useState(false)

  const [painel, setPainel]   = useState<'' | 'pagar' | 'vencimento'>('')
  const [forma, setForma]     = useState<string>('pix')
  const [pagoEm, setPagoEm]   = useState('')
  const [novoVenc, setNovoVenc] = useState('')

  const carregar = useCallback(async () => {
    if (!id) return
    setLoading(true)
    const res = await fetch(`/api/labs/faturas/${id}`)
    const j = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok) { setErro(j.error ?? 'Erro ao carregar a fatura.'); return }
    setDados(j)
    setPagoEm(j.hoje)
    setNovoVenc(j.fatura.vencimento)
  }, [id])

  useEffect(() => { carregar() }, [carregar])

  async function acao(body: Record<string, unknown>, msgOk: string) {
    setSalv(true); setErro(''); setAviso('')
    const res = await fetch(`/api/labs/faturas/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const j = await res.json().catch(() => ({}))
    setSalv(false)
    if (!res.ok) { setErro(j.error ?? 'Erro ao salvar.'); carregar(); return }
    setPainel('')
    setAviso(msgOk)
    carregar()
  }

  async function copiarMensagem() {
    if (!dados) return
    try {
      await navigator.clipboard.writeText(mensagemCobranca(dados))
      setAviso('Mensagem copiada. É só colar no WhatsApp do parceiro.')
    } catch {
      setErro('Não foi possível copiar. Selecione o texto manualmente.')
    }
  }

  if (loading && !dados) {
    return <div className="min-h-screen bg-gray-50 flex items-center justify-center text-sm text-gray-400">Carregando...</div>
  }
  if (!dados) {
    return (
      <div className="min-h-screen bg-gray-50">
        <main className="max-w-3xl mx-auto px-4 py-8 space-y-4">
          <Link href="/admin/labs/faturas" className="text-sm text-[#8a6e36] hover:underline">← Faturas</Link>
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro || 'Fatura não encontrada.'}</p>
        </main>
      </div>
    )
  }

  const { fatura, pagador, pedidos, hoje } = dados
  const statusTexto =
    fatura.status === 'paga'      ? 'PAGA' :
    fatura.status === 'cancelada' ? 'CANCELADA' :
    fatura.vencida                ? 'VENCIDA' : 'EM ABERTO'
  const statusCor =
    fatura.status === 'paga'      ? 'text-green-700 border-green-300' :
    fatura.status === 'cancelada' ? 'text-gray-400 border-gray-300' :
    fatura.vencida                ? 'text-red-600 border-red-300' : 'text-amber-700 border-amber-300'

  return (
    <div className="min-h-screen bg-gray-50 print:bg-white">
      {/* Na impressão só o documento aparece (esconde menu lateral e barra do layout) */}
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          html, body { background: #fff !important; }
          body * { visibility: hidden; }
          #fatura-doc, #fatura-doc * { visibility: visible; }
          #fatura-doc { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; padding: 0 !important; }
          .h-screen, main { height: auto !important; overflow: visible !important; }
        }
      `}</style>

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-4 print:p-0 print:max-w-none">
        {/* Barra de ações */}
        <div className="print:hidden space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <Link href="/admin/labs/faturas" className="text-sm text-[#8a6e36] hover:underline">← Faturas</Link>
            <div className="flex gap-2 flex-wrap">
              <button onClick={copiarMensagem}
                className="text-xs font-semibold px-3 py-2 rounded-lg border border-gray-200 bg-white text-[#19202d] hover:bg-gray-50">
                Copiar mensagem de cobrança
              </button>
              <button onClick={() => window.print()}
                className="text-xs font-semibold px-3 py-2 rounded-lg bg-[#19202d] text-white hover:bg-[#2a3345]">
                Imprimir / salvar PDF
              </button>
            </div>
          </div>

          {aviso && <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">{aviso}</p>}
          {erro && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{erro}</p>}

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
            <div className="flex gap-2 flex-wrap items-center">
              <span className="text-xs text-gray-400 mr-1">Ações:</span>
              {fatura.status === 'aberta' && (
                <>
                  <button onClick={() => setPainel(painel === 'pagar' ? '' : 'pagar')} disabled={salvando}
                    className="text-xs font-semibold px-3 py-2 rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50">
                    Marcar como paga
                  </button>
                  <button onClick={() => setPainel(painel === 'vencimento' ? '' : 'vencimento')} disabled={salvando}
                    className="text-xs font-semibold px-3 py-2 rounded-lg border border-gray-200 text-[#19202d] hover:bg-gray-50 disabled:opacity-50">
                    Alterar vencimento
                  </button>
                  <button disabled={salvando}
                    onClick={() => {
                      if (confirm(`Cancelar a fatura nº ${numFatura(fatura.id)}? Os ${pedidos.length} pedido(s) voltam para "a faturar".`)) {
                        acao({ acao: 'cancelar' }, 'Fatura cancelada. Os pedidos voltaram para "a faturar".')
                      }
                    }}
                    className="text-xs font-semibold px-3 py-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50">
                    Cancelar fatura
                  </button>
                </>
              )}
              {fatura.status === 'paga' && (
                <button disabled={salvando}
                  onClick={() => {
                    if (confirm('Desfazer o pagamento? A fatura volta a ficar em aberto e os pedidos voltam para "faturado".')) {
                      acao({ acao: 'estornar' }, 'Pagamento desfeito. A fatura voltou a ficar em aberto.')
                    }
                  }}
                  className="text-xs font-semibold px-3 py-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50">
                  Estornar pagamento
                </button>
              )}
              {fatura.status === 'cancelada' && (
                <span className="text-xs text-gray-400">Fatura cancelada: os pedidos voltaram para &quot;a faturar&quot; e podem entrar numa nova fatura.</span>
              )}
            </div>

            {painel === 'pagar' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 items-end">
                <div>
                  <label className={LABEL}>Forma</label>
                  <select value={forma} onChange={e => setForma(e.target.value)} className={INPUT}>
                    {FORMAS_PAGAMENTO.map(f => <option key={f} value={f}>{ROTULO_FORMA[f] ?? f}</option>)}
                  </select>
                </div>
                <div>
                  <label className={LABEL}>Pago em</label>
                  <input type="date" max={hoje} value={pagoEm} onChange={e => setPagoEm(e.target.value)} className={INPUT} />
                </div>
                <button disabled={salvando}
                  onClick={() => acao({ acao: 'pagar', forma_pagamento: forma, pago_em: pagoEm },
                    `Fatura marcada como paga (${brl(fatura.valor_total)}).`)}
                  className="bg-[#19202d] text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-[#2a3345] disabled:opacity-50">
                  {salvando ? 'Salvando...' : `Confirmar ${brl(fatura.valor_total)}`}
                </button>
              </div>
            )}

            {painel === 'vencimento' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 items-end">
                <div>
                  <label className={LABEL}>Novo vencimento</label>
                  <input type="date" min={hoje} value={novoVenc} onChange={e => setNovoVenc(e.target.value)} className={INPUT} />
                </div>
                <button disabled={salvando || !novoVenc}
                  onClick={() => acao({ acao: 'vencimento', vencimento: novoVenc }, `Vencimento alterado para ${fmtData(novoVenc)}.`)}
                  className="bg-[#19202d] text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-[#2a3345] disabled:opacity-50">
                  {salvando ? 'Salvando...' : 'Salvar vencimento'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Documento de cobrança */}
        <div id="fatura-doc" className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8 text-[#19202d]">
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#8a6e36] pb-4">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="BioPet" className="h-12 w-auto" />
              <div>
                <p className="text-lg font-bold leading-tight">BioPet</p>
                <p className="text-[11px] text-gray-500">Diagnóstico veterinário · Exames em laboratórios parceiros</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Fatura</p>
              <p className="text-xl font-bold font-mono">nº {numFatura(fatura.id)}</p>
              <p className="text-[11px] text-gray-500">Emitida em {fmtInstante(fatura.criado_em)}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 py-5">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Cobrança para</p>
              <p className="text-sm font-bold">{pagador?.nome ?? '—'}</p>
              <p className="text-xs text-gray-500">{pagador?.tipo === 'clinica' ? 'Clínica parceira' : 'Veterinário(a) parceiro(a)'}</p>
              {pagador?.telefone && <p className="text-xs text-gray-500">{pagador.telefone}</p>}
              {pagador?.email && <p className="text-xs text-gray-500">{pagador.email}</p>}
              {pagador?.endereco && <p className="text-xs text-gray-500">{pagador.endereco}</p>}
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Vencimento</p>
              <p className={`text-lg font-bold ${fatura.vencida ? 'text-red-600' : ''}`}>{fmtData(fatura.vencimento)}</p>
              <span className={`inline-block mt-1 text-[11px] font-bold tracking-widest border-2 rounded px-2 py-0.5 ${statusCor}`}>
                {statusTexto}
              </span>
              {fatura.status === 'cancelada' && fatura.cancelada_em && (
                <p className="text-[11px] text-gray-500 mt-1">Cancelada em {fmtInstante(fatura.cancelada_em)}</p>
              )}
              {fatura.status === 'paga' && (
                <p className="text-[11px] text-gray-500 mt-1">
                  Pago em {fmtInstante(fatura.pago_em)}{fatura.forma_pagamento ? ` · ${ROTULO_FORMA[fatura.forma_pagamento] ?? fatura.forma_pagamento}` : ''}
                </p>
              )}
            </div>
          </div>

          {pedidos.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center border-t border-gray-100">
              {fatura.status === 'cancelada'
                ? 'Fatura cancelada: os pedidos foram liberados para outra fatura.'
                : 'Nenhum pedido nesta fatura.'}
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left text-[10px] font-bold text-gray-400 uppercase tracking-wide py-2 pr-2">Data</th>
                  <th className="text-left text-[10px] font-bold text-gray-400 uppercase tracking-wide py-2 pr-2">Paciente / Tutor</th>
                  <th className="text-left text-[10px] font-bold text-gray-400 uppercase tracking-wide py-2 pr-2">Exames</th>
                  <th className="text-right text-[10px] font-bold text-gray-400 uppercase tracking-wide py-2">Valor</th>
                </tr>
              </thead>
              <tbody>
                {pedidos.map(p => (
                  <tr key={p.id} className="border-b border-gray-100 align-top" style={{ breakInside: 'avoid' }}>
                    <td className="py-2 pr-2 whitespace-nowrap text-gray-600">{fmtInstante(p.data)}</td>
                    <td className="py-2 pr-2">
                      <p className="font-semibold">{p.pet ?? '—'}</p>
                      <p className="text-[11px] text-gray-500">{p.tutor ?? ''}</p>
                    </td>
                    <td className="py-2 pr-2 text-xs text-gray-600">
                      {p.itens.length === 0 ? `Pedido #${p.id}` : p.itens.map(i => (
                        <div key={i.id} className="flex justify-between gap-2">
                          <span>{i.nome}</span>
                          <span className="text-gray-400 whitespace-nowrap">{brl(i.preco)}</span>
                        </div>
                      ))}
                    </td>
                    <td className="py-2 text-right font-semibold whitespace-nowrap">{brl(p.valor_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="flex justify-end pt-4">
            <div className="text-right">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Total</p>
              <p className="text-2xl font-bold text-[#8a6e36]">{brl(fatura.valor_total)}</p>
              <p className="text-[11px] text-gray-400">{pedidos.length} pedido{pedidos.length === 1 ? '' : 's'}</p>
            </div>
          </div>

          {fatura.observacoes && (
            <div className="mt-4 text-xs text-gray-600 bg-gray-50 rounded-lg px-3 py-2">
              <span className="font-bold text-gray-400 uppercase tracking-wide text-[10px] mr-1">Obs.</span>
              {fatura.observacoes}
            </div>
          )}

          <p className="mt-8 pt-3 border-t border-gray-100 text-[11px] text-gray-400 text-center">
            BioPet · Dúvidas sobre esta fatura: fale com a nossa equipe.
          </p>
        </div>

        {/* Aviso se o total gravado diverge da soma atual dos pedidos (não deveria) */}
        {pedidos.length > 0 && Math.abs(dados.soma_pedidos - fatura.valor_total) > 0.009 && (
          <p className="print:hidden text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Atenção: a soma atual dos pedidos ({brl(dados.soma_pedidos)}) difere do total da fatura ({brl(fatura.valor_total)}).
          </p>
        )}
      </main>
    </div>
  )
}
