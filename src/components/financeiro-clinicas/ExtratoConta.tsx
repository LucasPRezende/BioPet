'use client'

// Extrato de uma conta no período: saldo anterior, linhas com saldo corrido
// (cancelados riscados, dinheiro aguardando em cinza) e saldo final.

import type { Extrato, LinhaExtrato } from '@/lib/financeiro-clinicas/regras'
import { brl, fmtData } from './util'

const ESTILO_LINHA: Record<LinhaExtrato['tipo'], { rotulo: string; cor: string; sinal: string; linha: string }> = {
  cobranca:   { rotulo: 'Devido',     cor: 'text-[#19202d]', sinal: '+', linha: '' },
  pagamento:  { rotulo: 'Pago',       cor: 'text-green-600', sinal: '−', linha: '' },
  aguardando: { rotulo: 'Aguardando assinatura', cor: 'text-gray-400', sinal: '', linha: 'bg-gray-50/70 text-gray-400' },
  cancelado:  { rotulo: 'Cancelado',  cor: 'text-gray-400 line-through', sinal: '', linha: 'text-gray-400' },
}

export default function ExtratoConta({ extrato }: { extrato: Extrato }) {
  return (
    <div className="border border-gray-100 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 text-xs">
        <span className="font-semibold text-gray-500 uppercase tracking-wide">Saldo anterior</span>
        <span className="font-bold text-[#19202d]">{brl(extrato.saldoAnterior)}</span>
      </div>
      {extrato.linhas.length === 0 ? (
        <p className="text-center text-sm text-gray-400 py-8">Nada nesta conta no período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-[10px] text-gray-400 uppercase tracking-wide">
                <th className="text-left px-4 py-2">Data</th>
                <th className="text-left px-4 py-2">Descrição</th>
                <th className="text-right px-4 py-2">Valor</th>
                <th className="text-right px-4 py-2">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {extrato.linhas.map(l => {
                const e = ESTILO_LINHA[l.tipo]
                const foraDoSaldo = l.tipo === 'aguardando' || l.tipo === 'cancelado'
                return (
                  <tr key={l.chave} className={e.linha}>
                    <td className="px-4 py-2 whitespace-nowrap text-xs text-gray-500">{fmtData(l.data)}</td>
                    <td className="px-4 py-2">
                      <span className={l.tipo === 'cancelado' ? 'line-through' : ''}>{l.descricao}</span>
                      {foraDoSaldo && (
                        <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-gray-400">{e.rotulo} · fora do saldo</span>
                      )}
                    </td>
                    <td className={`px-4 py-2 text-right whitespace-nowrap font-semibold ${e.cor}`}>
                      {e.sinal ? `${e.sinal} ` : ''}{brl(l.valor)}
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap text-gray-600">{foraDoSaldo ? '' : brl(l.saldo)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 text-xs border-t border-gray-100">
        <span className="font-semibold text-gray-500 uppercase tracking-wide">Saldo no fim do período</span>
        <span className="font-bold text-[#19202d]">{brl(extrato.saldoFinal)}</span>
      </div>
    </div>
  )
}
