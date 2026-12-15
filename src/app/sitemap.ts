import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/biopet-info'
import { EXAMES_CATALOGO } from '@/lib/exames-catalogo'

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()

  return [
    {
      url: SITE_URL,
      lastModified,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    ...EXAMES_CATALOGO.map((exame) => ({
      url: `${SITE_URL}/exames/${exame.slug}`,
      lastModified,
      changeFrequency: 'monthly' as const,
      priority: 0.9,
    })),
  ]
}
