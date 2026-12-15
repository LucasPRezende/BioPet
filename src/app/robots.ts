import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/biopet-info'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/exames/'],
        disallow: [
          '/admin/',
          '/api/',
          '/vet/',
          '/clinica/',
          '/login',
          '/acesso',
          '/laudo/',
          '/pagamento/',
          '/troca-senha',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
