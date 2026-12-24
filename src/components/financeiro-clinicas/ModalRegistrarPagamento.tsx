'use client'

// Modal "Registrar pagamento" de uma conta da clínica (repasse, comissões ou
// aluguel). PIX exige o comprovante, que é lido pela IA para preencher valor,
// data e ID da transação. Dinheiro nasce "aguardando assinatura" e oferece o
// recibo para imprimir; se o recibo assinado já estiver em mãos, dá para anexar
// na hora. Pagamento anterior ao sistema e saldo inicial são a carga do que
// aconteceu antes, com observação obrigatória. Um PIX pode ser dividido entre
// contas do mesmo sentido e ter descontos (PartesPix.tsx). Saldo inicial só no aluguel: em
// repasse e comissões os exames pendentes já entram sozinhos na conta.

import { useMemo, useRef, useState } from 'react'
import { parseMoeda } from '@/lib/moeda'
import { NOME_CONTA, SENTIDO_CONTA, type Conta } from '@/lib/financeiro-clinicas/regras'
import { AVISO_FALHA_LEITURA, type ContextoAvaliacao } from '@/lib/financeiro-clinicas/avaliar-leitura'
import type { LeituraComprovante } from '@/lib/financeiro-clinicas/leitura-comprovante'
import { contasDoMesmoSentido } from '@/lib/financeiro-clinicas/pix-dividido'
import {
  ANEXO_VAZIO, NOTA_EXAMES_PENDENTES, TIPOS_ARQUIVO, enviarAnexoExtra, avisosDaLeitura, brl, duplicidadeBloqueia, duplicidadeDaResposta, fmtData,
  controleDeRequisicoes, mesclarLeitura, opcoesDaConta, prepararLancamento, prepararPixDividido, urlRecibo, valorParaCampo,
  type CampoLido, type CamposLidos, type Duplicidade, type FormPixDividido, type OpcaoPagamento,
} from './util'
import PartesPix from './PartesPix'
import CampoAnexoExtra from './CampoAnexoExtra'
import { BTN_PRIMARIO, BTN_SECUNDARIO, Erro, INPUT, LABEL, Modal, erroDaResposta } from './ui'

const OPCOES: { id: OpcaoPagamento; titulo: string; explicacao: string }[] = [
  { id: 'pix', titulo: 'PIX', explicacao: 'Anexe o comprovante do PIX. O sistema lê o valor, a data e o ID da transação.' },
  { id: 'dinheiro', titulo: 'Dinheiro', explicacao: 'Fica "aguardando assinatura" até anexar a foto do recibo assinado pela clínica.' },
  {
    id: 'pagamento_anterior', titulo: 'Pagamento anterior ao sistema',
    explicacao: 'Um pagamento que já aconteceu antes de usarmos o sistema. Abate a conta, sem comprovante. Diga na observação como e quando foi pago.',
  },
  {
    id: 'saldo_inicial', titulo: 'Saldo inicial',
    explicacao: 'Dívida anterior ao sistema; é abatida antes de tudo.',
  },
]

function contextoAvaliacao(conta: Conta, valor: string, data: string, clinicaNome: string, hoje: string): ContextoAvaliacao {
  const n = parseMoeda(valor)
  return { valorDigitado: Number.isFinite(n) ? n : null, dataDigitada: data || null, conta, clinicaNome, hoje }
}

function rotuloConta(c: Conta): string {
  return `${NOME_CONTA[c]} — ${SENTIDO_CONTA[c] === 'clinica_para_biopet' ? 'clínica paga à BioPet' : 'BioPet paga à clínica'}`
}

interface Props {
  clinicaId:    number
  clinicaNome:  string
  contaInicial: Conta
  temAluguel:   boolean
  /** Quanto está em aberto em cada conta (ajuda a dividir o PIX). */
  abertos?:     Partial<Record<Conta, number>>
  hoje:         string
  onClose:      () => void
  /** Chamado depois de salvar (recarregar os dados da tela). */
  onSalvo:      (mensagem: string) => void
}

