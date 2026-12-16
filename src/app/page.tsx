import Image from 'next/image'
import Link from 'next/link'
import {
  BIOPET_DIFFERENTIALS,
  BIOPET_FAQS,
  BIOPET_INFO,
  BIOPET_TEAM,
  buildWhatsAppUrl,
} from '@/lib/biopet-info'
import { EXAMES_CATALOGO } from '@/lib/exames-catalogo'
import { buildFaqJsonLd, buildLocalBusinessJsonLd } from '@/lib/seo-schema'
import { FaqList } from '@/components/landing/FaqList'
import { HeroExamSelector } from '@/components/landing/HeroExamSelector'
import { SiteFooter } from '@/components/landing/SiteFooter'
import { SiteHeader } from '@/components/landing/SiteHeader'
import { InstagramIcon, WaIcon } from '@/components/landing/WaIcon'

export default function LandingPage() {
  const localBusinessSchema = buildLocalBusinessJsonLd()
  const faqSchema = buildFaqJsonLd(BIOPET_FAQS)

  return (
    <div className="min-h-screen bg-white text-[#19202d]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(localBusinessSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <SiteHeader isHome />

      <main>
        {/* Hero Hub C */}
        <section
          className="relative overflow-hidden text-white"
          style={{
            background:
              'radial-gradient(circle at 20% 0%, rgba(196,163,90,0.18) 0%, transparent 45%), radial-gradient(circle at 90% 100%, rgba(34,150,180,0.20) 0%, transparent 50%), linear-gradient(160deg, #19202d 0%, #14253a 60%, #0f2a3a 100%)',
          }}
        >
          <div className="max-w-6xl mx-auto px-5 py-8 sm:py-16 lg:py-20">
            <HeroExamSelector exames={EXAMES_CATALOGO} />
          </div>
          <div className="gold-stripe h-1 opacity-60" />
        </section>

        {/* Catálogo de Exames (ligando às rotas dinâmicas /exames/[slug]) */}
        <section id="servicos" className="scroll-mt-20 py-14 sm:py-20 bg-[#f7f8fa]">
          <div className="max-w-6xl mx-auto px-5">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-[#8a6e36]">
                Diagnóstico Veterinário Completo
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#19202d] mt-2 tracking-tight">
                Exames Realizados na BioPet
              </h2>
              <div className="gold-stripe w-14 h-1 rounded-full mx-auto mt-3" />
              <p className="text-sm sm:text-base text-slate-600 mt-4 leading-relaxed">
                Clique em qualquer exame para consultar indicações clínicas, orientações de preparo
                e agendamento direto em Volta Redonda.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-10">
              {EXAMES_CATALOGO.map((exame) => (
                <article
                  key={exame.slug}
                  className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition flex flex-col"
                >
                  <Link
                    href={`/exames/${exame.slug}`}
                    className={`relative w-full aspect-[4/3] overflow-hidden border-b border-slate-100 block ${
                      exame.darkPhoto ? 'bg-black' : 'bg-slate-100'
                    }`}
                  >
                    <Image
                      src={exame.photo}
                      alt={exame.photoAlt}
                      fill
                      sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 360px"
                      className="object-cover"
                    />
                    <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/95 text-[#8a6e36] text-[11px] font-bold shadow-sm">
                      {exame.badge}
                    </span>
                  </Link>

                  <div className="p-6 flex flex-col gap-3 flex-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#8a6e36]">
                      {exame.category}
                    </span>
                    <h3 className="text-lg font-extrabold text-[#19202d]">
                      <Link href={`/exames/${exame.slug}`} className="hover:text-[#8a6e36] transition">
                        {exame.title}
                      </Link>
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed flex-1">{exame.summary}</p>
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
                      <Link
                        href={`/exames/${exame.slug}`}
                        className="text-[#8a6e36] hover:text-[#6b5328] transition"
                      >
                        Ver preparo e detalhes →
                      </Link>
                      <span className="text-slate-400 font-medium">{exame.prazo}</span>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            {/* Banner discreto de encaminhamento para laboratórios parceiros */}
            <div className="mt-8 rounded-2xl bg-white border border-[#c4a35a]/40 p-6 sm:p-7 flex flex-col md:flex-row md:items-center md:justify-between gap-5 shadow-sm">
              <div className="space-y-1.5 max-w-2xl">
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#8a6e36]">
                  Exames Específicos &amp; Laboratórios Parceiros
                </span>
                <h3 className="text-lg font-extrabold text-[#19202d]">
                  Seu pedido inclui algum exame específico que não está listado?
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Fazemos a coleta na BioPet e encaminhamos para laboratórios parceiros de
                  referência — assim você ou sua clínica resolvem todos os exames do pet em um só
                  lugar.
                </p>
              </div>
              <a
                href={buildWhatsAppUrl(
                  'Olá! Tenho um pedido de exame veterinário e gostaria de verificar se vocês realizam ou encaminham para laboratório parceiro.'
                )}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold shadow-sm transition"
              >
                <WaIcon size={17} />
                Enviar pedido no WhatsApp
              </a>
            </div>
          </div>
        </section>

        {/* Diferenciais + Parceria com Clínicas */}
        <section
          id="parceria"
          className="scroll-mt-20 py-14 sm:py-20 bg-[#19202d] text-white relative overflow-hidden"
        >
          <div className="max-w-6xl mx-auto px-5 space-y-12">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-[#c4a35a]">
                Diferenciais BioPet
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold mt-2 tracking-tight">
                Por que escolher a BioPet
              </h2>
              <div className="gold-stripe w-14 h-1 rounded-full mx-auto mt-3" />
              <p className="text-sm sm:text-base text-slate-300 mt-4 leading-relaxed">
                Somos um centro focado em diagnóstico veterinário, unindo tecnologia de ponta,
                agilidade nos laudos e uma equipe altamente especializada.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {BIOPET_DIFFERENTIALS.map((item) => (
                <div
                  key={item.num}
                  className="rounded-2xl bg-white/[0.04] border border-[#c4a35a]/25 p-6"
                >
                  <div className="text-3xl font-extrabold text-[#c4a35a] mb-3">{item.num}</div>
                  <h3 className="text-base font-bold text-white mb-2">{item.title}</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">{item.description}</p>
                </div>
              ))}
            </div>

            {/* Bloco dedicado para Clínicas Parceiras (Clive + outras clínicas) */}
            <div className="rounded-3xl bg-[#111820] border border-[#c4a35a]/35 p-7 sm:p-9 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-8 space-y-3">
                <span className="text-xs font-bold uppercase tracking-widest text-[#c4a35a]">
                  Parceria com Clínicas e Médicos Veterinários
                </span>
                <h3 className="text-xl sm:text-2xl font-extrabold text-white">
                  Estrutura independente para apoiar sua clínica em todo o Sul Fluminense
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Hoje atuamos dentro da <strong className="text-white">Clive</strong> (nossa
                  clínica parceira em Niterói, Volta Redonda), mas trabalhamos com{' '}
                  <strong className="text-white">portas abertas para parceria com qualquer clínica ou médico veterinário</strong>.
                  Como não realizamos consultas clínicas nem internação, você encaminha seu
                  paciente com segurança e acompanha os laudos em até 48h pelo portal.
                </p>
              </div>
              <div className="lg:col-span-4 flex flex-col gap-3">
                <a
                  href={buildWhatsAppUrl(
                    'Olá! Sou médico(a) veterinário(a) / clínica e gostaria de saber sobre parcerias com a BioPet.'
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold transition"
                >
                  <WaIcon size={17} />
                  Falar sobre parceria
                </a>
                <Link
                  href="/acesso"
                  className="inline-flex items-center justify-center px-5 py-3 rounded-xl border border-[#c4a35a]/45 text-[#e0c07a] hover:bg-[#c4a35a]/10 text-sm font-semibold transition"
                >
                  Acessar Portal de Laudos
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Equipe */}
        <section id="equipe" className="scroll-mt-20 py-14 sm:py-20 bg-white">
          <div className="max-w-6xl mx-auto px-5">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-[#8a6e36]">
                Corpo Clínico Especializado
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#19202d] mt-2 tracking-tight">
                Nossa Equipe
              </h2>
              <div className="gold-stripe w-14 h-1 rounded-full mx-auto mt-3" />
              <p className="text-sm sm:text-base text-slate-600 mt-4 leading-relaxed">
                Na BioPet, contamos com uma equipe altamente qualificada, comprometida com a
                excelência no diagnóstico veterinário, atualização constante e cuidado aos
                pacientes.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-12">
              {BIOPET_TEAM.map((person) => (
                <article
                  key={person.name}
                  className="bg-[#f7f8fa] border border-slate-200 rounded-2xl p-7 text-center flex flex-col shadow-sm"
                >
                  <div className="relative w-36 h-36 rounded-full overflow-hidden mx-auto mb-5 border-[3px] border-[#c4a35a] bg-white shadow-md shrink-0">
                    <Image
                      src={person.photo}
                      alt={person.photoAlt}
                      fill
                      sizes="288px"
                      quality={95}
                      className={`object-cover ${person.photoClassName ?? 'object-center'}`}
                    />
                  </div>
                  <h3 className="text-lg font-extrabold text-[#19202d]">{person.name}</h3>
                  <p className="mt-2 min-h-[2.4rem] flex flex-col justify-center text-[11px] font-bold uppercase tracking-wider text-[#8a6e36] leading-snug">
                    <span>{person.roleLines[0]}</span>
                    <span className="whitespace-nowrap">{person.roleLines[1]}</span>
                  </p>
                  <div className="w-10 h-0.5 bg-[#c4a35a]/50 rounded-full mx-auto my-4" />
                  <p className="text-sm text-slate-600 leading-relaxed flex-1">{person.bio}</p>
                  <div className="mt-5 pt-4 border-t border-slate-200/80 flex flex-wrap justify-center gap-1.5">
                    {person.specialties.map((tag) => (
                      <span
                        key={tag}
                        className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-[#19202d]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>

            {/* Banner discreto de encaminhamento para laboratórios parceiros */}
            <div className="mt-8 rounded-2xl bg-white border border-[#c4a35a]/40 p-6 sm:p-7 flex flex-col md:flex-row md:items-center md:justify-between gap-5 shadow-sm">
              <div className="space-y-1.5 max-w-2xl">
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#8a6e36]">
                  Exames Específicos &amp; Laboratórios Parceiros
                </span>
                <h3 className="text-lg font-extrabold text-[#19202d]">
                  Seu pedido inclui algum exame específico que não está listado?
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Fazemos a coleta na BioPet e encaminhamos para laboratórios parceiros de
                  referência — assim você ou sua clínica resolvem todos os exames do pet em um só
                  lugar.
                </p>
              </div>
              <a
                href={buildWhatsAppUrl(
                  'Olá! Tenho um pedido de exame veterinário e gostaria de verificar se vocês realizam ou encaminham para laboratório parceiro.'
                )}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold shadow-sm transition"
              >
                <WaIcon size={17} />
                Enviar pedido no WhatsApp
              </a>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="duvidas" className="scroll-mt-20 py-14 sm:py-20 bg-[#faf8f3] border-y border-slate-200">
          <div className="max-w-4xl mx-auto px-5">
            <div className="text-center mb-10">
              <span className="text-xs font-bold uppercase tracking-widest text-[#8a6e36]">
                Informações para Tutores e Veterinários
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#19202d] mt-2 tracking-tight">
                Perguntas Frequentes
              </h2>
              <div className="gold-stripe w-14 h-1 rounded-full mx-auto mt-3" />
            </div>

            <FaqList items={BIOPET_FAQS} />
          </div>
        </section>

        {/* Contato & Localização */}
        <section id="contato" className="scroll-mt-20 py-14 sm:py-20 bg-[#19202d] text-white">
          <div className="max-w-6xl mx-auto px-5 space-y-10">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-[#c4a35a]">
                Atendimento em Volta Redonda – RJ
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold mt-2 tracking-tight">
                Onde Estamos e Fale com a Gente
              </h2>
              <div className="gold-stripe w-14 h-1 rounded-full mx-auto mt-3" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 rounded-2xl bg-white/[0.04] border border-[#c4a35a]/25 p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-[#c4a35a]">
                      Endereço
                    </p>
                    <p className="mt-1.5 text-slate-100 font-medium leading-relaxed">
                      {BIOPET_INFO.street}
                      <br />
                      {BIOPET_INFO.neighborhood}, {BIOPET_INFO.city} – {BIOPET_INFO.state}
                      <br />
                      CEP {BIOPET_INFO.postalCode}
                    </p>
                    <p className="mt-1.5 text-xs text-slate-300">
                      Funcionamento dentro da <strong className="text-white">Clive</strong>{' '}
                      (clínica parceira).
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-[#c4a35a]">
                      Horário de Atendimento
                    </p>
                    <p className="mt-1.5 text-slate-100 font-medium">{BIOPET_INFO.hoursStandard}</p>
                    <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                      {BIOPET_INFO.hoursWeekend}.
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-[#c4a35a]">
                      WhatsApp
                    </p>
                    <p className="mt-1.5">
                      <a
                        href={BIOPET_INFO.whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#4ade80] hover:text-[#86efac] font-bold text-base"
                      >
                        {BIOPET_INFO.phoneDisplay}
                      </a>
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-[#c4a35a]">
                      E-mail &amp; Instagram
                    </p>
                    <p className="mt-1.5">
                      <a
                        href={`mailto:${BIOPET_INFO.email}`}
                        className="text-[#e0c07a] hover:underline block"
                      >
                        {BIOPET_INFO.email}
                      </a>
                    </p>
                    <p className="mt-1">
                      <a
                        href={BIOPET_INFO.instagramUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-slate-200 hover:text-[#e0c07a] text-xs font-semibold"
                      >
                        <InstagramIcon size={14} />
                        {BIOPET_INFO.instagramHandle}
                      </a>
                    </p>
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#c4a35a] mb-2">
                    Cidades Atendidas no Sul Fluminense
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {BIOPET_INFO.areaServed.map((city) => (
                      <span
                        key={city}
                        className="px-3 py-1 rounded-full bg-white/10 text-xs font-medium text-slate-200"
                      >
                        {city}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 pt-1">
                  <a
                    href={buildWhatsAppUrl(
                      'Olá! Gostaria de agendar um exame na BioPet em Volta Redonda.'
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-sm font-bold shadow-lg transition"
                  >
                    <WaIcon size={18} />
                    Agendar pelo WhatsApp
                  </a>
                  <a
                    href={BIOPET_INFO.mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl border border-[#c4a35a]/45 text-[#e0c07a] hover:bg-[#c4a35a]/10 text-sm font-semibold transition"
                  >
                    Abrir no Google Maps
                  </a>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-2xl border border-[#c4a35a]/30 bg-[#111820] p-6 flex flex-col justify-between gap-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#c4a35a]/15 border border-[#c4a35a]/35 text-xs font-bold text-[#e0c07a]">
                    ★ 5,0 no Google
                  </span>
                  <span className="text-xs font-medium text-slate-300">
                    Niterói • Volta Redonda
                  </span>
                </div>

                {/* Ilustração vetorial limpa de localização (sem depender de iframe bloqueado) */}
                <div className="rounded-xl bg-[#19202d] border border-white/10 p-4 relative overflow-hidden">
                  <svg
                    viewBox="0 0 360 140"
                    className="w-full h-32"
                    fill="none"
                    role="img"
                    aria-label="Mapa ilustrativo da BioPet na Av. Sávio Cota de Almeida Gama, 137, Niterói, Volta Redonda"
                  >
                    <path d="M10 104 L350 42" stroke="#334155" strokeWidth="9" strokeLinecap="round" />
                    <path d="M55 18 L185 128" stroke="#334155" strokeWidth="5.5" strokeLinecap="round" />
                    <path d="M225 14 L315 124" stroke="#334155" strokeWidth="4.5" strokeLinecap="round" />
                    <path
                      d="M10 104 L350 42"
                      stroke="#c4a35a"
                      strokeOpacity="0.5"
                      strokeWidth="1.5"
                      strokeDasharray="6 5"
                    />
                    <circle cx="196" cy="69" r="24" fill="#c4a35a" fillOpacity="0.16" />
                    <circle cx="196" cy="69" r="10" fill="#c4a35a" />
                    <circle cx="196" cy="69" r="4" fill="#19202d" />
                  </svg>
                  <p className="text-center text-xs text-slate-300 mt-1">
                    {BIOPET_INFO.street} • Dentro da Clive
                  </p>
                </div>

                <div className="space-y-3">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Fácil acesso no bairro Niterói, em Volta Redonda. Veja fotos, avaliações 5,0 ★ e
                    trace a rota direta pelo Google Maps.
                  </p>
                  <a
                    href={BIOPET_INFO.mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#c4a35a] hover:bg-[#e0c07a] text-[#19202d] text-sm font-bold transition"
                  >
                    Abrir rota e ficha no Google Maps
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
