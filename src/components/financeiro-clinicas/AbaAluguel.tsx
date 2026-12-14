'use client'

// Aba "Aluguéis da clínica": contrato (cadastrar / reajustar / remover),
// meses com valor, pago, falta, barra e situação, pago na semana, crédito e
// o extrato do período.

import { useState } from 'react'
import type { ContaAluguelView } from '@/lib/financeiro-clinicas/dados'
import { parseMoeda } from '@/lib/moeda'
import { mesValido } from '@/lib/financeiro-clinicas/regras'
import ExtratoConta from './ExtratoConta'
import {
  ROTULO_SITUACAO_MES, brl, contratoVigente, fmtData, nomeMes, progressoMes, proximoMes,
  situacaoMesExibida, textoVencimento, type SituacaoMesExibida,
} from './util'
import { BTN_PRIMARIO, BTN_SECUNDARIO, Erro, INPUT, LABEL, Modal, erroDaResposta } from './ui'

const COR_MES: Record<SituacaoMesExibida, { badge: string; barra: string }> = {
  quitado:   { badge: 'bg-green-50 text-green-700 border-green-200',  barra: 'bg-green-500' },
  parcial:   { badge: 'bg-amber-50 text-amber-800 border-amber-200',  barra: 'bg-amber-500' },
  em_aberto: { badge: 'bg-gray-100 text-gray-600 border-gray-200',    barra: 'bg-gray-300' },
  vencido:   { badge: 'bg-red-50 text-red-700 border-red-200',        barra: 'bg-red-500' },
}

