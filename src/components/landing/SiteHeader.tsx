import Image from 'next/image'
import Link from 'next/link'
import { BIOPET_INFO, buildWhatsAppUrl } from '@/lib/biopet-info'
import { WaIcon } from './WaIcon'

export function SiteHeader({ isHome = false }: { isHome?: boolean }) {
  const prefix = isHome ? '' : '/'

  return (
    <header className="sticky top-0 z-50 bg-[#19202d] text-white shadow-lg">
      <div className="gold-stripe h-1.5" />
      <nav aria-label="Navegação principal" className="max-w-6xl mx-auto px-5 py-3 flex items-center justify-between gap-4">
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
            <span className="font-extrabold text-base tracking-wide block">{BIOPET_INFO.shortName}</span>
            <span className="text-[11px] text-[#c4a35a] font-medium block">
              {BIOPET_INFO.city} • {BIOPET_INFO.state}
            </span>
          </div>
        </Link>

        <div className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-200">
          <Link href={`${prefix}#servicos`} className="hover:text-[#e0c07a] transition">
            Exames
          </Link>
          <Link href={`${prefix}#parceria`} className="hover:text-[#e0c07a] transition">
            Clínicas Parceiras
          </Link>
          <Link href={`${prefix}#equipe`} className="hover:text-[#e0c07a] transition">
            Equipe
          </Link>
          <Link href={`${prefix}#duvidas`} className="hover:text-[#e0c07a] transition">
            Dúvidas
          </Link>
          <Link href={`${prefix}#contato`} className="hover:text-[#e0c07a] transition">
            Onde Estamos
          </Link>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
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
        </div>
      </nav>
    </header>
  )
}
