'use client'

// Aba "Fechamentos": baixar o PDF do fechamento do mês para a clínica
// conferir e assinar, anexar o fechamento assinado e ver os já guardados.

import { useState } from 'react'
import type { FechamentoView } from '@/lib/financeiro-clinicas/dados'
import { TIPOS_ARQUIVO, fmtDataHora, mesAnterior, nomeMes, urlFechamentoArquivo, urlFechamentoPdf } from './util'
import { BTN_PRIMARIO, BTN_SECUNDARIO, Erro, INPUT, LABEL, Modal, erroDaResposta } from './ui'

function ModalRemoverFechamento({ fechamento, onClose, onFeito }: {
  fechamento: FechamentoView; onClose: () => void; onFeito: (msg: string) => void
}) {
  const [motivo, setMotivo] = useState('')
  const [ciente, setCiente] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function remover() {
    if (!motivo.trim()) { setErro('Informe o motivo da remoção.'); return }
    if (!ciente) { setErro('Confirme que quer remover.'); return }
    setSalvando(true); setErro('')
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/fechamentos/${fechamento.id}/remover`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: motivo.trim() }),
      })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao remover')); return }
      onFeito(`Fechamento de ${nomeMes(fechamento.competencia)} removido. Já dá para anexar outro nesse mês.`)
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal titulo="Remover fechamento assinado" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">
          Remover o fechamento de <strong>{nomeMes(fechamento.competencia)}</strong> (assinado por {fechamento.assinado_por ?? '—'})?
          Use quando o arquivo foi anexado errado. Ele sai da lista e você pode anexar o certo.
        </p>
        <div>
          <label className={LABEL}>Motivo *</label>
          <input autoFocus value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={300} className={INPUT}
            placeholder="Ex.: anexei o arquivo de outra clínica" />
        </div>
        <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
          <input type="checkbox" checked={ciente} onChange={e => setCiente(e.target.checked)} />
          Sim, quero remover este fechamento
        </label>
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Voltar</button>
          <button onClick={remover} disabled={salvando || !motivo.trim() || !ciente}
            className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
            {salvando ? 'Removendo...' : 'Remover fechamento'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default function AbaFechamentos({ clinicaId, fechamentos, hoje, onAtualizado }: {
  clinicaId:    number
  fechamentos:  FechamentoView[]
  hoje:         string
  onAtualizado: (msg: string) => void
}) {
  const mesHoje = hoje.slice(0, 7)
  // Padrão: mês passado (o que normalmente se fecha)
  const [mes, setMes] = useState(mesAnterior(mesHoje))
  const [anexando, setAnexando] = useState(false)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [assinadoPor, setAssinadoPor] = useState('')
  const [obs, setObs] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [inputKey, setInputKey] = useState(0)
  const [remover, setRemover] = useState<FechamentoView | null>(null)

  const jaTem = fechamentos.find(f => f.competencia === mes)
  const mesOk = /^\d{4}-\d{2}$/.test(mes) && mes <= mesHoje

  async function anexar() {
    if (!mesOk) { setErro('Escolha um mês até o mês atual.'); return }
    if (!arquivo) { setErro('Anexe a foto ou o PDF do fechamento assinado.'); return }
    if (!assinadoPor.trim()) { setErro('Informe quem assinou pela clínica.'); return }
    setSalvando(true); setErro('')
    try {
      const fd = new FormData()
      fd.append('mes', mes)
      fd.append('arquivo', arquivo)
      fd.append('assinado_por', assinadoPor.trim())
      if (obs.trim()) fd.append('observacao', obs.trim())
      const res = await fetch(`/api/admin/financeiro-clinicas/clinica/${clinicaId}/fechamento`, { method: 'POST', body: fd })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao anexar')); return }
      setAnexando(false); setArquivo(null); setAssinadoPor(''); setObs(''); setInputKey(k => k + 1)
      onAtualizado(`Fechamento de ${nomeMes(mes)} guardado.`)
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-gray-50 rounded-xl px-4 py-4 space-y-3">
        <div className="flex items-end gap-3 flex-wrap">
          <div>
            <label className={LABEL}>Mês do fechamento</label>
            <input type="month" max={mesHoje} value={mes} onChange={e => { setMes(e.target.value); setErro('') }} className={INPUT} />
          </div>
          {mesOk ? (
            <>
              <a href={urlFechamentoPdf(clinicaId, mes)} target="_blank" rel="noopener noreferrer" className={`px-4 py-2 ${BTN_PRIMARIO}`}>
                Baixar fechamento (PDF)
              </a>
              <a href={urlFechamentoPdf(clinicaId, mes, true)} target="_blank" rel="noopener noreferrer" className={`px-4 py-2 ${BTN_SECUNDARIO}`}>
                Baixar com comprovantes
              </a>
            </>
          ) : (
            <span className="text-xs text-red-600">Escolha um mês até o mês atual.</span>
          )}
          {!anexando && (
            <button onClick={() => setAnexando(true)} className={`px-4 py-2 ${BTN_SECUNDARIO}`}>Anexar fechamento assinado</button>
          )}
        </div>
        <p className="text-[11px] text-gray-500">
          O PDF traz o extrato do mês de cada conta (repasse, comissões e, se houver, aluguel) para a clínica conferir e assinar.
          <strong> Com comprovantes</strong>, vêm junto no mesmo arquivo a lista dos pagamentos do mês e cada comprovante: clique no número do PIX para abrir.
        </p>
        {jaTem && (
          <p className="text-xs text-green-700 font-semibold">
            ✓ O fechamento de {nomeMes(mes)} já está guardado (assinado por {jaTem.assinado_por ?? '—'}).
          </p>
        )}

        {anexando && (
          <div className="border-t border-gray-200 pt-3 space-y-3">
            <div>
              <label className={LABEL}>Foto ou PDF do fechamento assinado ({nomeMes(mes)}) *</label>
              <input key={inputKey} type="file" accept={TIPOS_ARQUIVO} onChange={e => setArquivo(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-white file:text-gray-700 file:text-xs file:font-semibold" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={LABEL}>Quem assinou pela clínica *</label>
                <input value={assinadoPor} onChange={e => setAssinadoPor(e.target.value)} maxLength={200} className={INPUT} placeholder="Nome de quem assinou" />
              </div>
              <div>
                <label className={LABEL}>Observação</label>
                <input value={obs} onChange={e => setObs(e.target.value)} maxLength={500} className={INPUT} placeholder="Opcional" />
              </div>
            </div>
            <Erro>{erro}</Erro>
            <div className="flex gap-2">
              <button onClick={() => { setAnexando(false); setErro('') }} className={`px-4 py-2 ${BTN_SECUNDARIO}`}>Cancelar</button>
              <button onClick={anexar} disabled={salvando || !!jaTem} className={`px-4 py-2 ${BTN_PRIMARIO}`}>
                {salvando ? 'Anexando...' : 'Guardar fechamento assinado'}
              </button>
            </div>
          </div>
        )}
        {!anexando && <Erro>{erro}</Erro>}
      </div>

      <div>
        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Fechamentos guardados</h3>
        {fechamentos.length === 0 ? (
          <p className="text-sm text-gray-400 py-4">Nenhum fechamento assinado guardado ainda.</p>
        ) : (
          <div className="border border-gray-100 rounded-xl divide-y divide-gray-50">
            {fechamentos.map(f => (
              <div key={f.id} className="px-4 py-2.5 flex items-center gap-3 text-sm flex-wrap">
                <span className="font-semibold text-[#19202d] w-36 capitalize">{nomeMes(f.competencia)}</span>
                <span className="text-xs text-gray-500 flex-1">
                  Assinado por {f.assinado_por ?? '—'} · guardado em {fmtDataHora(f.criado_em)}{f.criado_por_nome ? ` por ${f.criado_por_nome}` : ''}
                  {f.observacao && ` · ${f.observacao}`}
                </span>
                <a href={urlFechamentoArquivo(f.id)} target="_blank" rel="noopener noreferrer" className="text-xs text-[#8a6e36] hover:underline font-semibold">
                  Abrir arquivo
                </a>
                <button onClick={() => setRemover(f)} className="text-xs text-red-500 hover:text-red-700 font-semibold">Remover</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {remover && (
        <ModalRemoverFechamento fechamento={remover} onClose={() => setRemover(null)}
          onFeito={msg => { setRemover(null); onAtualizado(msg) }} />
      )}
    </div>
  )
}
