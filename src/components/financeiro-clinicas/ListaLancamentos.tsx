'use client'

// Lista de lançamentos (aba Comprovantes): data, conta, forma, valor, status,
// quem lançou. Ações: abrir comprovante, imprimir recibo (dinheiro), anexar
// recibo assinado (dinheiro aguardando), anexos extras e cancelar (com motivo).

import Link from 'next/link'
import { useState } from 'react'
import CampoAnexoExtra from './CampoAnexoExtra'
import { NOME_CONTA } from '@/lib/financeiro-clinicas/regras'
import type { LancamentoView } from '@/lib/financeiro-clinicas/dados'
import {
  ANEXO_VAZIO, ROTULO_SITUACAO, TIPOS_ARQUIVO, acoesDoLancamento, brl, fmtData, fmtDataHora, rotuloForma, situacaoDoLancamento,
  enviarAnexoExtra, urlAnexoExtra, urlComprovante, urlRecibo, type SituacaoLancamento,
} from './util'
import { BTN_PRIMARIO, BTN_SECUNDARIO, Erro, INPUT, LABEL, Modal, erroDaResposta } from './ui'

export type ItemLancamento = LancamentoView & { clinica_nome?: string }

const COR_SITUACAO: Record<SituacaoLancamento, string> = {
  aguardando: 'bg-amber-100 text-amber-800 border-amber-200',
  confirmado: 'bg-green-50 text-green-700 border-green-200',
  cancelado:  'bg-gray-100 text-gray-500 border-gray-200',
}

