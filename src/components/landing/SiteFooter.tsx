import Link from 'next/link'
import { BIOPET_INFO } from '@/lib/biopet-info'
import { EXAMES_CATALOGO } from '@/lib/exames-catalogo'
import { InstagramIcon } from './WaIcon'

export function SiteFooter() {
  return (
    <footer className="bg-[#111820] text-slate-400 text-xs border-t border-white/10">
      <div className="max-w-6xl mx-auto px-5 py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-white/10">
          <div>
            <p className="text-sm font-bold text-white">{BIOPET_INFO.name}</p>
            <p className="mt-1 text-slate-400">
              {BIOPET_INFO.street} – {BIOPET_INFO.neighborhood}, {BIOPET_INFO.city} –{' '}
              {BIOPET_INFO.state} • CEP {BIOPET_INFO.postalCode}
            </p>
            <p className="mt-1 text-slate-400">
              {BIOPET_INFO.hoursStandard} • {BIOPET_INFO.hoursWeekend}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <a
              href={BIOPET_INFO.instagramUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[#e0c07a] hover:underline font-semibold"
            >
              <InstagramIcon size={15} />
              {BIOPET_INFO.instagramHandle}
            </a>
            <Link href="/acesso" className="text-slate-300 hover:text-white font-semibold">
              Área do Veterinário / Clínica
            </Link>
          </div>
        </div>

        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#c4a35a] mb-2.5">
            Exames Veterinários em Volta Redonda
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {EXAMES_CATALOGO.map((exame) => (
              <Link
                key={exame.slug}
                href={`/exames/${exame.slug}`}
                className="text-slate-300 hover:text-[#e0c07a] transition"
              >
                {exame.title}
              </Link>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            © {new Date().getFullYear()} {BIOPET_INFO.name}. Todos os direitos reservados.
          </span>
          <span>Atendimento em {BIOPET_INFO.areaServed.join(' • ')}</span>
        </div>
      </div>
    </footer>
  )
}
