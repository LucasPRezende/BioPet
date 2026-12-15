export const SITE_URL = 'https://biopetvet.com'

export interface BiopetFaqItem {
  question: string
  answer: string
}

export interface BiopetTeamMember {
  name: string
  role: string
  photo: string
  photoAlt: string
  photoPosition?: string
  paragraphs: { text: string; highlight?: string }[]
  summary: string
}

export const BIOPET_INFO = {
  name: 'BioPet – Laboratório Veterinário de Análises Clínicas e Diagnóstico por Imagem',
  shortName: 'BioPet',
  street: 'Av. Sávio Cota de Almeida Gama, 137',
  neighborhood: 'Niterói',
  city: 'Volta Redonda',
  state: 'RJ',
  postalCode: '27283-526',
  country: 'BR',
  locationNote:
    'Localizada dentro da Clive (clínica parceira), atendendo tutores e clínicas parceiras de toda a região',
  geo: {
    latitude: -22.496406,
    longitude: -44.093638,
  },
  phoneDisplay: '(24) 99999-9867',
  phoneSchema: '+55-24-99999-9867',
  whatsappNumber: '5524999999867',
  whatsappUrl: 'https://wa.me/5524999999867',
  email: 'contato@biopetvet.com',
  instagramUrl: 'https://www.instagram.com/biopet_examesvet/',
  instagramHandle: '@biopet_examesvet',
  mapsUrl:
    'https://www.google.com/maps/search/?api=1&query=Av.+S%C3%A1vio+Cota+de+Almeida+Gama,+137+-+Niter%C3%B3i,+Volta+Redonda+-+RJ,+27283-526',
  mapsEmbedUrl:
    'https://maps.google.com/maps?q=Av.+S%C3%A1vio+Cota+de+Almeida+Gama,+137,+Niter%C3%B3i,+Volta+Redonda,+RJ,+27283-526&t=&z=16&ie=UTF8&iwloc=&output=embed',
  hoursStandard: 'Segunda a sexta, das 9h às 16h',
  hoursWeekend: 'Finais de semana sob disponibilidade e agendamento prévio',
  areaServed: [
    'Volta Redonda',
    'Barra Mansa',
    'Pinheiral',
    'Piraí',
    'Barra do Piraí',
    'Resende',
  ],
} as const

export const BIOPET_DIFFERENTIALS = [
  {
    num: '01',
    title: 'Foco em diagnóstico',
    description:
      'Não somos uma clínica geral. Toda nossa estrutura é dedicada à precisão e qualidade dos exames laboratoriais e por imagem.',
  },
  {
    num: '02',
    title: 'Laudos em até 48h',
    description:
      'Resultados rápidos para o médico veterinário iniciar ou ajustar o tratamento sem perder tempo precioso.',
  },
  {
    num: '03',
    title: 'Equipamentos de última geração',
    description:
      'Hemogasometria, ultrassom com Doppler e Elastografia, raio-X digital e analisador bioquímico Mindray BS-200.',
  },
  {
    num: '04',
    title: 'Equipe especializada',
    description:
      'Profissionais com pós-graduações em Diagnóstico por Imagem, Patologia Clínica, Ortopedia e Neurologia — com atualização constante em centros de referência.',
  },
] as const