function ModalCancelar({ item, onClose, onFeito }: { item: ItemLancamento; onClose: () => void; onFeito: (msg: string) => void }) {
  const [motivo, setMotivo] = useState('')
  const [ciente, setCiente] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function cancelar() {
    if (!motivo.trim()) { setErro('Informe o motivo do cancelamento.'); return }
    if (!ciente) { setErro('Confirme que quer cancelar.'); return }
    setSalvando(true); setErro('')
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/lancamentos/${item.id}/cancelar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: motivo.trim() }),
      })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao cancelar')); return }
      const j = await res.json().catch(() => ({})) as { aviso?: string }
      onFeito(`${item.grupo_id ? 'PIX dividido cancelado por inteiro' : 'Lançamento cancelado'}.${j.aviso ? ` ${j.aviso}` : ''}`)
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal titulo="Cancelar lançamento" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">
          Cancelar <strong>{brl(item.valor)}</strong> ({rotuloForma(item)}) de {fmtData(item.data)} em <strong>{NOME_CONTA[item.conta]}</strong>?
          O lançamento sai do saldo, mas continua no histórico.
        </p>
        {item.grupo_id && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Este lançamento é parte de um PIX dividido de <strong>{brl(item.grupo_total)}</strong>. O PIX inteiro será cancelado:
            todas as contas e os descontos.
          </p>
        )}
        <div>
          <label className={LABEL}>Motivo *</label>
          <input autoFocus value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={500} className={INPUT}
            placeholder="Ex.: valor digitado errado" />
        </div>
        <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
          <input type="checkbox" checked={ciente} onChange={e => setCiente(e.target.checked)} />
          Sim, quero cancelar este lançamento
        </label>
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Voltar</button>
          <button onClick={cancelar} disabled={salvando || !motivo.trim() || !ciente}
            className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
            {salvando ? 'Cancelando...' : 'Cancelar lançamento'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function ModalAnexarAssinado({ item, onClose, onFeito }: { item: ItemLancamento; onClose: () => void; onFeito: (msg: string) => void }) {
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [assinadoPor, setAssinadoPor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function anexar() {
    if (!arquivo) { setErro('Anexe a foto ou o PDF do recibo assinado.'); return }
    if (!assinadoPor.trim()) { setErro('Informe quem assinou o recibo pela clínica.'); return }
    setSalvando(true); setErro('')
    try {
      const fd = new FormData()
      fd.append('arquivo', arquivo)
      fd.append('assinado_por', assinadoPor.trim())
      const res = await fetch(`/api/admin/financeiro-clinicas/lancamentos/${item.id}/recibo-assinado`, { method: 'POST', body: fd })
      const j = await res.json().catch(() => ({})) as { error?: string; duplicado_id?: number; aviso?: string }
      if (!res.ok) {
        setErro(j.duplicado_id ? `${j.error ?? 'Arquivo já usado.'} (lançamento nº ${j.duplicado_id})` : j.error ?? `Erro ao anexar (erro ${res.status}).`)
        return
      }
      onFeito(`Recibo assinado anexado; o pagamento agora conta no saldo.${j.aviso ? ` ${j.aviso}` : ''}`)
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal titulo="Anexar recibo assinado" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">
          Pagamento em dinheiro de <strong>{brl(item.valor)}</strong> em {fmtData(item.data)} ({NOME_CONTA[item.conta]}).
          Depois de anexar, ele passa a contar no saldo.
        </p>
        <div>
          <label className={LABEL}>Foto ou PDF do recibo assinado *</label>
          <input type="file" accept={TIPOS_ARQUIVO} onChange={e => setArquivo(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-gray-100 file:text-gray-700 file:text-xs file:font-semibold" />
        </div>
        <div>
          <label className={LABEL}>Quem assinou pela clínica *</label>
          <input value={assinadoPor} onChange={e => setAssinadoPor(e.target.value)} maxLength={200} className={INPUT} placeholder="Nome de quem assinou" />
        </div>
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Cancelar</button>
          <button onClick={anexar} disabled={salvando} className={`flex-1 py-2.5 ${BTN_PRIMARIO}`}>
            {salvando ? 'Anexando...' : 'Anexar recibo'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function ModalAnexoExtra({ item, onClose, onFeito }: { item: ItemLancamento; onClose: () => void; onFeito: (msg: string) => void }) {
  const [anexo, setAnexo] = useState(ANEXO_VAZIO)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function salvar() {
    setSalvando(true); setErro('')
    const falha = await enviarAnexoExtra(item.id, anexo)
    setSalvando(false)
    if (falha) setErro(falha)
    else onFeito('Anexo extra guardado.')
  }

  return (
    <Modal titulo="Anexo extra" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">
          Guarde junto do pagamento de <strong>{brl(item.grupo_total ?? item.valor)}</strong> em {fmtData(item.data)} um print
          ou documento que explique a conta. Não muda valores nem saldo.
        </p>
        <CampoAnexoExtra anexo={anexo} onMudar={setAnexo} />
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Cancelar</button>
          <button onClick={salvar} disabled={salvando} className={`flex-1 py-2.5 ${BTN_PRIMARIO}`}>
            {salvando ? 'Anexando...' : 'Anexar'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function ModalRemoverAnexo({ item, arquivo, descricao, onClose, onFeito }: {
  item: ItemLancamento; arquivo: string; descricao: string; onClose: () => void; onFeito: (msg: string) => void
}) {
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function remover() {
    setSalvando(true); setErro('')
    try {
      const res = await fetch(urlAnexoExtra(item.id, arquivo), { method: 'DELETE' })
      if (!res.ok) { setErro(await erroDaResposta(res, 'Erro ao remover')); return }
      onFeito('Anexo extra removido.')
    } catch {
      setErro('Erro de conexão. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal titulo="Remover anexo extra" onClose={onClose}>
      <div className="p-6 space-y-4">
        <p className="text-sm text-gray-600">Remover <strong>{descricao}</strong>? O pagamento e o comprovante continuam como estão.</p>
        <Erro>{erro}</Erro>
        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Voltar</button>
          <button onClick={remover} disabled={salvando}
            className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
            {salvando ? 'Removendo...' : 'Remover anexo'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default function ListaLancamentos({ itens, mostrarClinica, onAtualizado, vazio }: {
  itens: ItemLancamento[]
  mostrarClinica?: boolean
  /** Depois de cancelar/anexar: mensagem e recarregar. */
  onAtualizado: (msg: string) => void
  vazio?: string
}) {
  const [cancelar, setCancelar] = useState<ItemLancamento | null>(null)
  const [anexar,   setAnexar]   = useState<ItemLancamento | null>(null)
  const [extra,    setExtra]    = useState<ItemLancamento | null>(null)
  const [remover,  setRemover]  = useState<{ item: ItemLancamento; arquivo: string; descricao: string } | null>(null)

  if (itens.length === 0) {
    return <p className="text-center text-sm text-gray-400 py-10">{vazio ?? 'Nenhum lançamento.'}</p>
  }

  return (
    <>
      <div className="divide-y divide-gray-50">
        {itens.map(l => {
          const sit = situacaoDoLancamento(l)
          const a = acoesDoLancamento(l)
          return (
            <div key={l.id} className={`px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm ${
              sit === 'aguardando' ? 'bg-amber-50/50' : sit === 'cancelado' ? 'bg-gray-50/60' : ''
            }`}>
              <span className="text-xs text-gray-500 w-20 shrink-0">{fmtData(l.data)}</span>
              <div className="flex-1 min-w-[12rem]">
                <p className={`font-medium ${sit === 'cancelado' ? 'text-gray-400 line-through' : 'text-[#19202d]'}`}>
                  {mostrarClinica && l.clinica_nome && (
                    <Link href={`/admin/financeiro-clinicas/${l.clinica_id}`} className="hover:underline">{l.clinica_nome} · </Link>
                  )}
                  {NOME_CONTA[l.conta]} · {rotuloForma(l)}
                  {l.tipo === 'desconto' && l.observacao && `: ${l.observacao}`}
                </p>
                {l.grupo_id && <p className="text-[11px] text-[#8a6e36] font-semibold">Parte de um PIX de {brl(l.grupo_total)}</p>}
                <p className="text-[11px] text-gray-400">
                  {l.criado_por_nome ? `Lançado por ${l.criado_por_nome}` : 'Lançado'} em {fmtDataHora(l.criado_em)}
                  {l.assinado_por && ` · assinado por ${l.assinado_por}`}
                  {l.pix_id_transacao && ` · ID ${l.pix_id_transacao}`}
                  {l.tipo !== 'desconto' && l.observacao && ` · ${l.observacao}`}
                </p>
                {l.tipo !== 'desconto' && l.anexos.map(x => (
                  <p key={x.arquivo} className="text-[11px] text-gray-600">
                    📎 <a href={urlAnexoExtra(l.id, x.arquivo)} target="_blank" rel="noopener noreferrer" className="text-[#8a6e36] hover:underline font-semibold">{x.descricao}</a>
                    {x.para_clinica ? ' · vai no fechamento da clínica' : ' · interno'}
                    {a.anexarExtra && (
                      <button onClick={() => setRemover({ item: l, arquivo: x.arquivo, descricao: x.descricao })} className="ml-2 text-red-500 hover:text-red-700">remover</button>
                    )}
                  </p>
                ))}
                {l.cancelado_em && (
                  <p className="text-[11px] text-orange-600">
                    Cancelado em {fmtDataHora(l.cancelado_em)}{l.cancelado_por_nome ? ` por ${l.cancelado_por_nome}` : ''}: {l.cancelado_motivo}
                  </p>
                )}
              </div>
              <span className={`font-semibold whitespace-nowrap ${sit === 'cancelado' ? 'text-gray-400 line-through' : sit === 'aguardando' ? 'text-gray-500' : 'text-[#19202d]'}`}>
                {brl(l.valor)}
              </span>
              <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border whitespace-nowrap ${COR_SITUACAO[sit]}`}>
                {ROTULO_SITUACAO[sit]}
              </span>
              <div className="flex items-center gap-3 flex-wrap justify-end w-full sm:w-auto">
                {a.verComprovante && (
                  <a href={urlComprovante(l.id)} target="_blank" rel="noopener noreferrer" className="text-xs text-[#8a6e36] hover:underline font-semibold">
                    Ver comprovante
                  </a>
                )}
                {a.imprimirRecibo && (
                  <a href={urlRecibo(l.id)} target="_blank" rel="noopener noreferrer" className="text-xs text-[#8a6e36] hover:underline font-semibold">
                    Imprimir recibo
                  </a>
                )}
                {a.anexarAssinado && (
                  <button onClick={() => setAnexar(l)} className="text-xs bg-[#19202d] hover:bg-[#232d3f] text-white font-semibold px-3 py-1.5 rounded-lg transition">
                    Anexar recibo assinado
                  </button>
                )}
                {a.anexarExtra && (
                  <button onClick={() => setExtra(l)} className="text-xs text-[#8a6e36] hover:underline font-semibold">+ Anexo extra</button>
                )}
                {a.cancelar && (
                  <button onClick={() => setCancelar(l)} className="text-xs text-red-500 hover:text-red-700 font-semibold">Cancelar</button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {cancelar && (
        <ModalCancelar item={cancelar} onClose={() => setCancelar(null)}
          onFeito={msg => { setCancelar(null); onAtualizado(msg) }} />
      )}
      {extra && (
        <ModalAnexoExtra item={extra} onClose={() => setExtra(null)}
          onFeito={msg => { setExtra(null); onAtualizado(msg) }} />
      )}
      {remover && (
        <ModalRemoverAnexo {...remover} onClose={() => setRemover(null)}
          onFeito={msg => { setRemover(null); onAtualizado(msg) }} />
      )}
      {anexar && (
        <ModalAnexarAssinado item={anexar} onClose={() => setAnexar(null)}
          onFeito={msg => { setAnexar(null); onAtualizado(msg) }} />
      )}
    </>
  )
}
