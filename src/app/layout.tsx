import type { Metadata } from 'next'
import { Plus_Jakarta_Sans } from 'next/font/google'
import { SITE_URL } from '@/lib/biopet-info'
import './globals.css'

const font = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
})

const DEFAULT_TITLE =
  'BioPet | Laboratório Veterinário e Diagnóstico por Imagem em Volta Redonda – RJ'
const DEFAULT_DESCRIPTION =
  'Laboratório veterinário em Volta Redonda – RJ. Ultrassonografia, Raio-X Digital, Análises Clínicas, PCR, Urinálise (11 e 14 parâmetros), Doppler, Elastografia, Hemogasometria e Testes Rápidos.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: '%s | BioPet Volta Redonda',
  },
  description: DEFAULT_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    url: SITE_URL,
    siteName: 'BioPet – Laboratório Veterinário',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [
      {
        url: '/logo.png',
        alt: 'BioPet – Laboratório Veterinário e Diagnóstico por Imagem em Volta Redonda',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: ['/logo.png'],
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
    shortcut: '/logo.png',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className="scroll-smooth">
      <body className={`${font.className} bg-gray-50 text-gray-900 antialiased`}>{children}</body>
    </html>
  )
}