export const BIOPET_TEAM: BiopetTeamMember[] = [
  {
    name: 'Luciana Pereira de Brites',
    role: 'Responsável Técnica e Proprietária • CRMV-RJ 12923',
    photo: '/equipe-luciana.jpg',
    photoAlt: 'Dra. Luciana Pereira de Brites, médica veterinária da BioPet em Volta Redonda',
    photoPosition: 'object-center',
    summary:
      'Médica Veterinária e Zootecnista formada pela UFRRJ, com pós-graduação em Diagnóstico por Imagem. Atua na área desde 2014, com cursos na NAUS e USP de Pirassununga.',
    paragraphs: [
      {
        text: 'Médica Veterinária e Zootecnista formada pela UFRRJ, com pós-graduação em Diagnóstico por Imagem. Atua na área desde 2014, com sólida experiência e constante atualização profissional por meio de cursos realizados na NAUS e na USP de Pirassununga.',
      },
      {
        text: 'Possui aprimoramento em citologia, hematologia e análises clínicas.',
      },
    ],
  },
  {
    name: 'Lucas Orgal',
    role: 'Especialista em Ortopedia e Traumatologia',
    photo: '/equipe-lucas.jpg',
    photoAlt: 'Dr. Lucas Orgal, especialista em ortopedia veterinária da BioPet',
    photoPosition: 'object-center',
    summary:
      'Médico Veterinário formado pela Universidade Severino Sombra (2014), especialista em ortopedia e traumatologia e pós-graduando em Neurologia e Neurocirurgia.',
    paragraphs: [
      {
        text: 'Médico Veterinário formado pela Universidade Severino Sombra (2014), especialista em ortopedia e traumatologia. Possui aprimoramento em radiologia do aparelho locomotor e constante atualização profissional por meio de cursos e aperfeiçoamentos.',
      },
      {
        text: 'Atualmente, também é pós-graduando em Neurologia e Neurocirurgia.',
      },
    ],
  },
  {
    name: 'Andreza Moreira de Souza',
    role: 'Diagnóstico por Imagem e Patologia Clínica',
    photo: '/Andreza.jpg',
    photoAlt: 'Dra. Andreza Moreira de Souza, diagnóstico por imagem e patologia clínica da BioPet',
    photoPosition: 'object-top',
    summary:
      'Médica Veterinária formada pela UFRRJ (2021), pós-graduada em Diagnóstico por Imagem e Endocrinologia Veterinária, pós-graduanda em Patologia Clínica.',
    paragraphs: [
      {
        text: 'Médica Veterinária formada pela UFRRJ (2021), com pós-graduação em Diagnóstico por Imagem e Endocrinologia Veterinária. Realizou cursos de atualização em ultrassonografia pela NAUS.',
      },
      {
        text: 'Atualmente é pós-graduanda em Patologia Clínica, com foco na integração diagnóstica e precisão nos resultados laboratoriais.',
      },
    ],
  },
]

export const BIOPET_FAQS: BiopetFaqItem[] = [
  {
    question: 'A BioPet atende somente pacientes da Clive ou aceita outras clínicas?',
    answer:
      'Hoje a BioPet funciona dentro da Clive (nossa clínica parceira no bairro Niterói, em Volta Redonda), mas atuamos de forma independente e focada exclusivamente em diagnóstico veterinário. Recebemos tutores encaminhados por qualquer médico veterinário e mantemos parcerias abertas com todas as clínicas de Volta Redonda e região.',
  },
  {
    question: 'Qual é o horário de funcionamento da BioPet?',
    answer:
      'Nosso horário padrão de atendimento é de segunda a sexta-feira, das 9h às 16h. Também realizamos atendimentos aos finais de semana, mediante disponibilidade de agenda e agendamento prévio pelo WhatsApp (24) 99999-9867.',
  },
  {
    question: 'Preciso de pedido do médico veterinário para realizar exames?',
    answer:
      'Sim, recomendamos a solicitação do médico veterinário responsável para garantir a escolha exata dos exames indicados ao caso do seu pet. Se tiver dúvidas sobre o pedido ou preparo, nossa equipe orienta diretamente pelo WhatsApp.',
  },
  {
    question: 'Meu pet precisa fazer jejum para ultrassonografia ou exame de sangue?',
    answer:
      'Na ultrassonografia, indica-se jejum alimentar de 12 horas (sem comida) quando pedido pelo clínico ou para pesquisa de corpo estranho (plástico, metal, etc.), podendo deixar água disponível. Já para exames bioquímicos de sangue costuma-se pedir 8 a 12 horas de jejum alimentar. Ao agendar pelo WhatsApp, confirmamos o preparo exato.',
  },
  {
    question: 'Em quanto tempo sai o resultado / laudo dos exames?',
    answer:
      'Os Testes Rápidos ficam prontos em minutos. Os demais laudos de diagnóstico por imagem e análises clínicas são entregues em até 48 horas, com acesso digital para agilizar a conduta do médico veterinário.',
  },
  {
    question: 'Onde fica a BioPet e quais cidades da região são atendidas?',
    answer:
      'Estamos na Av. Sávio Cota de Almeida Gama, 137 – Niterói, Volta Redonda – RJ (CEP 27283-526), dentro da Clive. Atendemos tutores e clínicas parceiras de Volta Redonda, Barra Mansa, Pinheiral, Piraí, Barra do Piraí e Resende.',
  },
]

/**
 * Monta URL oficial do WhatsApp da BioPet com mensagem opcional pré-preenchida.
 */
export function buildWhatsAppUrl(message?: string): string {
  const trimmed = message?.trim()
  if (!trimmed) return BIOPET_INFO.whatsappUrl
  return `${BIOPET_INFO.whatsappUrl}?text=${encodeURIComponent(trimmed)}`
}
