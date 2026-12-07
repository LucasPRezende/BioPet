'use client'

import { useState } from 'react'
import { AVISO_MAX_CHARS, type AvisoEquipe } from '@/lib/avisos-equipe'

// Quadro de post-its da Agenda: recados entre as administradoras.
// Só é montado para admin (a API também barra quem não é).

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

function rotuloData(data: string, hoje: string): string {
  if (data === hoje) return 'Hoje'
  const [y, m, d] = data.split('-').map(Number)
  const dt = new Date(y, m - 1, d, 12)
  const amanha = new Date(`${hoje}T12:00:00`)
  amanha.setDate(amanha.getDate() + 1)
  if (dt.toDateString() === amanha.toDateString()) return 'Amanhã'
  return `${DIAS[dt.getDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}

function quando(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })
}

export default function AvisosEquipe({ avisos, hoje, diaSelecionado, onMudou }: {
  avisos: AvisoEquipe[]
  hoje: string
  diaSelecionado: string
  onMudou: () => void
}) {
  const [aberto,  setAberto]  = useState(false)
  const [texto,   setTexto]   = useState('')
  const [data,    setData]    = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro,    setErro]    = useState('')
  const [tirando, setTirando] = useState<number | null>(null)

  function abrirForm() {
    setTexto('')
    // Se está olhando outro dia na agenda, já sugere esse dia
    setData(diaSelecionado > hoje ? diaSelecionado : '')
    setErro('')
    setAberto(true)
  }

  async function salvar() {
    if (!texto.trim()) { setErro('Escreva o aviso.'); return }
    setSalvando(true)
    setErro('')
    const res = await fetch('/api/admin/avisos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto, data_aviso: data || null }),
    })
    setSalvando(false)
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      setErro(j.error ?? 'Não foi possível salvar.')
      return
    }
    setAberto(false)
    onMudou()
  }

  async function tirar(id: number) {
    if (!confirm('Tirar este aviso da agenda?')) return
    setTirando(id)
    await fetch(`/api/admin/avisos/${id}`, { method: 'DELETE' })
    setTirando(null)
    onMudou()
  }

  // Sem avisos e sem formulário: só uma linha discreta
  if (avisos.length === 0 && !aberto) {
    return (
      <button onClick={abrirForm}
        className="flex items-center gap-2 w-full px-3.5 py-2 rounded-xl border border-dashed border-gray-300 text-left text-xs text-gray-400 hover:text-[#8a6e36] hover:border-[#c4a35a] transition">
        <span>📌</span>
        <span className="font-semibold">Deixar um aviso para a equipe</span>
      </button>
    )
  }

  return (
    <div className="bg-white rounded-xl border shadow-sm overflow-hidden">
      <div className="h-1 bg-gold-stripe" />
      <div className="p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#19202d]">📌 Avisos da equipe</h3>
          {!aberto && (
            <button onClick={abrirForm}
              className="text-xs font-bold text-[#8a6e36] hover:underline">+ Novo aviso</button>
          )}
        </div>

        {aberto && (
          <div className="rounded-lg bg-[#fef9c3] border border-amber-200 p-3 space-y-2">
            <textarea
              autoFocus
              value={texto}
              onChange={e => setTexto(e.target.value)}
              maxLength={AVISO_MAX_CHARS}
              rows={3}
              placeholder="Ex.: Quarta chego às 10h, tenho médico."
              className="w-full resize-none rounded-md border border-amber-200 bg-white/70 px-2.5 py-2 text-sm text-[#19202d] outline-none focus:ring-2 focus:ring-[#c4a35a]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-amber-900">
                Para o dia
                <input type="date" value={data} min={hoje} onChange={e => setData(e.target.value)}
                  className="rounded-md border border-amber-200 bg-white/70 px-2 py-1 text-xs text-[#19202d]" />
              </label>
              {data
                ? <button onClick={() => setData('')} className="text-[11px] text-amber-800 hover:underline">sem data</button>
                : <span className="text-[11px] text-amber-800/70">(sem data: fica até alguém tirar)</span>}
              <span className="flex-1" />
              <button onClick={() => setAberto(false)} disabled={salvando}
                className="text-xs font-semibold text-gray-500 px-3 py-1.5 rounded-md hover:bg-amber-100">Cancelar</button>
              <button onClick={salvar} disabled={salvando}
                className="text-xs font-bold text-white bg-[#19202d] hover:bg-[#232d3f] px-3 py-1.5 rounded-md disabled:opacity-60">
                {salvando ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
            {erro && <p className="text-xs text-red-600">{erro}</p>}
          </div>
        )}

        {avisos.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {avisos.map(a => {
              const doDia = a.data_aviso === diaSelecionado
              const ehHoje = a.data_aviso === hoje
              return (
                <div key={a.id}
                  className={`relative rounded-lg border px-3 py-2.5 pr-7 bg-[#fef9c3] border-amber-200 ${
                    doDia ? 'ring-2 ring-[#c4a35a] ring-offset-1' : ''
                  } ${tirando === a.id ? 'opacity-50' : ''}`}>
                  <button onClick={() => tirar(a.id)} disabled={tirando === a.id}
                    title="Tirar aviso"
                    className="absolute top-1.5 right-1.5 w-5 h-5 rounded text-amber-700/60 hover:text-red-600 hover:bg-amber-100 text-sm leading-none">×</button>
                  <p className="text-sm text-[#19202d] whitespace-pre-wrap break-words">{a.texto}</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {a.data_aviso && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        ehHoje ? 'bg-[#19202d] text-white' : 'bg-amber-200/70 text-amber-900'
                      }`}>
                        {rotuloData(a.data_aviso, hoje)}
                      </span>
                    )}
                    <span className="text-[10px] text-amber-900/60">
                      {a.autor_nome ?? '—'} · {quando(a.criado_em)}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
