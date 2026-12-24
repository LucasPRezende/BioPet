'use client'

// Divisão de um PIX entre contas da clínica, com descontos (16.16). Só edita o
// texto digitado; quem confere e monta o envio é prepararPixDividido (util.ts).

import { NOME_CONTA, type Conta } from '@/lib/financeiro-clinicas/regras'
import { brl, resumoPixDividido, valorParaCampo, type FormPixDividido } from './util'
import { INPUT, LABEL } from './ui'

type Divisao = Pick<FormPixDividido, 'partes' | 'descontos'>

export default function PartesPix({ contas, abertos, divisao, valorPix, onMudar }: {
  /** Contas que podem dividir este PIX (mesmo sentido). */
  contas:   Conta[]
  /** Quanto está em aberto em cada conta, para ajudar a preencher. */
  abertos:  Partial<Record<Conta, number>>
  divisao:  Divisao
  valorPix: string
  onMudar:  (d: Divisao) => void
}) {
  const { partes, descontos } = divisao
  const r = resumoPixDividido(divisao, contas, valorPix)

  const mudarDesconto = (i: number, campos: Partial<Divisao['descontos'][number]>) =>
    onMudar({ partes, descontos: descontos.map((d, j) => (j === i ? { ...d, ...campos } : d)) })

  return (
    <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 space-y-4">
      <div className="space-y-2">
        <p className={LABEL}>Quanto acertou de cada conta (antes dos descontos)</p>
        {contas.map(c => {
          const aberto = abertos[c] ?? 0
          return (
            <div key={c} className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-700">{NOME_CONTA[c]}</p>
                {aberto > 0 && (
                  <button type="button" onClick={() => onMudar({ partes: { ...partes, [c]: valorParaCampo(aberto) }, descontos })}
                    className="text-[11px] text-[#8a6e36] hover:underline">
                    Em aberto: {brl(aberto)} (usar)
                  </button>
                )}
              </div>
              <input inputMode="decimal" value={partes[c] ?? ''} aria-label={`Valor de ${NOME_CONTA[c]}`} placeholder="0,00"
                onChange={e => onMudar({ partes: { ...partes, [c]: e.target.value }, descontos })}
                className={`${INPUT} bg-white text-right !w-32 shrink-0`} />
            </div>
          )
        })}
      </div>

      <div className="space-y-2">
        <p className={LABEL}>Descontos</p>
        {descontos.map((d, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input value={d.motivo} onChange={e => mudarDesconto(i, { motivo: e.target.value })} maxLength={300}
              aria-label={`Motivo do desconto ${i + 1}`} placeholder="Motivo (ex.: compra de sabonete)"
              className={`${INPUT} bg-white flex-1 min-w-[10rem]`} />
            {contas.length > 1 && (
              <select value={d.conta} onChange={e => mudarDesconto(i, { conta: e.target.value as Conta })}
                aria-label={`Conta do desconto ${i + 1}`} className={`${INPUT} bg-white !w-32`}>
                {contas.map(c => <option key={c} value={c}>{NOME_CONTA[c]}</option>)}
              </select>
            )}
            <input inputMode="decimal" value={d.valor} onChange={e => mudarDesconto(i, { valor: e.target.value })}
              aria-label={`Valor do desconto ${i + 1}`} placeholder="0,00" className={`${INPUT} bg-white text-right !w-28`} />
            <button type="button" onClick={() => onMudar({ partes, descontos: descontos.filter((_, j) => j !== i) })}
              className="text-xs text-red-500 hover:text-red-700 font-semibold">Remover</button>
          </div>
        ))}
        <button type="button"
          onClick={() => onMudar({ partes, descontos: [...descontos, { conta: contas.includes('comissao') ? 'comissao' : contas[0], valor: '', motivo: '' }] })}
          className="text-xs text-[#8a6e36] hover:underline font-semibold">+ Adicionar desconto</button>
        {descontos.length > 0 && (
          <p className="text-[11px] text-gray-500">A clínica vê o motivo do desconto no extrato e no fechamento dela.</p>
        )}
      </div>

      <div className="border-t border-gray-200 pt-3 text-sm">
        <p className="text-gray-600">
          {brl(r.contas)}{r.descontos > 0 && <> − {brl(r.descontos)} de desconto</>} = <strong className="text-[#19202d]">{brl(r.esperado)}</strong>
        </p>
        <p className={`text-xs font-semibold ${r.fecha ? 'text-green-700' : 'text-amber-700'}`}>
          {r.fecha ? '✓ Bate com o valor do PIX.'
            : r.diferenca === null ? 'Informe o valor do PIX para conferir.'
            : r.diferenca > 0 ? `O PIX tem ${brl(r.diferenca)} a mais que essa conta.`
            : `O PIX tem ${brl(-r.diferenca)} a menos que essa conta.`}
        </p>
      </div>
    </div>
  )
}