export default function ModalRegistrarPagamento({ clinicaId, clinicaNome, contaInicial, temAluguel, abertos, hoje, onClose, onSalvo }: Props) {
  const [conta,       setConta]       = useState<Conta>(contaInicial)
  const [opcao,       setOpcao]       = useState<OpcaoPagamento>('pix')
  // Valor, data e ID PIX juntos: a leitura da IA preenche os três de uma vez
  const [campos,      setCampos]      = useState<CamposLidos>({ valor: '', data: hoje, pixId: '' })
  const [observacao,  setObservacao]  = useState('')
  const [assinadoPor, setAssinadoPor] = useState('')
  const [arquivo,     setArquivo]     = useState<File | null>(null)
  const [anexarAgora, setAnexarAgora] = useState(false)
  const [leitura,     setLeitura]     = useState<LeituraComprovante | null>(null)
  const [lido,        setLido]        = useState(false)
  const [avisosApi,   setAvisosApi]   = useState<string[]>([])
  // Valor/data/conta mandados ao /comprovantes/ler (null = a chamada falhou)
  const [envio,       setEnvio]       = useState<ContextoAvaliacao | null>(null)
  const [duplicado,   setDuplicado]   = useState<Duplicidade | null>(null)
  const [lendo,       setLendo]       = useState(false)
  const [dividir,     setDividir]     = useState(false)
  const [divisao,     setDivisao]     = useState<Pick<FormPixDividido, 'partes' | 'descontos'>>({ partes: {}, descontos: [] })
  const [extra,       setExtra]       = useState(ANEXO_VAZIO)
  const [salvando,    setSalvando]    = useState(false)
  const [erro,        setErro]        = useState('')
  // Dinheiro salvo aguardando assinatura: segunda tela com o recibo
  const [reciboId,    setReciboId]    = useState<number | null>(null)
  // Campos que a usuária mexeu: a leitura da IA não sobrescreve esses
  const editados = useRef<Partial<Record<CampoLido, boolean>>>({})
  // Só vale a resposta da última leitura (trocar de arquivo rápido)
  const leituras = useRef(controleDeRequisicoes())

  const { valor, data, pixId } = campos
  const contas: Conta[] = temAluguel ? ['repasse', 'comissao', 'aluguel'] : ['repasse', 'comissao']
  // Contas que podem dividir este PIX: mesmo sentido, e aluguel só com contrato
  const contasDivisao = contasDoMesmoSentido(conta).filter(c => contas.includes(c))
  const dividido = opcao === 'pix' && dividir
  const opcoes = OPCOES.filter(o => opcoesDaConta(conta).includes(o.id))
  const opcaoAtual = OPCOES.find(o => o.id === opcao)!
  const usaArquivo = opcao === 'pix' || (opcao === 'dinheiro' && anexarAgora)

  function editar(c: CampoLido, v: string) {
    editados.current[c] = true
    setCampos(atual => ({ ...atual, [c]: v }))
  }

  // Avisos da leitura recalculados com o que está digitado agora, mais os da
  // API que a tela não recalcula (sem repetir texto)
  const avisos = useMemo(() => {
    if (opcao !== 'pix' || !lido) return []
    return avisosDaLeitura({ leitura, avisosApi, envio, agora: contextoAvaliacao(conta, valor, data, clinicaNome, hoje) })
  }, [opcao, lido, leitura, avisosApi, envio, valor, data, conta, clinicaNome, hoje])

  function limparLeitura() {
    leituras.current.iniciar() // descarta leitura em andamento
    setLeitura(null); setLido(false); setAvisosApi([]); setEnvio(null); setDuplicado(null); setLendo(false)
  }

  function trocarConta(c: Conta) {
    setConta(c); setDividir(false)
    // Saldo inicial só existe no aluguel
    if (!opcoesDaConta(c).includes(opcao)) trocarOpcao('pix')
  }

  function alternarDivisao(ligar: boolean) {
    setDividir(ligar); setErro('')
    // Começa com a conta escolhida; o que faltar a usuária completa
    if (ligar) setDivisao({ partes: { [conta]: (abertos?.[conta] ?? 0) > 0 ? valorParaCampo(abertos![conta]) : valor }, descontos: [] })
  }

  function trocarOpcao(o: OpcaoPagamento) {
    setOpcao(o); setErro(''); setDividir(false)
    setArquivo(null); limparLeitura()
    setAnexarAgora(false)
    editados.current.pixId = false
    setCampos(atual => ({ ...atual, pixId: '' }))
  }

  async function escolherArquivo(f: File | null) {
    setArquivo(f); setErro(''); limparLeitura()
    if (!f || opcao !== 'pix') return
    const vale = leituras.current.iniciar()
    const ctxEnvio = contextoAvaliacao(conta, valor, data, clinicaNome, hoje)
    setLendo(true)
    try {
      const fd = new FormData()
      fd.append('arquivo', f)
      fd.append('clinica_id', String(clinicaId))
      fd.append('conta', conta)
      if (valor.trim()) fd.append('valor', valor.trim())
      if (data) fd.append('data', data)
      const res = await fetch('/api/admin/financeiro-clinicas/comprovantes/ler', { method: 'POST', body: fd })
      if (!vale()) return
      if (!res.ok) {
        const msg = await erroDaResposta(res, 'Não consegui ler o comprovante')
        if (vale()) setErro(msg)
        return
      }
      const j = await res.json() as {
        leitura: LeituraComprovante | null; avisos?: string[]; duplicado_id?: number | null; duplicado_por?: string | null
      }
      if (!vale()) return
      setLeitura(j.leitura); setAvisosApi(j.avisos ?? []); setEnvio(ctxEnvio); setLido(true)
      setDuplicado(duplicidadeDaResposta(j, j.leitura))
      // Só preenche o que está vazio ou que a usuária ainda não mexeu
      setCampos(atual => mesclarLeitura(atual, editados.current, j.leitura))
    } catch {
      if (!vale()) return
      // A falha vira aviso ("confira os dados à mão"), sem travar o formulário
      setAvisosApi([AVISO_FALHA_LEITURA]); setEnvio(null); setLido(true)
    } finally {
      if (vale()) setLendo(false)
    }
  }

  const travadoPorDuplicado = opcao === 'pix' && duplicidadeBloqueia(duplicado, pixId)

  async function salvar() {
    setErro('')
    if (travadoPorDuplicado && duplicado) { setErro(`Esse comprovante já foi lançado (lançamento nº ${duplicado.id}).`); return }
    const p = dividido
      ? prepararPixDividido({ ...divisao, valorPix: valor, data, observacao, pixId, temArquivo: !!arquivo }, contasDivisao, clinicaId, hoje)
      : prepararLancamento({
          opcao, conta, valor, data, observacao, pixId, assinadoPor, temArquivo: usaArquivo && !!arquivo,
        }, clinicaId, hoje)
    if (p.erro !== null) { setErro(p.erro); return }
    const temExtra = opcao === 'pix' && !!extra.arquivo
    if (temExtra && !extra.descricao.trim()) { setErro('Diga o que é o anexo extra.'); return }

    const fd = new FormData()
    for (const [k, v] of Object.entries(p.campos)) if (v !== undefined) fd.append(k, v)
    if (usaArquivo && arquivo) fd.append('arquivo', arquivo)
    if (opcao === 'pix' && leitura) fd.append('leitura_ia', JSON.stringify(leitura))

    setSalvando(true)
    try {
      const res = await fetch(`/api/admin/financeiro-clinicas/lancamentos${dividido ? '/dividido' : ''}`, { method: 'POST', body: fd })
      const j = await res.json().catch(() => ({})) as { error?: string; duplicado_id?: number; id?: number; ids?: number[]; status?: string; aviso?: string }
      if (!res.ok) {
        setErro(j.duplicado_id
          ? `${j.error ?? 'Esse comprovante já foi lançado.'} (lançamento nº ${j.duplicado_id})`
          : j.error ?? `Erro ao registrar (erro ${res.status}).`)
        return
      }
      let aviso = j.aviso ? ` ${j.aviso}` : ''
      const novoId = j.id ?? j.ids?.[0]
      if (temExtra && novoId) {
        // O pagamento já está salvo: falha aqui vira aviso, não erro
        const falha = await enviarAnexoExtra(novoId, extra)
        if (falha) aviso += ` ⚠ O anexo extra não foi guardado (${falha}) Anexe de novo na aba Comprovantes.`
      }
      if (j.status === 'aguardando_assinatura' && j.id) {
        setReciboId(j.id)
        onSalvo(`Pagamento em dinheiro registrado, aguardando o recibo assinado.${aviso}`)
        return
      }
      onSalvo(dividido ? `PIX dividido registrado.${aviso}` : `Lançamento registrado em ${NOME_CONTA[conta]}.${aviso}`)
      onClose()
    } catch {
      setErro('Erro de conexão ao registrar. Tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  if (reciboId) {
    return (
      <Modal titulo="Pagamento em dinheiro registrado" onClose={onClose}>
        <div className="p-6 space-y-4">
          <p className="text-sm text-gray-600">
            O pagamento de <strong>{brl(parseMoeda(valor))}</strong> em {fmtData(data)} ficou <strong>aguardando assinatura</strong> e
            ainda não entra no saldo.
          </p>
          <ol className="text-sm text-gray-600 list-decimal pl-5 space-y-1">
            <li>Imprima o recibo e peça para a clínica assinar.</li>
            <li>Tire uma foto do recibo assinado.</li>
            <li>Em <strong>Comprovantes</strong>, clique em <strong>Anexar recibo assinado</strong>.</li>
          </ol>
          <div className="flex gap-3">
            <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Fechar</button>
            <a href={urlRecibo(reciboId)} target="_blank" rel="noopener noreferrer"
              className={`flex-1 py-2.5 text-center ${BTN_PRIMARIO}`}>
              🖨️ Imprimir recibo
            </a>
          </div>
        </div>
      </Modal>
    )
  }

  const bloqueado = salvando || lendo || (opcao === 'pix' && (!arquivo || travadoPorDuplicado))

  return (
    <Modal titulo={`Registrar pagamento — ${clinicaNome}`} onClose={onClose} largo>
      <div className="p-6 space-y-4">
        <div>
          <label className={LABEL}>Conta</label>
          <select value={conta} onChange={e => trocarConta(e.target.value as Conta)} className={INPUT}>
            {contas.map(c => <option key={c} value={c}>{rotuloConta(c)}</option>)}
          </select>
        </div>

        <div>
          <label className={LABEL}>Como foi</label>
          <div className={`grid grid-cols-2 gap-2 ${opcoes.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
            {opcoes.map(o => (
              <button key={o.id} type="button" onClick={() => trocarOpcao(o.id)}
                className={`px-3 py-2 rounded-lg text-xs font-bold border transition ${
                  opcao === o.id ? 'bg-[#19202d] text-white border-[#19202d]' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                }`}>
                {o.titulo}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-gray-500 mt-1.5">{opcaoAtual.explicacao}</p>
          {conta !== 'aluguel' && <p className="text-[11px] text-gray-400 mt-1">{NOTA_EXAMES_PENDENTES}</p>}
        </div>

        {opcao === 'pix' && (
          <div>
            <label className={LABEL}>Comprovante do PIX *</label>
            <input type="file" accept={TIPOS_ARQUIVO} onChange={e => escolherArquivo(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-gray-100 file:text-gray-700 file:text-xs file:font-semibold" />
            {lendo && <p className="text-xs text-gray-500 mt-1.5">Lendo o comprovante...</p>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>{dividido ? 'Valor total do PIX (R$) *' : 'Valor (R$) *'}</label>
            <input inputMode="decimal" value={valor} onChange={e => editar('valor', e.target.value)}
              placeholder="1.500,00" className={INPUT + ' text-right font-semibold'} />
          </div>
          <div>
            <label className={LABEL}>Data *</label>
            <input type="date" max={hoje} value={data} onChange={e => editar('data', e.target.value)} className={INPUT} />
          </div>
        </div>

        {opcao === 'pix' && (
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={dividir} onChange={e => alternarDivisao(e.target.checked)} />
            {contasDivisao.length > 1 ? 'Este PIX paga mais de uma conta ou teve desconto' : 'Este PIX teve desconto'}
          </label>
        )}
        {dividido && (
          <PartesPix contas={contasDivisao} abertos={abertos ?? {}} divisao={divisao} valorPix={valor} onMudar={setDivisao} />
        )}

        {opcao === 'pix' && (
          <div>
            <label className={LABEL}>ID da transação PIX</label>
            <input value={pixId} onChange={e => editar('pixId', e.target.value)} maxLength={200} className={INPUT}
              placeholder="Preenchido pela leitura do comprovante (pode editar)" />
          </div>
        )}

        {opcao === 'pix' && <CampoAnexoExtra anexo={extra} onMudar={setExtra} opcional />}

        {opcao === 'dinheiro' && (
          <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 space-y-3">
            <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input type="checkbox" checked={anexarAgora} onChange={e => { setAnexarAgora(e.target.checked); setArquivo(null) }} />
              Já tenho o recibo assinado pela clínica (anexar agora)
            </label>
            {anexarAgora && (
              <>
                <div>
                  <label className={LABEL}>Foto ou PDF do recibo assinado *</label>
                  <input type="file" accept={TIPOS_ARQUIVO} onChange={e => setArquivo(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-white file:text-gray-700 file:text-xs file:font-semibold" />
                </div>
                <div>
                  <label className={LABEL}>Quem assinou pela clínica *</label>
                  <input value={assinadoPor} onChange={e => setAssinadoPor(e.target.value)} maxLength={200} className={INPUT} placeholder="Nome de quem assinou" />
                </div>
              </>
            )}
          </div>
        )}

        <div>
          <label className={LABEL}>Observação{opcao === 'pagamento_anterior' || opcao === 'saldo_inicial' ? ' *' : ''}</label>
          <input value={observacao} onChange={e => setObservacao(e.target.value)} maxLength={500} className={INPUT}
            placeholder={opcao === 'pagamento_anterior' ? 'Ex.: pago em dinheiro em março, antes do sistema'
              : opcao === 'saldo_inicial' ? 'Ex.: aluguéis de setembro a novembro ainda não pagos'
              : 'Opcional'} />
        </div>

        {avisos.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 space-y-1">
            <p className="text-xs font-bold text-amber-800">Confira antes de salvar:</p>
            {avisos.map((a, i) => <p key={i} className="text-xs text-amber-800">⚠ {a}</p>)}
          </div>
        )}

        {opcao === 'pix' && duplicado && (travadoPorDuplicado ? (
          <Erro>
            {duplicado.por === 'arquivo'
              ? `Esse arquivo de comprovante já foi lançado (lançamento nº ${duplicado.id}). Não dá para lançar de novo.`
              : `O ID da transação PIX lido já está no lançamento nº ${duplicado.id}. Se a leitura errou o ID, corrija ou apague o campo.`}
            {contasDivisao.length > 1 && ` Se esse PIX pagou mais de uma conta, cancele o nº ${duplicado.id} e lance de novo marcando "Este PIX paga mais de uma conta".`}
          </Erro>
        ) : (
          <p className="text-[11px] text-gray-500">ID da transação alterado; o sistema confere de novo ao salvar.</p>
        ))}
        <Erro>{erro}</Erro>

        <div className="flex gap-3">
          <button onClick={onClose} className={`flex-1 py-2.5 ${BTN_SECUNDARIO}`}>Cancelar</button>
          <button onClick={salvar} disabled={bloqueado} className={`flex-1 py-2.5 ${BTN_PRIMARIO}`}>
            {salvando ? 'Salvando...' : 'Registrar pagamento'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
