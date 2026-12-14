'use client'

// Card do bloco "Alertas operacionais" do dashboard: recibos de dinheiro
// aguardando assinatura, aluguel em aberto e fechamento do mês sem assinatura.

import Link from 'next/link'
import { useState } from 'react'
import { brl, contarAlertasFinanceiro, fmtData, nomeMes, type AlertasFinanceiroClinicas } from './util'

export default function AlertasFinanceiroClinicasCard({ alertas, inicialAberto = false }: {
  alertas: AlertasFinanceiroClinicas | null | undefined
  inicialAberto?: boolean
}) {
  const [aberto, setAberto] = useState(inicialAberto)
  const total = contarAlertasFinanceiro(alertas)
  if (!alertas || total === 0) return null

  const aguardando = alertas.aguardando_assinatura ?? []
  const aluguel = alertas.aluguel_em_aberto ?? []
  const fechamento = alertas.fechamento_pendente ?? []
  const vencidos = aluguel.filter(a => a.vencido).length

  return (
    <div className="bg-sky-50 border border-sky-200 border-l-4 border-l-sky-600 rounded-xl px-5 py-3">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sky-600 text-lg">💼</span>
        <p className="text-sm font-semibold text-sky-900 flex-1 min-w-[180px]">
          Financeiro das clínicas
          {aguardando.length > 0 && ` — ${aguardando.length} recibo${aguardando.length > 1 ? 's' : ''} aguardando assinatura`}
          {aluguel.length > 0 && ` — ${aluguel.length} ${aluguel.length > 1 ? 'aluguéis' : 'aluguel'} em aberto`}
          {fechamento.length > 0 && ` — ${fechamento.length} fechamento${fechamento.length > 1 ? 's' : ''} sem assinatura`}
        </p>
        {vencidos > 0 && (
          <span className="text-[11px] font-extrabold bg-red-100 text-red-700 px-2.5 py-0.5 rounded-full">
            🔴 {vencidos} {vencidos > 1 ? 'aluguéis vencidos' : 'aluguel vencido'}
          </span>
        )}
        <button onClick={() => setAberto(v => !v)} className="text-xs text-sky-700 underline shrink-0">
          {aberto ? 'Ocultar' : 'Ver lista'}
        </button>
      </div>
      {aberto && (
        <div className="mt-3 space-y-1 -mx-2">
          {aguardando.map(a => (
            <Link key={`a${a.id}`} href={`/admin/financeiro-clinicas/${a.clinica_id}?aba=comprovantes`}
              className="flex items-center gap-2 text-xs text-sky-900 flex-wrap px-2 py-1.5 rounded-lg hover:bg-sky-100/60 transition">
              <span className="font-semibold whitespace-nowrap px-1.5 py-0.5 rounded-full text-[10px] bg-amber-100 text-amber-800">✍ Recibo</span>
              <span className="flex-1">
                {a.clinica_nome} — dinheiro de <span className="font-semibold">{brl(a.valor)}</span> em {fmtData(a.data)}
                <span className="text-sky-600"> · há {a.dias} dia{a.dias !== 1 ? 's' : ''} sem o recibo assinado</span>
              </span>
              <span className="font-bold text-sky-700 whitespace-nowrap">Abrir →</span>
            </Link>
          ))}
          {aluguel.map(a => (
            <Link key={`l${a.clinica_id}-${a.competencia}`} href={`/admin/financeiro-clinicas/${a.clinica_id}?aba=aluguel`}
              className="flex items-center gap-2 text-xs text-sky-900 flex-wrap px-2 py-1.5 rounded-lg hover:bg-sky-100/60 transition">
              <span className={`font-semibold whitespace-nowrap px-1.5 py-0.5 rounded-full text-[10px] ${a.vencido ? 'bg-red-100 text-red-700' : 'bg-sky-100 text-sky-800'}`}>
                {a.vencido ? '🔴 Aluguel vencido' : '🏠 Aluguel'}
              </span>
              <span className="flex-1">
                {a.clinica_nome} — {nomeMes(a.competencia)}: falta <span className="font-semibold">{brl(a.falta)}</span>
                <span className="text-sky-600"> · vence {fmtData(a.vencimento)}</span>
              </span>
              <span className="font-bold text-sky-700 whitespace-nowrap">Abrir →</span>
            </Link>
          ))}
          {fechamento.map(f => (
            <Link key={`f${f.clinica_id}-${f.competencia}`} href={`/admin/financeiro-clinicas/${f.clinica_id}?aba=fechamentos`}
              className="flex items-center gap-2 text-xs text-sky-900 flex-wrap px-2 py-1.5 rounded-lg hover:bg-sky-100/60 transition">
              <span className="font-semibold whitespace-nowrap px-1.5 py-0.5 rounded-full text-[10px] bg-gray-100 text-gray-700">📄 Fechamento</span>
              <span className="flex-1">{f.clinica_nome} — {nomeMes(f.competencia)} ainda sem o fechamento assinado</span>
              <span className="font-bold text-sky-700 whitespace-nowrap">Abrir →</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
