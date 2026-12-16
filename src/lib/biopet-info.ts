export const SITE_URL = 'https://biopetvet.com'

export interface BiopetFaqItem {
  question: string
  answer: string
}

export interface BiopetTeamMember {
  name: string
  role: string
  roleLines: [string, string]
  photo: string
  photoAlt: string
  photoClassName?: string
  bio: string
  specialties: string[]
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
    latitude: -22.4964456,
    longitude: -44.0936729,
  },
  phoneDisplay: '(24) 99999-9867',
  phoneSchema: '+55-24-99999-9867',
  whatsappNumber: '5524999999867',
  whatsappUrl: 'https://wa.me/5524999999867',
  email: 'contato@biopetvet.com',
  instagramUrl: 'https://www.instagram.com/biopet_examesvet/',
  instagramHandle: '@biopet_examesvet',
  mapsUrl:
    'https://www.google.com/maps/place/BIOPET+:+Laborat%C3%B3rio+Veterin%C3%A1rio+de+An%C3%A1lises+Cl%C3%ADnicas+e+Diagn%C3%B3stico+Por+Imagem+(MV+Luciana+Pereira+de+Brites)/@-22.4964456,-44.0936729,17z/data=!4m15!1m8!3m7!1s0x9ebd55cccd4689:0x6aacce1bd5b96efc!2sAv.+S%C3%A1vio+Cota+de+Almeida+Gama,+137+-+Niter%C3%B3i,+Volta+Redonda+-+RJ,+27283-526!3b1!8m2!3d-22.4964456!4d-44.0936729!16s%2Fg%2F11c5jjtkkl!3m5!1s0x9ebd82499af507:0x1642b55f28deef1d!8m2!3d-22.4964456!4d-44.0936729!16s%2Fg%2F11pzrqw01s',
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
      'Hemogasometria, ultrassom com Doppler e Elastografia, raio-X digital, PCR molecular, urinálise de 11 e 14 parâmetros e analisador bioquímico Mindray BS-200.',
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
    roleLines: ['Responsável Técnica e Proprietária', 'CRMV-RJ 12923'],
    photo: '/equipe-luciana.jpg',
    photoAlt: 'Dra. Luciana Pereira de Brites, médica veterinária da BioPet em Volta Redonda',
    photoClassName: 'object-center',
    bio: 'Médica Veterinária e Zootecnista pela UFRRJ, pós-graduada em Diagnóstico por Imagem. Atua na área desde 2014, com atualizações pela NAUS e USP de Pirassununga e aprimoramento em análises clínicas.',
    specialties: ['Diagnóstico por Imagem', 'Citologia', 'Hematologia', 'Análises Clínicas'],
  },
  {
    name: 'Lucas Orgal',
    role: 'Especialista em Ortopedia e Traumatologia',
    roleLines: ['Especialista em Ortopedia', 'e Traumatologia'],
    photo: '/equipe-lucas.jpg',
    photoAlt: 'Dr. Lucas Orgal, especialista em ortopedia veterinária da BioPet',
    photoClassName: 'object-center',
    bio: 'Médico Veterinário formado pela Universidade Severino Sombra (2014), especialista em ortopedia e traumatologia, com aprimoramento em radiologia do aparelho locomotor e pós-graduação em andamento em Neurologia e Neurocirurgia.',
    specialties: ['Ortopedia', 'Traumatologia', 'Radiologia Locomotora', 'Neurologia'],
  },
  {
    name: 'Andreza Moreira de Souza',
    role: 'Diagnóstico por Imagem e Patologia Clínica',
    roleLines: ['Diagnóstico por Imagem', 'e Patologia Clínica'],
    photo: '/Andreza.jpg',
    photoAlt: 'Dra. Andreza Moreira de Souza, diagnóstico por imagem e patologia clínica da BioPet',
    photoClassName: 'object-top scale-110 origin-top',
    bio: 'Médica Veterinária formada pela UFRRJ (2021), pós-graduada em Diagnóstico por Imagem e Endocrinologia Veterinária, com cursos pela NAUS e pós-graduação em andamento em Patologia Clínica.',
    specialties: ['Ultrassonografia', 'Endocrinologia', 'Patologia Clínica'],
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
  {
    question: 'Vocês realizam exames específicos que não estão listados no site?',
    answer:
      'Sim! Além de toda a nossa estrutura própria (imagem, análises clínicas, PCR, urinálise de 11 e 14 parâmetros, hemogasometria e testes rápidos), fazemos a coleta na BioPet e encaminhamos exames específicos para laboratórios parceiros de referência. Envie a foto do pedido pelo WhatsApp para organizarmos tudo em um só lugar.',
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
