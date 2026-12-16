'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { buildWhatsAppUrl } from '@/lib/biopet-info'
import type { ExameItem } from '@/lib/exames-catalogo'
import { WaIcon } from './WaIcon'

export function HeroExamSelector({ exames }: { exames: ExameItem[] }) {
  const [selectedSlug, setSelectedSlug] = useState(exames[0]?.slug ?? '')
  const selected = exames.find((e) => e.slug === selectedSlug) ?? exames[0]

  if (!selected) return null

  const waLink = buildWhatsAppUrl(
    `Olá! Gostaria de agendar ${selected.title} na BioPet em Volta Redonda.`
  )

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
      {/* Coluna esquerda: proposta de valor + chips de exame */}
      <div className="lg:col-span-7 space-y-4 sm:space-y-6 text-left">
        <div className="inline-flex flex-wrap items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#c4a35a]/15 border border-[#c4a35a]/35 text-[#e0c07a] text-xs font-semibold">
          <span>Niterói, Volta Redonda – RJ</span>
          <span aria-hidden="true" className="opacity-50">•</span>
          <span>Dentro da Clive</span>
        </div>

        <div className="space-y-3">
          <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight leading-[1.15] text-white">
            Laboratório Veterinário e Diagnóstico por Imagem em Volta Redonda
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
            Estrutura dedicada exclusivamente a exames laboratoriais e por imagem para cães e gatos.
            Atendemos tutores encaminhados e clínicas parceiras de todo o Sul Fluminense com
            precisão e atendimento humanizado.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#e0c07a]">
            Desde 2014
          </span>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#e0c07a]">
            Laudos em até 48h
          </span>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#e0c07a]">
            Seg–Sex 9h às 16h
          </span>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#e0c07a]">
            Fins de semana sob agenda
          </span>
        </div>

        <div className="space-y-2.5 pt-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c4a35a]">
            Qual exame seu pet precisa? Selecione para ver preparo e agendar:
          </p>
          <div className="flex flex-wrap gap-1.5 sm:gap-2" role="tablist" aria-label="Seleção rápida de exames">
            {exames.map((exame) => {
              const active = exame.slug === selected.slug
              return (
                <button
                  key={exame.slug}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedSlug(exame.slug)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#c4a35a] text-[#19202d] shadow-md'
                      : 'bg-white/10 text-slate-200 hover:bg-white/20 border border-white/10'
                  }`}
                >
                  {exame.shortTitle}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Coluna direita: card dinâmico do exame selecionado */}
      <div className="lg:col-span-5">
        <div className="rounded-3xl bg-white text-[#19202d] overflow-hidden shadow-2xl border-2 border-[#c4a35a]/60">
          <div
            className={`relative w-full aspect-[16/10] overflow-hidden ${
              selected.darkPhoto ? 'bg-black' : 'bg-slate-100'
            }`}
          >
            <Image
              key={selected.slug}
              src={selected.photo}
              alt={selected.photoAlt}
              fill
              priority
              sizes="(max-width: 1024px) 100vw, 460px"
              className="object-cover"
            />
            <span className="absolute top-3 right-3 px-3 py-1 rounded-full bg-[#19202d]/90 text-[#e0c07a] text-xs font-bold border border-[#c4a35a]/40">
              {selected.badge}
            </span>
          </div>

          <div className="p-6 space-y-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#8a6e36]">
                {selected.category}
              </span>
              <h2 className="text-xl font-extrabold text-[#19202d] mt-0.5">{selected.title}</h2>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">{selected.summary}</p>

            <div className="rounded-xl bg-[#faf8f3] border border-[#c4a35a]/30 p-3.5 text-xs text-slate-700 leading-relaxed">
              <strong className="text-[#19202d]">Preparo:</strong> {selected.preparo}
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <a
                href={waLink}
                target="_blank"
                rel="noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold shadow-sm transition"
              >
                <WaIcon size={17} />
                Agendar {selected.shortTitle} no WhatsApp
              </a>
              <Link
                href={`/exames/${selected.slug}`}
                className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-200 hover:border-[#c4a35a] text-xs font-bold text-[#19202d] hover:text-[#8a6e36] transition"
              >
                Ver preparo completo e indicações →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