function ModalContrato({ clinicaId, titulo, mesInicial, onClose, onFeito }: {
  clinicaId: number; titulo: string; mesInicial: string; onClose: () => void; onFeito: (msg: string) => void
}) {
  const [valor, setValor] = useState('')
  const [dia, setDia] = useState('ultimo')
  const [mes, setMes] = useState(mesInicial)
  const [obs, setObs] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function salvar() {
    const v = parseMoeda(valor)
    if (!Number.isFinite(v) || v <= 0) { setErro('Informe um valor maior que zero (ex.: 1.500,00).'); return }
    if (!mesValido(mes)) { setErro('Escolha o mês em que o valor começa a valer.'); return }
    setSalvando(true); setErro('')
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/clinica/${clinicaId}/aluguel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valor: valor.trim(),
          dia_vencimento: dia === 'ultimo' ? null : Number(dia),
          vigencia_inicio: mes,
          observacao: obs.trim() || undefined,
        }),
      })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao salvar')); return }
      onFeito(`Aluguel de ${brl(v)} a partir de ${nomeMes(mes)} salvo.`)
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal titulo={titulo} onClose={onClose}>
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Valor mensal (R$) *</label>
            <input autoFocus inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)} placeholder="1.500,00"
              className={INPUT + ' text-right font-semibold'} />
          </div>
          <div>
            <label className={LABEL}>A partir de *</label>
            <input type="month" value={mes} onChange={e => setMes(e.target.value)} className={INPUT} />
          </div>
        </div>
        <div>
          <label className={LABEL}>Vencimento</label>
          <select value={dia} onChange={e => setDia(e.target.value)} className={INPUT}>
            <option value="ultimo">Último dia do mês</option>
            {Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={String(d)}>Dia {d}</option>)}
          </select>
          <p className="text-[11px] text-gray-400 mt-1">Em mês mais curto, um dia que não existe vira o último dia do mês.</p>
        </div>
        <div>
          <label className={LABEL}>Observação</label>
          <input value={obs} onChange={e => setObs(e.target.value)} maxLength={500} className={INPUT} placeholder="Opcional" />
        </div>
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Cancelar</button>
          <button onClick={salvar} disabled={salvando} className={`flex-1 py-2.5 ${BTN_PRIMARIO}`}>
            {salvando ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default function AbaAluguel({ clinicaId, aluguel, hoje, onRegistrar, onAtualizado }: {
  clinicaId:    number
  aluguel:      ContaAluguelView | null
  hoje:         string
  onRegistrar:  () => void
  onAtualizado: (msg: string) => void
}) {
  const [modal, setModal] = useState<null | 'cadastrar' | 'reajustar'>(null)
  const [erro, setErro] = useState('')
  const [removendo, setRemovendo] = useState<number | null>(null)

  const mesHoje = hoje.slice(0, 7)
  const contratos = (aluguel?.contratos ?? []).filter(c => !c.removido_em)
    .slice().sort((a, b) => b.vigencia_inicio.localeCompare(a.vigencia_inicio))
  const vigente = contratoVigente(contratos, mesHoje)
  const situacao = aluguel?.situacao ?? null
  const meses = (situacao?.meses ?? []).slice().reverse()

  async function remover(id: number) {
    if (!window.confirm('Remover este contrato? Os meses dele saem da conta (o contrato anterior volta a valer). Os pagamentos continuam registrados.')) return
    setRemovendo(id); setErro('')
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/aluguel/${id}/remover`, { method: 'POST' })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao remover')); return }
      onAtualizado('Contrato removido.')
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setRemovendo(null)
    }
  }

  const modalContrato = modal && (
    <ModalContrato
      clinicaId={clinicaId}
      titulo={modal === 'cadastrar' ? 'Cadastrar aluguel' : 'Reajustar aluguel'}
      mesInicial={modal === 'cadastrar' ? mesHoje : proximoMes(mesHoje)}
      onClose={() => setModal(null)}
      onFeito={msg => { setModal(null); onAtualizado(msg) }}
    />
  )

  if (!vigente) {
    return (
      <div className="space-y-4">
        <div className="text-center py-10 space-y-3">
          <p className="text-sm text-gray-500">Esta clínica não tem contrato de aluguel cadastrado.</p>
          <button onClick={() => setModal('cadastrar')} className={`px-4 py-2 ${BTN_PRIMARIO}`}>+ Cadastrar aluguel</button>
        </div>
        {aluguel && (
          <div className="space-y-2">
            <p className="text-xs text-gray-500">Lançamentos de aluguel já registrados (o contrato foi removido):</p>
            <ExtratoConta extrato={aluguel.extrato} />
          </div>
        )}
        {modalContrato}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <Erro>{erro}</Erro>

      {/* Contrato vigente e resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-gray-50 rounded-xl px-4 py-3">
          <p className={LABEL}>Valor vigente</p>
          <p className="text-xl font-bold text-[#19202d]">{brl(vigente.valor)}</p>
          <p className="text-[11px] text-gray-500">
            Desde {nomeMes(vigente.vigencia_inicio.slice(0, 7))} · vence {textoVencimento(vigente.dia_vencimento)}
          </p>
        </div>
        <div className="bg-gray-50 rounded-xl px-4 py-3">
          <p className={LABEL}>Pago nesta semana</p>
          <p className="text-xl font-bold text-green-600">{brl(situacao?.pagoNaSemana ?? 0)}</p>
          {situacao && (
            <p className="text-[11px] text-gray-500">Segunda {fmtData(situacao.semana.inicio)} a domingo {fmtData(situacao.semana.fim)}</p>
          )}
        </div>
        <div className="bg-gray-50 rounded-xl px-4 py-3">
          <p className={LABEL}>Falta pagar</p>
          <p className="text-xl font-bold text-[#19202d]">{brl(Math.max(0, aluguel?.saldo.saldo ?? 0))}</p>
          {(situacao?.credito ?? 0) > 0 && (
            <p className="text-[11px] text-blue-600 font-semibold">Crédito de {brl(situacao!.credito)} para o próximo mês</p>
          )}
          {(aluguel?.saldo.aguardando ?? 0) > 0 && (
            <p className="text-[11px] text-amber-700 font-semibold">+ {brl(aluguel!.saldo.aguardando)} aguardando assinatura</p>
          )}
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        <button onClick={onRegistrar} className={`px-4 py-2 ${BTN_PRIMARIO}`}>Registrar pagamento</button>
        <button onClick={() => setModal('reajustar')} className={`px-4 py-2 ${BTN_SECUNDARIO}`}>Reajustar a partir de…</button>
      </div>

      {/* Meses */}
      <div>
        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Meses</h3>
        {meses.length === 0 ? (
          <p className="text-sm text-gray-400 py-4">O contrato começa em {nomeMes(contratos[contratos.length - 1].vigencia_inicio.slice(0, 7))}; ainda não há mês devido.</p>
        ) : (
          <div className="border border-gray-100 rounded-xl divide-y divide-gray-50">
            {meses.map(m => {
              const sit = situacaoMesExibida(m)
              const cor = COR_MES[sit]
              const pct = progressoMes(m)
              return (
                <div key={m.competencia} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center gap-3 flex-wrap text-sm">
                    <span className="font-semibold text-[#19202d] w-32 capitalize">{nomeMes(m.competencia)}</span>
                    <span className="text-xs text-gray-500">Vence {fmtData(m.vencimento)}</span>
                    <span className="flex-1" />
                    <span className="text-xs text-gray-500">Valor <strong className="text-[#19202d]">{brl(m.valor)}</strong></span>
                    <span className="text-xs text-gray-500">Pago <strong className="text-green-600">{brl(m.pago)}</strong></span>
                    <span className="text-xs text-gray-500">Falta <strong className={m.falta > 0 ? 'text-[#19202d]' : 'text-gray-400'}>{brl(m.falta)}</strong></span>
                    <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border ${cor.badge}`}>
                      {ROTULO_SITUACAO_MES[sit]}
                    </span>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <div className={`h-full ${cor.barra}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Histórico de valores (reajuste = contrato novo) */}
      <div>
        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Histórico de valores</h3>
        <div className="border border-gray-100 rounded-xl divide-y divide-gray-50">
          {contratos.map(c => (
            <div key={c.id} className="px-4 py-2.5 flex items-center gap-3 text-sm flex-wrap">
              <span className="w-40 text-gray-600">A partir de {nomeMes(c.vigencia_inicio.slice(0, 7))}</span>
              <span className="font-semibold text-[#19202d]">{brl(c.valor)}</span>
              <span className="text-xs text-gray-500 flex-1">vence {textoVencimento(c.dia_vencimento)}</span>
              {c.id === vigente.id && <span className="text-[10px] font-bold uppercase text-green-700">Vigente</span>}
              <button onClick={() => remover(c.id)} disabled={removendo === c.id} className="text-xs text-red-500 hover:text-red-700 font-semibold disabled:opacity-50">
                {removendo === c.id ? 'Removendo...' : 'Remover'}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Extrato do período */}
      {aluguel && (
        <div>
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Extrato do período</h3>
          <ExtratoConta extrato={aluguel.extrato} />
        </div>
      )}

      {modalContrato}
    </div>
  )
}
