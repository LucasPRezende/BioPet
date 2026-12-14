'use client'

// Peças visuais comuns do Financeiro das clínicas (mesmo visual das telas de
// Pagamentos de comissão e Estoque).

import type { ReactNode } from 'react'
import type { SaldoConta } from '@/lib/financeiro-clinicas/regras'
import { blocosDeSaldo, brl, textoSaldo, type LinhaSaldo } from './util'

export const INPUT = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8a6e36]'
export const LABEL = 'block text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1'
export const BTN_PRIMARIO = 'bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold rounded-lg text-sm transition disabled:opacity-50'
export const BTN_SECUNDARIO = 'border border-gray-200 text-gray-600 rounded-lg text-sm hover:bg-gray-50 transition disabled:opacity-50'

export function Modal({ titulo, onClose, children, largo }: {
  titulo: string; onClose: () => void; children: ReactNode; largo?: boolean
}) {
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4 py-6 overflow-y-auto" onClick={onClose}>
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${largo ? 'max-w-2xl' : 'max-w-md'} overflow-hidden my-auto`} onClick={e => e.stopPropagation()}>
        <div className="bg-[#19202d] px-6 py-4 flex items-center justify-between">
          <h3 className="text-white font-bold text-sm">{titulo}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white text-xl leading-none" aria-label="Fechar">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Erro({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{children}</p>
}

export function Sucesso({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">{children}</p>
}

/** Lê o JSON de erro da API ({ error }). */
export async function erroDaResposta(res: Response, padrao: string): Promise<string> {
  const j = await res.json().catch(() => ({} as { error?: string }))
  return (j as { error?: string }).error ?? `${padrao} (erro ${res.status})`
}

const TOM_VALOR = {
  devendo: 'text-[#19202d]',
  zero:    'text-gray-400',
  credito: 'text-blue-600',
  sem:     'text-gray-300',
} as const

/** Uma linha de conta: rótulo, valor e "aguardando assinatura". */
export function LinhaConta({ linha, compacto }: { linha: LinhaSaldo; compacto?: boolean }) {
  const t = textoSaldo(linha.saldo)
  const aguardando = linha.saldo?.aguardando ?? 0
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className={`${compacto ? 'text-xs' : 'text-sm'} text-gray-600`}>{linha.rotulo}</p>
        {t.detalhe && <p className={`text-[11px] ${t.tom === 'credito' ? 'text-blue-600' : 'text-gray-400'}`}>{t.detalhe}</p>}
        {aguardando > 0 && (
          <p className="text-[11px] text-amber-700 font-semibold">+ {brl(aguardando)} aguardando assinatura</p>
        )}
      </div>
      <p className={`${compacto ? 'text-sm' : 'text-lg'} font-bold whitespace-nowrap ${TOM_VALOR[t.tom]}`}>{t.valor}</p>
    </div>
  )
}

/** Os dois blocos do topo: "BioPet deve à clínica" e "Clínica deve à BioPet". */
export function BlocosSaldo({ contas, compacto }: {
  contas: { repasse: SaldoConta; comissao: SaldoConta; aluguel: SaldoConta | null }
  compacto?: boolean
}) {
  const b = blocosDeSaldo(contas)
  return (
    <div className={`grid grid-cols-1 ${compacto ? 'gap-2' : 'sm:grid-cols-2 gap-3'}`}>
      <div className={`rounded-xl border border-amber-200 bg-amber-50/40 ${compacto ? 'px-3 py-2' : 'px-4 py-3'} space-y-1.5`}>
        <p className="text-[10px] font-bold text-amber-700 uppercase tracking-widest">BioPet deve à clínica</p>
        {b.biopetDeve.map(l => <LinhaConta key={l.conta} linha={l} compacto={compacto} />)}
      </div>
      <div className={`rounded-xl border border-indigo-200 bg-indigo-50/40 ${compacto ? 'px-3 py-2' : 'px-4 py-3'} space-y-1.5`}>
        <p className="text-[10px] font-bold text-indigo-700 uppercase tracking-widest">Clínica deve à BioPet</p>
        {b.clinicaDeve.map(l => <LinhaConta key={l.conta} linha={l} compacto={compacto} />)}
      </div>
    </div>
  )
}
