'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { BIOPET_INFO, buildWhatsAppUrl } from '@/lib/biopet-info'
import { WaIcon } from './WaIcon'

export function SiteHeader({ isHome = false }: { isHome?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const prefix = isHome ? '' : '/'

  const navItems = [
    { href: `${prefix}#servicos`, label: 'Exames' },
    { href: `${prefix}#parceria`, label: 'Clínicas Parceiras' },
    { href: `${prefix}#equipe`, label: 'Equipe' },
    { href: `${prefix}#duvidas`, label: 'Dúvidas' },
    { href: `${prefix}#contato`, label: 'Onde Estamos' },
  ]

  return (
    <header className="sticky top-0 z-50 bg-[#19202d] text-white shadow-lg">
      <div className="gold-stripe h-1.5" />
      <nav
        aria-label="Navegação principal"
        className="max-w-6xl mx-auto px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
      >
        <Link href="/" className="flex items-center gap-3 shrink-0">
          <div className="relative w-10 h-10 shrink-0">
            <Image
              src="/logo.png"
              alt="Logo BioPet Laboratório Veterinário"
              width={40}
              height={40}
              priority
              className="object-contain w-10 h-10"
            />
          </div>
          <div className="leading-tight">
            <span className="font-extrabold text-base tracking-wide block">
              {BIOPET_INFO.shortName}
            </span>
            <span className="text-[11px] text-[#c4a35a] font-medium block">
              {BIOPET_INFO.city} • {BIOPET_INFO.state}
            </span>
          </div>
        </Link>

        <div className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-200">
          {navItems.map((item) => (
            <Link key={item.href} href={item.href} className="hover:text-[#e0c07a] transition">
              {item.label}
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/acesso"
            className="hidden sm:inline-flex items-center px-3 py-2 rounded-lg border border-[#c4a35a]/40 text-xs font-semibold text-[#e0c07a] hover:bg-[#c4a35a]/10 transition"
          >
            Área do Vet / Clínica
          </Link>
          <a
            href={buildWhatsAppUrl()}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#22c55e] hover:bg-[#16a34a] text-white text-xs sm:text-sm font-semibold transition"
          >
            <WaIcon size={16} />
            <span>Agendar</span>
          </a>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={menuOpen}
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/15 text-slate-200 hover:bg-white/10 transition"
          >
            {menuOpen ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[#141b27] px-4 py-3 space-y-1">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className="block px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-200 hover:bg-white/5 hover:text-[#e0c07a] transition"
            >
              {item.label}
            </Link>
          ))}
          <div className="pt-2 mt-2 border-t border-white/10">
            <Link
              href="/acesso"
              onClick={() => setMenuOpen(false)}
              className="block text-center px-3 py-2.5 rounded-lg border border-[#c4a35a]/45 text-xs font-bold text-[#e0c07a] hover:bg-[#c4a35a]/10 transition"
            >
              Área do Vet / Clínica
            </Link>
          </div>
        </div>
      )}
    </header>
  )
}
