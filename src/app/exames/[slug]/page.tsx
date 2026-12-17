import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { BIOPET_INFO, SITE_URL, buildWhatsAppUrl } from '@/lib/biopet-info'
import { EXAMES_CATALOGO, getExameBySlug } from '@/lib/exames-catalogo'
import {
  buildBreadcrumbJsonLd,
  buildExameServiceJsonLd,
  buildFaqJsonLd,
} from '@/lib/seo-schema'
import { FaqList } from '@/components/landing/FaqList'
import { SiteFooter } from '@/components/landing/SiteFooter'
import { SiteHeader } from '@/components/landing/SiteHeader'
import { WaIcon } from '@/components/landing/WaIcon'

export function generateStaticParams() {
  return EXAMES_CATALOGO.map((exame) => ({ slug: exame.slug }))
}

export async function generateMetadata(
  props: {
    params: Promise<{ slug: string }>
  }
): Promise<Metadata> {
  const params = await props.params;
  const exame = getExameBySlug(params.slug)
  if (!exame) return {}

  return {
    title: exame.metaTitle,
    description: exame.metaDescription,
    keywords: exame.keywords,
    alternates: {
      canonical: `/exames/${exame.slug}`,
    },
    openGraph: {
      type: 'article',
      locale: 'pt_BR',
      url: `${SITE_URL}/exames/${exame.slug}`,
      title: `${exame.metaTitle} | BioPet Volta Redonda`,
      description: exame.metaDescription,
      images: [
        {
          url: exame.photo,
          alt: exame.photoAlt,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${exame.metaTitle} | BioPet Volta Redonda`,
      description: exame.metaDescription,
    },
  }
}

export default async function ExamePage(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const exame = getExameBySlug(params.slug)
  if (!exame) notFound()

  const outrosExames = EXAMES_CATALOGO.filter((item) => item.slug !== exame.slug)
  const serviceSchema = buildExameServiceJsonLd(exame)
  const faqSchema = buildFaqJsonLd(exame.faqs)
  const breadcrumbSchema = buildBreadcrumbJsonLd([
    { name: 'Início', url: SITE_URL },
    { name: 'Exames', url: `${SITE_URL}/#servicos` },
    { name: exame.title, url: `${SITE_URL}/exames/${exame.slug}` },
  ])

  const waLink = buildWhatsAppUrl(
    `Olá! Gostaria de agendar ${exame.title} na BioPet em Volta Redonda.`
  )

  return (
    <div className="min-h-screen bg-white text-[#19202d]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />

      <SiteHeader />

      <main>
        {/* Hero do Exame */}
        <section className="bg-[#19202d] text-white py-12 sm:py-16">
          <div className="max-w-6xl mx-auto px-5 space-y-6">
            <nav aria-label="Breadcrumb" className="text-xs text-slate-300 flex flex-wrap gap-2">
              <Link href="/" className="hover:text-[#e0c07a]">
                Início
              </Link>
              <span aria-hidden="true">/</span>
              <Link href="/#servicos" className="hover:text-[#e0c07a]">
                Exames
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-[#e0c07a] font-semibold">{exame.shortTitle}</span>
            </nav>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-1 rounded-full bg-[#c4a35a]/15 border border-[#c4a35a]/40 text-[#e0c07a] text-xs font-bold">
                    {exame.category}
                  </span>
                  <span className="px-3 py-1 rounded-full bg-white/10 text-slate-200 text-xs font-semibold">
                    {exame.prazo}
                  </span>
                </div>

                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                  {exame.title} em Volta Redonda – RJ
                </h1>

                <p className="text-base text-slate-300 leading-relaxed">{exame.description}</p>

                <div className="flex flex-wrap gap-3 pt-1">
                  <a
                    href={waLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold shadow-lg transition"
                  >
                    <WaIcon size={18} />
                    Agendar {exame.shortTitle} pelo WhatsApp
                  </a>
                  <Link
                    href="/#contato"
                    className="inline-flex items-center px-5 py-3.5 rounded-xl border border-white/25 text-sm font-semibold text-white hover:bg-white/10 transition"
                  >
                    Ver endereço e horários
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div
                  className={`relative w-full aspect-[4/3] rounded-3xl overflow-hidden border-2 border-[#c4a35a]/50 shadow-2xl ${
                    exame.darkPhoto ? 'bg-black' : 'bg-slate-800'
                  }`}
                >
                  <Image
                    src={exame.photo}
                    alt={exame.photoAlt}
                    fill
                    priority
                    sizes="(max-width: 1024px) 100vw, 460px"
                    className="object-cover"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Detalhes clínicos: Indicações, Preparo, Equipamento */}
        <section className="py-14 sm:py-16 bg-[#f7f8fa]">
          <div className="max-w-6xl mx-auto px-5 grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-[#8a6e36]">
                Indicações Clínicas
              </span>
              <h2 className="text-lg font-extrabold text-[#19202d]">Quando é indicado</h2>
              <ul className="space-y-2.5 text-sm text-slate-600 leading-relaxed list-disc pl-5">
                {exame.indicacoes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-[#8a6e36]">
                Orientações ao Tutor
              </span>
              <h2 className="text-lg font-extrabold text-[#19202d]">Como se preparar</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{exame.preparo}</p>
              <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                Em caso de dúvida ou pedido específico do médico veterinário, confirme diretamente
                pelo nosso WhatsApp antes do horário marcado.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-[#8a6e36]">
                Tecnologia BioPet
              </span>
              <h2 className="text-lg font-extrabold text-[#19202d]">Equipamento e precisão</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{exame.equipamento}</p>
              <div className="rounded-xl bg-[#faf8f3] border border-[#c4a35a]/30 p-3.5 text-xs text-slate-700 leading-relaxed">
                <strong className="text-[#19202d]">Onde fazer em Volta Redonda:</strong>{' '}
                {BIOPET_INFO.street} – {BIOPET_INFO.neighborhood} (dentro da Clive).{' '}
                {BIOPET_INFO.hoursStandard}; {BIOPET_INFO.hoursWeekend.toLowerCase()}.
              </div>
            </div>
          </div>
        </section>

        {/* Exames e painéis disponíveis (quando aplicável, ex.: PCR e Urinálise) */}
        {exame.paineis && exame.paineis.length > 0 && (
          <section className="py-12 bg-white border-b border-slate-200">
            <div className="max-w-6xl mx-auto px-5 space-y-5">
              <div>
                <span className="text-xs font-bold uppercase tracking-widest text-[#8a6e36]">
                  Cobertura do Exame
                </span>
                <h2 className="text-2xl font-extrabold text-[#19202d] mt-1">
                  Exames e painéis disponíveis
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {exame.paineis.map((painel) => (
                  <div
                    key={painel}
                    className="rounded-xl bg-[#faf8f3] border border-[#c4a35a]/35 px-4 py-3 text-sm font-semibold text-[#19202d] flex items-center gap-2.5"
                  >
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full bg-[#c4a35a] shrink-0"
                    />
                    <span>{painel}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Dúvidas específicas do exame */}
        <section className="py-14 bg-white border-y border-slate-200">
          <div className="max-w-4xl mx-auto px-5 space-y-8">
            <div className="text-center">
              <span className="text-xs font-bold uppercase tracking-widest text-[#8a6e36]">
                Dúvidas Frequentes
              </span>
              <h2 className="text-2xl font-extrabold text-[#19202d] mt-2">
                Perguntas sobre {exame.shortTitle}
              </h2>
            </div>

            <FaqList items={exame.faqs} />

            <div className="rounded-2xl bg-[#19202d] text-white p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-bold text-base">Pronto para agendar em Volta Redonda?</p>
                <p className="text-xs sm:text-sm text-slate-300 mt-1">
                  {BIOPET_INFO.street} – {BIOPET_INFO.neighborhood} • CEP {BIOPET_INFO.postalCode}
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <a
                  href={waLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold transition"
                >
                  <WaIcon size={16} />
                  WhatsApp {BIOPET_INFO.phoneDisplay}
                </a>
                <a
                  href={BIOPET_INFO.mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center px-4 py-2.5 rounded-xl border border-[#c4a35a]/45 text-[#e0c07a] text-sm font-semibold hover:bg-[#c4a35a]/10 transition"
                >
                  Google Maps
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Outros exames (interlinking interno SEO) */}
        <section className="py-14 bg-[#f7f8fa]">
          <div className="max-w-6xl mx-auto px-5">
            <h2 className="text-xl font-extrabold text-[#19202d] mb-6">
              Outros exames veterinários na BioPet
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {outrosExames.map((item) => (
                <Link
                  key={item.slug}
                  href={`/exames/${item.slug}`}
                  className="bg-white border border-slate-200 hover:border-[#c4a35a] rounded-2xl p-5 transition flex flex-col gap-2 shadow-sm"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#8a6e36] uppercase tracking-wider">
                      {item.category}
                    </span>
                    <span className="text-slate-400 font-medium">{item.prazo}</span>
                  </div>
                  <h3 className="font-extrabold text-base text-[#19202d]">{item.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.summary}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
