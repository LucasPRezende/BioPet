import { BIOPET_INFO, SITE_URL, type BiopetFaqItem } from './biopet-info'
import { EXAMES_CATALOGO, type ExameItem } from './exames-catalogo'

/**
 * Gera dados estruturados Schema.org (VeterinaryCare / LocalBusiness) para SEO local.
 */
export function buildLocalBusinessJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': ['VeterinaryCare', 'MedicalBusiness', 'LocalBusiness'],
    '@id': `${SITE_URL}/#organization`,
    name: BIOPET_INFO.name,
    alternateName: BIOPET_INFO.shortName,
    url: SITE_URL,
    logo: `${SITE_URL}/logo.png`,
    image: `${SITE_URL}/logo.png`,
    telephone: BIOPET_INFO.phoneSchema,
    email: BIOPET_INFO.email,
    sameAs: [BIOPET_INFO.instagramUrl],
    hasMap: BIOPET_INFO.mapsUrl,
    address: {
      '@type': 'PostalAddress',
      streetAddress: `${BIOPET_INFO.street} (dentro da Clive)`,
      addressLocality: BIOPET_INFO.city,
      addressRegion: BIOPET_INFO.state,
      postalCode: BIOPET_INFO.postalCode,
      addressCountry: BIOPET_INFO.country,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: BIOPET_INFO.geo.latitude,
      longitude: BIOPET_INFO.geo.longitude,
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        opens: '09:00',
        closes: '16:00',
      },
    ],
    areaServed: BIOPET_INFO.areaServed.map((city) => ({
      '@type': 'City',
      name: `${city} - ${BIOPET_INFO.state}`,
    })),
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Exames Veterinários e Diagnóstico por Imagem',
      itemListElement: EXAMES_CATALOGO.map((exame) => ({
        '@type': 'Offer',
        itemOffered: {
          '@type': 'MedicalTest',
          name: exame.title,
          description: exame.summary,
          url: `${SITE_URL}/exames/${exame.slug}`,
        },
      })),
    },
  }
}

/**
 * Gera dados estruturados FAQPage para snippets de perguntas frequentes no Google.
 */
export function buildFaqJsonLd(faqs: BiopetFaqItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  }
}

/**
 * Gera dados estruturados MedicalTest para páginas individuais de exames.
 */
export function buildExameServiceJsonLd(exame: ExameItem) {
  return {
    '@context': 'https://schema.org',
    '@type': 'MedicalTest',
    name: exame.title,
    description: exame.description,
    url: `${SITE_URL}/exames/${exame.slug}`,
    image: `${SITE_URL}${exame.photo}`,
    provider: {
      '@type': 'VeterinaryCare',
      '@id': `${SITE_URL}/#organization`,
      name: BIOPET_INFO.name,
      url: SITE_URL,
      telephone: BIOPET_INFO.phoneSchema,
      address: {
        '@type': 'PostalAddress',
        streetAddress: BIOPET_INFO.street,
        addressLocality: BIOPET_INFO.city,
        addressRegion: BIOPET_INFO.state,
        postalCode: BIOPET_INFO.postalCode,
        addressCountry: BIOPET_INFO.country,
      },
    },
    areaServed: BIOPET_INFO.areaServed.map((city) => ({
      '@type': 'City',
      name: `${city} - ${BIOPET_INFO.state}`,
    })),
  }
}

/**
 * Gera BreadcrumbList para hierarquia clara de URLs nos resultados de busca.
 */
export function buildBreadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  }
}
