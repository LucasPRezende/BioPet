import { describe, expect, it } from 'vitest'
import { BIOPET_FAQS, BIOPET_INFO, SITE_URL, buildWhatsAppUrl } from '@/lib/biopet-info'
import { EXAMES_CATALOGO, EXAME_SLUGS, getExameBySlug } from '@/lib/exames-catalogo'
import {
  buildBreadcrumbJsonLd,
  buildExameServiceJsonLd,
  buildFaqJsonLd,
  buildLocalBusinessJsonLd,
} from '@/lib/seo-schema'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'

describe('Catálogo de exames da Landing Page', () => {
  it('contém os 9 exames reais com slugs únicos e campos obrigatórios preenchidos', () => {
    expect(EXAMES_CATALOGO).toHaveLength(9)
    expect(new Set(EXAME_SLUGS).size).toBe(9)

    for (const exame of EXAMES_CATALOGO) {
      expect(exame.slug).toMatch(/^[a-z0-9-]+$/)
      expect(exame.title.length).toBeGreaterThan(3)
      expect(exame.photo.startsWith('/')).toBe(true)
      expect(exame.photoAlt.toLowerCase()).toContain('biopet')
      expect(exame.preparo.length).toBeGreaterThan(15)
      expect(exame.indicacoes.length).toBeGreaterThanOrEqual(4)
      expect(exame.metaTitle.toLowerCase()).toContain('volta redonda')
      expect(exame.metaDescription.length).toBeGreaterThan(60)
      expect(exame.faqs.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('resolve getExameBySlug para slugs válidos e retorna undefined para inexistentes', () => {
    const ultrassom = getExameBySlug('ultrassonografia-veterinaria')
    expect(ultrassom?.title).toBe('Ultrassonografia Veterinária')
    expect(ultrassom?.preparo).toContain('12 horas')
    expect(ultrassom?.preparo.toLowerCase()).toContain('corpo estranho')
    expect(ultrassom?.preparo.toLowerCase()).toContain('água')
    expect(ultrassom?.preparo).not.toContain('6 a 8 horas')
    expect(getExameBySlug('exame-inexistente')).toBeUndefined()

    const pcr = getExameBySlug('pcr-veterinario')
    expect(pcr?.paineis).toHaveLength(13)
    expect(pcr?.paineis).toEqual(
      expect.arrayContaining([
        'Mycoplasma felis',
        'Cinomose',
        'Painel Anemia Canina',
        'Painel Hemoparasitas BioPet (Ehrlichia, Babesia, Anaplasma e Leishmaniose)',
      ])
    )
    const pcrSerialized = JSON.stringify(pcr)
    expect(pcrSerialized).not.toMatch(/360,00|550,00|780,00/)

    const urinalise = getExameBySlug('urinalise-veterinaria')
    expect(urinalise?.summary).toContain('11 parâmetros')
    expect(urinalise?.summary).toContain('14 parâmetros')
  })

  it('monta URL do WhatsApp com ou sem mensagem pré-preenchida', () => {
    expect(buildWhatsAppUrl()).toBe('https://wa.me/5524999999867')
    expect(buildWhatsAppUrl('  ')).toBe('https://wa.me/5524999999867')
    const url = buildWhatsAppUrl('Olá BioPet!')
    expect(url).toBe('https://wa.me/5524999999867?text=Ol%C3%A1%20BioPet!')
  })
})

describe('Dados estruturados Schema.org (JSON-LD)', () => {
  it('gera LocalBusiness / VeterinaryCare com endereço, CEP, horário, Instagram e 9 ofertas', () => {
    const schema = buildLocalBusinessJsonLd()

    expect(schema['@type']).toContain('VeterinaryCare')
    expect(schema.url).toBe(SITE_URL)
    expect(schema.address.postalCode).toBe('27283-526')
    expect(schema.address.addressLocality).toBe('Volta Redonda')
    expect(schema.address.addressRegion).toBe('RJ')
    expect(schema.sameAs).toContain('https://www.instagram.com/biopet_examesvet/')
    expect(schema.openingHoursSpecification[0].opens).toBe('09:00')
    expect(schema.openingHoursSpecification[0].closes).toBe('16:00')
    expect(schema.openingHoursSpecification[0].dayOfWeek).toEqual([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
    ])

    const offers = schema.hasOfferCatalog.itemListElement
    expect(offers).toHaveLength(9)
    for (const offer of offers) {
      expect(offer.itemOffered.url).toMatch(/^https:\/\/biopetvet\.com\/exames\//)
    }
  })

  it('gera FAQPage incluindo informações sobre a Clive, horário de funcionamento e laboratórios parceiros', () => {
    const faqSchema = buildFaqJsonLd(BIOPET_FAQS)
    expect(faqSchema['@type']).toBe('FAQPage')
    expect(faqSchema.mainEntity.length).toBeGreaterThanOrEqual(7)

    const allQuestions = faqSchema.mainEntity.map((q) => q.name.toLowerCase()).join(' | ')
    const allAnswers = faqSchema.mainEntity
      .map((q) => q.acceptedAnswer.text.toLowerCase())
      .join(' | ')

    expect(allQuestions).toContain('clive')
    expect(allAnswers).toContain('parceria')
    expect(allQuestions).toContain('horário')
    expect(allAnswers).toContain('9h às 16h')
    expect(allAnswers).toContain('finais de semana')
    expect(allAnswers).toContain('laboratórios parceiros')
  })

  it('gera MedicalTest e BreadcrumbList válidos para página de exame', () => {
    const exame = EXAMES_CATALOGO[0]
    const serviceSchema = buildExameServiceJsonLd(exame)
    expect(serviceSchema['@type']).toBe('MedicalTest')
    expect(serviceSchema.url).toBe(`${SITE_URL}/exames/${exame.slug}`)
    expect(serviceSchema.provider.address.postalCode).toBe(BIOPET_INFO.postalCode)

    const breadcrumb = buildBreadcrumbJsonLd([
      { name: 'Início', url: SITE_URL },
      { name: exame.title, url: `${SITE_URL}/exames/${exame.slug}` },
    ])
    expect(breadcrumb['@type']).toBe('BreadcrumbList')
    expect(breadcrumb.itemListElement).toHaveLength(2)
    expect(breadcrumb.itemListElement[1].position).toBe(2)
  })
})

describe('SEO técnico do Next.js (robots e sitemap)', () => {
  it('robots bloqueia rotas privadas/operacionais e aponta o sitemap oficial', () => {
    const config = robots()
    const rules = Array.isArray(config.rules) ? config.rules[0] : config.rules

    expect(rules.allow).toEqual(expect.arrayContaining(['/', '/exames/']))
    expect(rules.disallow).toEqual(
      expect.arrayContaining([
        '/admin/',
        '/api/',
        '/vet/',
        '/clinica/',
        '/acesso',
        '/login',
        '/laudo/',
        '/pagamento/',
        '/troca-senha',
      ])
    )
    expect(config.sitemap).toBe('https://biopetvet.com/sitemap.xml')
  })

  it('sitemap inclui a home e todas as 9 rotas /exames/<slug>', () => {
    const entries = sitemap()
    const urls = entries.map((e) => e.url)

    expect(urls).toContain('https://biopetvet.com')
    expect(entries).toHaveLength(10)
    for (const slug of EXAME_SLUGS) {
      expect(urls).toContain(`https://biopetvet.com/exames/${slug}`)
    }
  })
})
