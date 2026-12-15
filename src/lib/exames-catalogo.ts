import type { BiopetFaqItem } from './biopet-info'

export type ExameCategory = 'Imagem' | 'Laboratório' | 'Rápidos & Emergência'

export interface ExameItem {
  slug: string
  shortTitle: string
  title: string
  category: ExameCategory
  badge: string
  prazo: string
  photo: string
  photoAlt: string
  darkPhoto?: boolean
  summary: string
  description: string
  preparo: string
  indicacoes: string[]
  equipamento: string
  paineis?: string[]
  metaTitle: string
  metaDescription: string
  keywords: string[]
  faqs: BiopetFaqItem[]
}

export const EXAMES_CATALOGO: ExameItem[] = [
  {
    slug: 'ultrassonografia-veterinaria',
    shortTitle: 'Ultrassonografia',
    title: 'Ultrassonografia Veterinária',
    category: 'Imagem',
    badge: 'Laudos em até 48h',
    prazo: 'Laudo em até 48h',
    photo: '/servico-ultrassom.jpg',
    photoAlt:
      'Exame de ultrassonografia veterinária em cães e gatos na BioPet em Volta Redonda',
    summary:
      'Exame em tempo real para avaliação de órgãos abdominais, gestação e cardiologia. Laudos em até 48h.',
    description:
      'A ultrassonografia veterinária permite avaliar em tempo real a arquitetura e integridade de órgãos abdominais, gestação, trato urinário e alterações torácicas ou cervicais, sem radiação ionizante e com mínimo estresse para cães e gatos.',
    preparo:
      'Jejum alimentar de 12 horas (sem comida) quando solicitado pelo médico veterinário clínico ou para pesquisa de corpo estranho (ingestão de plástico, metal, etc.). Água pode ficar disponível normalmente; procure evitar que o pet urine logo antes do exame para facilitar a avaliação da bexiga.',
    indicacoes: [
      'Investigação de dor abdominal, vômitos, diarreia ou perda de apetite',
      'Avaliação de fígado, baço, rins, bexiga, adrenal e trato gastrointestinal',
      'Diagnóstico e acompanhamento gestacional em cadelas e gatas',
      'Pesquisa de líquidos livres, nódulos, massas e controle pós-operatório',
    ],
    equipamento:
      'Equipamento de ultrassonografia veterinária de alta definição com recursos integrados de Doppler colorido e Elastografia.',
    metaTitle: 'Ultrassonografia Veterinária em Volta Redonda – RJ',
    metaDescription:
      'Ultrassonografia veterinária abdominal, gestacional e especializada em Niterói, Volta Redonda. Preparo, indicações e laudos em até 48h na BioPet.',
    keywords: [
      'ultrassonografia veterinária Volta Redonda',
      'ultrassom pet Volta Redonda',
      'ultrassom veterinário Niterói Volta Redonda',
      'exame de ultrassom cães e gatos Sul Fluminense',
    ],
    faqs: [
      {
        question: 'Qual o jejum para ultrassonografia veterinária?',
        answer:
          'Quando solicitado pelo clínico ou para pesquisa de corpo estranho (como ingestão de plástico, metal ou outros objetos), o preparo é jejum alimentar de 12 horas, deixando água disponível normalmente. Em casos de filhotes, pets diabéticos ou emergências, confirme a orientação pelo WhatsApp.',
      },
      {
        question: 'Precisa tosar o pelo do pet para fazer o ultrassom?',
        answer:
          'Na maioria dos casos é feita apenas uma tricotomia localizada e discreta na região avaliada para garantir contato adequado do transdutor e máxima qualidade de imagem.',
      },
    ],
  },
  {
    slug: 'raio-x-digital-veterinario',
    shortTitle: 'Raio-X Digital',
    title: 'Raio-X Digital Veterinário',
    category: 'Imagem',
    badge: 'Alta resolução',
    prazo: 'Laudo em até 48h',
    photo: '/servico-raiox.jpg',
    photoAlt:
      'Radiografia digital veterinária de alta resolução realizada na BioPet Volta Redonda',
    darkPhoto: true,
    summary:
      'Diagnóstico por imagem com equipamento digital de alta resolução. Avaliação óssea, torácica e abdominal com baixa exposição à radiação.',
    description:
      'O Raio-X Digital veterinário oferece imagens nítidas em segundos, permitindo análise detalhada de estruturas ósseas, articulações, coluna, tórax e abdômen com menor dose de radiação e agilidade no posicionamento.',
    preparo:
      'Em geral não exige jejum alimentar. Caso o médico veterinário solicite projeções especiais que demandem sedação leve, orientaremos o preparo no agendamento.',
    indicacoes: [
      'Suspeita de fraturas, luxações, displasias e alterações ortopédicas',
      'Avaliação torácica em casos de tosse, cansaço ou suspeita cardiopulmonar',
      'Pesquisa de corpos estranhos, obstruções ou cálculos radiopacos',
      'Acompanhamento de consolidação óssea e estadiamento oncológico',
    ],
    equipamento:
      'Sistema de radiografia digital computadorizada com alta definição de contraste para avaliações ortopédicas, torácicas e abdominais.',
    metaTitle: 'Raio-X Digital Veterinário em Volta Redonda – RJ',
    metaDescription:
      'Raio-X digital para cães e gatos em Volta Redonda (Niterói). Avaliação ortopédica, torácica e abdominal com baixa radiação e laudos em até 48h.',
    keywords: [
      'raio x veterinário Volta Redonda',
      'radiografia digital pet Volta Redonda',
      'raio x cachorro gato Niterói Volta Redonda',
      'diagnóstico por imagem veterinário Sul Fluminense',
    ],
    faqs: [
      {
        question: 'O Raio-X Digital precisa de jejum?',
        answer:
          'Para exames radiográficos convencionais não há necessidade de jejum. Apenas quando o caso exige contenção química/sedação indicada pelo veterinário solicitante.',
      },
      {
        question: 'Posso acompanhar meu pet durante a radiografia?',
        answer:
          'Nossa equipe orienta no momento do atendimento conforme as normas de radioproteção e o perfil comportamental do paciente.',
      },
    ],
  },
  {
    slug: 'analises-clinicas-veterinarias',
    shortTitle: 'Análises Clínicas',
    title: 'Análises Clínicas Veterinárias',
    category: 'Laboratório',
    badge: 'Mindray BS-200',
    prazo: 'Laudo em até 48h',
    photo: '/servico-analises.jpg',
    photoAlt:
      'Analisador bioquímico Mindray BS-200 do laboratório veterinário BioPet em Volta Redonda',
    summary:
      'Hemograma completo, bioquímicos, urinálise, parasitológicos e painéis específicos. Resultados precisos para diagnóstico e acompanhamento.',
    description:
      'Realizamos exames laboratoriais veterinários com controle rigoroso de qualidade e leitura especializada: hemograma completo, perfis bioquímicos renais e hepáticos, urinálise, citologia, coproparasitológicos e painéis pré-operatórios.',
    preparo:
      'Para exames bioquímicos (como perfil lipídico, glicemia e função hepática), pode ser solicitado jejum alimentar de 8 a 12 horas com água à vontade. Hemograma simples geralmente não exige jejum prolongado.',
    indicacoes: [
      'Check-ups preventivos anuais e avaliação pré-anestésica / pré-cirúrgica',
      'Investigação de anemias, infecções, inflamações e doenças metabólicas',
      'Monitoramento renal, hepático e endócrino em cães e gatos',
      'Análises de urina, fezes e acompanhamento terapêutico contínuo',
    ],
    equipamento:
      'Analisador bioquímico automatizado Mindray BS-200 integrado à bancada de hematologia e patologia clínica.',
    metaTitle: 'Análises Clínicas e Exame de Sangue Pet em Volta Redonda',
    metaDescription:
      'Laboratório de análises clínicas veterinárias em Volta Redonda. Hemograma, bioquímicos no Mindray BS-200, urinálise e painéis completos na BioPet.',
    keywords: [
      'laboratório veterinário Volta Redonda',
      'exame de sangue pet Volta Redonda',
      'hemograma veterinário Volta Redonda',
      'análises clínicas veterinárias Sul Fluminense',
    ],
    faqs: [
      {
        question: 'Exame de sangue veterinário precisa de jejum?',
        answer:
          'Depende do painel solicitado: perfis bioquímicos costumam exigir 8 a 12 horas de jejum alimentar (água liberada), enquanto hemogramas isolados podem ser colhidos sem jejum prolongado.',
      },
      {
        question: 'Vocês atendem pedidos de exames pré-operatórios de outras clínicas?',
        answer:
          'Sim. Realizamos check-ups e exames pré-cirúrgicos encaminhados por qualquer médico veterinário ou clínica da região.',
      },
    ],
  },
  {
    slug: 'hemogasometria-veterinaria',
    shortTitle: 'Hemogasometria',
    title: 'Hemogasometria Veterinária',
    category: 'Rápidos & Emergência',
    badge: 'Emergências',
    prazo: 'Resultado ágil',
    photo: '/servico-hemogasometria.jpg',
    photoAlt:
      'Aparelho de hemogasometria veterinária para avaliação de gases sanguíneos na BioPet',
    summary:
      'Análise dos gases sanguíneos para avaliação do equilíbrio ácido-base, ventilação e oxigenação — essencial em emergências.',
    description:
      'A hemogasometria avalia pH sanguíneo, pressão parcial de oxigênio e gás carbônico, bicarbonato e eletrólitos críticos, fornecendo dados imediatos indispensáveis para estabilização de pacientes em emergência ou terapia intensiva.',
    preparo:
      'Não requer jejum prévio. A coleta é realizada com cuidado técnico conforme solicitação do médico veterinário assistente.',
    indicacoes: [
      'Pacientes com desconforto respiratório ou alterações cardiopulmonares agudas',
      'Avaliação de distúrbios ácido-base e desequilíbrios eletrolíticos',
      'Suporte diagnóstico para pacientes críticos, choque ou intoxicações',
      'Monitoramento intensivo e ajuste de condutas emergenciais',
    ],
    equipamento:
      'Analisador de gases sanguíneos e eletrólitos dedicado ao atendimento veterinário de precisão.',
    metaTitle: 'Hemogasometria Veterinária em Volta Redonda – RJ',
    metaDescription:
      'Hemogasometria veterinária em Volta Redonda para avaliação rápida de gases sanguíneos, pH e oxigenação em emergências. BioPet Diagnóstico Veterinário.',
    keywords: [
      'hemogasometria veterinária Volta Redonda',
      'gasometria cães e gatos Volta Redonda',
      'exame emergência veterinária Sul Fluminense',
    ],
    faqs: [
      {
        question: 'Para que serve a hemogasometria em cães e gatos?',
        answer:
          'Ela mede rapidamente oxigenação, ventilação e equilíbrio ácido-base no sangue, orientando o veterinário em decisões críticas e pacientes internados ou em emergência.',
      },
      {
        question: 'Como agendar uma hemogasometria na BioPet?',
        answer:
          'Entre em contato pelo WhatsApp (24) 99999-9867 informando o pedido veterinário e a urgência do paciente.',
      },
    ],
  },
  {
    slug: 'doppler-veterinario',
    shortTitle: 'Doppler',
    title: 'Ultrassom com Doppler Veterinário',
    category: 'Imagem',
    badge: 'Fluxo em tempo real',
    prazo: 'Laudo em até 48h',
    photo: '/servico-doppler.jpg',
    photoAlt:
      'Exame de ultrassom com Doppler veterinário na BioPet em Volta Redonda',
    summary:
      'Avaliação do fluxo sanguíneo em tempo real para diagnóstico de alterações cardíacas, vasculares e abdominais.',
    description:
      'O estudo com Doppler colorido e espectral complementa a ultrassonografia convencional ao mapear a direção, velocidade e padrão da circulação sanguínea em órgãos, vasos abdominais e nódulos.',
    preparo:
      'Segue o mesmo preparo do exame ultrassonográfico indicado (jejum alimentar de 12 horas quando solicitado pelo clínico ou em pesquisa de corpo estranho; água pode ficar disponível).',
    indicacoes: [
      'Avaliação vascular de fígado, rins, baço e vasos abdominais (como pesquisa de shunts)',
      'Caracterização de vascularização em nódulos e massas internas',
      'Investigação de trombos, hipertensão portal e alterações hemodinâmicas',
      'Complementação avançada de exames ultrassonográficos complexos',
    ],
    equipamento:
      'Sistema de ultrassonografia com Doppler colorido e pulsado de alta sensibilidade para pequenos animais.',
    metaTitle: 'Ultrassom com Doppler Veterinário em Volta Redonda – RJ',
    metaDescription:
      'Ultrassonografia com Doppler veterinário em Volta Redonda para avaliação vascular, abdominal e de fluxo sanguíneo em cães e gatos na BioPet.',
    keywords: [
      'doppler veterinário Volta Redonda',
      'ultrassom com doppler pet Volta Redonda',
      'exame vascular veterinário Sul Fluminense',
    ],
    faqs: [
      {
        question: 'Qual a diferença entre ultrassom comum e ultrassom com Doppler?',
        answer:
          'Enquanto o ultrassom convencional mostra a anatomia dos órgãos, o Doppler analisa o fluxo sanguíneo em tempo real dentro dos vasos e tecidos, trazendo informações essenciais para casos vasculares e nodulares.',
      },
      {
        question: 'O exame com Doppler causa dor ao animal?',
        answer:
          'Não. É um procedimento totalmente não invasivo e indolor, realizado com o pet confortável.',
      },
    ],
  },
  {
    slug: 'elastografia-veterinaria',
    shortTitle: 'Elastografia',
    title: 'Elastografia Veterinária',
    category: 'Imagem',
    badge: 'Não invasivo',
    prazo: 'Laudo em até 48h',
    photo: '/servico-elastografia.jpg',
    photoAlt:
      'Imagem de elastografia veterinária para avaliação tecidual na BioPet Volta Redonda',
    darkPhoto: true,
    summary:
      'Avalia a rigidez dos tecidos internos de forma não invasiva, auxiliando no diagnóstico e acompanhamento de diversas doenças.',
    description:
      'A elastografia é uma técnica avançada de ultrassonografia que mede a elasticidade e rigidez de órgãos e lesões focais sem necessidade de procedimentos invasivos, agregando precisão na investigação hepática, esplênica e nodular.',
    preparo:
      'Quando associada à avaliação abdominal, segue o preparo da ultrassonografia (jejum alimentar de 12 horas quando solicitado pelo clínico ou em pesquisa de corpo estranho, com água disponível) conforme orientação no agendamento.',
    indicacoes: [
      'Avaliação complementar de hepatopatias crônicas e alterações parenquimatosas',
      'Análise de rigidez de nódulos hepáticos, esplênicos ou superficiais',
      'Apoio ao médico veterinário na decisão sobre biópsias ou condutas clínicas',
      'Acompanhamento evolutivo não invasivo de doenças teciduais',
    ],
    equipamento:
      'Tecnologia de elastografia integrada ao equipamento de ultrassonografia diagnóstica de alta resolução.',
    metaTitle: 'Elastografia Veterinária em Volta Redonda – RJ',
    metaDescription:
      'Elastografia veterinária não invasiva em Volta Redonda para avaliação de rigidez tecidual em cães e gatos. Tecnologia diagnóstica avançada na BioPet.',
    keywords: [
      'elastografia veterinária Volta Redonda',
      'elastografia hepática cães gatos RJ',
      'diagnóstico por imagem avançado veterinário',
    ],
    faqs: [
      {
        question: 'A elastografia substitui a biópsia em todos os casos?',
        answer:
          'A elastografia fornece dados valiosos e não invasivos sobre a rigidez dos tecidos, auxiliando o clínico a definir com mais segurança a conduta e a real necessidade de procedimentos invasivos.',
      },
      {
        question: 'É necessário anestesia para fazer elastografia?',
        answer:
          'Em pacientes colaborativos o exame é feito acordado, de forma tranquila e indolor, junto ao ultrassom.',
      },
    ],
  },
  {
    slug: 'testes-rapidos-veterinarios',
    shortTitle: 'Testes Rápidos',
    title: 'Testes Rápidos Veterinários',
    category: 'Rápidos & Emergência',
    badge: 'Resultado em minutos',
    prazo: 'Resultado em minutos',
    photo: '/servico-testes-rapidos.jpg',
    photoAlt:
      'Testes rápidos veterinários por imunocromatografia na BioPet em Volta Redonda',
    summary:
      'Detecção de FIV/FeLV, Cinomose, Giardia, Parvovirose, Leishmaniose, Leptospirose e doenças transmitidas por carrapato. Resultado em minutos.',
    description:
      'Testes rápidos imunocromatográficos de alta sensibilidade e especificidade para triagem ágil de doenças infecciosas e parasitárias em cães e gatos — permitindo iniciar o tratamento correto na mesma hora.',
    preparo:
      'Não requer jejum. A coleta de sangue ou swab leva poucos minutos e pode ser realizada junto a outros exames laboratoriais.',
    indicacoes: [
      'Triagem felina de FIV e FeLV (antes da adoção, vacinação ou introdução de novos gatos)',
      'Investigação rápida de Cinomose, Parvovirose e Giardia em quadros agudos',
      'Detecção de doenças do carrapato (Erliquiose, Anaplasmose, Borreliose e Dirofilariose)',
      'Painéis para Leishmaniose e Leptospirose conforme suspeita clínica',
    ],
    equipamento:
      'Kits de imunocromatografia veterinária certificados com leitura técnica padronizada e emissão rápida de resultado.',
    metaTitle: 'Testes Rápidos Veterinários em Volta Redonda (FIV/FeLV, Carrapato)',
    metaDescription:
      'Testes rápidos para cães e gatos em Volta Redonda com resultado em minutos: FIV/FeLV, Cinomose, Parvovirose, Giardia, Leishmaniose e doenças do carrapato.',
    keywords: [
      'teste rápido FIV FeLV Volta Redonda',
      'teste rápido doença do carrapato Volta Redonda',
      'exame cinomose parvovirose giardia Volta Redonda',
      'testes rápidos veterinários Sul Fluminense',
    ],
    faqs: [
      {
        question: 'Quais doenças são detectadas nos Testes Rápidos da BioPet?',
        answer:
          'Realizamos testes rápidos para FIV/FeLV, Cinomose, Giardia, Parvovirose, Leishmaniose, Leptospirose e doenças transmitidas por carrapato (Erliquiose, Anaplasmose, Borreliose e Dirofilariose).',
      },
      {
        question: 'Em quanto tempo sai o resultado do teste rápido?',
        answer:
          'O resultado fica pronto em minutos, agilizando a conduta clínica do médico veterinário.',
      },
    ],
  },
  {
    slug: 'pcr-veterinario',
    shortTitle: 'PCR',
    title: 'PCR Veterinário',
    category: 'Laboratório',
    badge: 'Biologia molecular',
    prazo: 'Alta sensibilidade',
    photo: '/servico-pcr.jpg',
    photoAlt:
      'Exame de PCR veterinário por biologia molecular na BioPet em Volta Redonda',
    summary:
      'Diagnóstico molecular de alta sensibilidade para FIV, FeLV, Cinomose, Mycoplasma felis, Leishmania, Leptospira, Doenças do Carrapato e painéis completos.',
    description:
      'O exame de PCR veterinário utiliza biologia molecular para detectar diretamente o material genético (DNA/RNA) de vírus, bactérias e hemoparasitas em cães e gatos, garantindo altíssima sensibilidade e especificidade inclusive em infecções iniciais ou casos inconclusivos.',
    preparo:
      'Não exige jejum prévio. A coleta de sangue ou swab varia conforme o agente pesquisado e segue o pedido do médico veterinário.',
    indicacoes: [
      'Confirmação molecular de FIV, FeLV e Mycoplasma felis em felinos',
      'Investigação de Cinomose e Leptospirose em cães',
      'Pesquisa de hemoparasitoses e doenças do carrapato (Babesia spp., Ehrlichia spp., Anaplasma platys)',
      'Painéis completos para Leishmania spp., Anemia Canina e Hemoparasitas',
    ],
    equipamento:
      'Plataforma de PCR veterinário molecular voltada para detecção direta de agentes infecciosos em cães e gatos.',
    paineis: [
      'Mycoplasma felis',
      'FIV',
      'Leucemia Felina (FeLV)',
      'FIV e FeLV',
      'Cinomose',
      'Babesia spp.',
      'Ehrlichia spp.',
      'Leishmania spp.',
      'Anaplasma platys',
      'Leptospira spp.',
      'Doenças do Carrapato (4 agentes)',
      'Painel Anemia Canina',
      'Painel Hemoparasitas BioPet (Ehrlichia, Babesia, Anaplasma e Leishmaniose)',
    ],
    metaTitle: 'PCR Veterinário em Volta Redonda – RJ (FIV/FeLV, Cinomose, Hemoparasitas)',
    metaDescription:
      'Exame PCR veterinário em Volta Redonda: Mycoplasma felis, FIV/FeLV, Cinomose, Babesia, Ehrlichia, Leishmania, Anaplasma, Leptospira e painéis completos na BioPet.',
    keywords: [
      'PCR veterinário Volta Redonda',
      'PCR FIV FeLV Volta Redonda',
      'PCR Cinomose Volta Redonda',
      'PCR doença do carrapato Leishmania Volta Redonda',
    ],
    faqs: [
      {
        question: 'Qual a diferença entre o exame PCR e o Teste Rápido veterinário?',
        answer:
          'O Teste Rápido é uma triagem imunocromatográfica com resultado em minutos. Já o PCR analisa diretamente o DNA ou RNA do agente infeccioso por biologia molecular, oferecendo sensibilidade superior para confirmar casos suspeitos, infecções precoces ou acompanhar tratamentos.',
      },
      {
        question: 'Quais exames e painéis de PCR a BioPet realiza?',
        answer:
          'Realizamos PCR para Mycoplasma felis, FIV, FeLV, FIV e FeLV, Cinomose, Babesia spp., Ehrlichia spp., Leishmania spp., Anaplasma platys, Leptospira spp., Doenças do Carrapato (4 agentes), Painel Anemia Canina e Painel Hemoparasitas BioPet.',
      },
    ],
  },
  {
    slug: 'urinalise-veterinaria',
    shortTitle: 'Urinálise',
    title: 'Urinálise Veterinária',
    category: 'Laboratório',
    badge: '11 e 14 parâmetros',
    prazo: 'Laudo em até 48h',
    photo: '/servico-urinalise.jpg',
    photoAlt:
      'Exame de urinálise veterinária de 11 e 14 parâmetros na BioPet em Volta Redonda',
    summary:
      'Avaliação completa da urina nas versões de 11 parâmetros e 14 parâmetros, com exame físico, químico e sedimentoscopia para saúde renal e urinária.',
    description:
      'A urinálise veterinária (disponível nas versões de 11 parâmetros e 14 parâmetros) avalia características físicas, bioquímicas e microscópicas da urina, permitindo identificar precocemente infecções urinárias, cristais, cálculos, alterações renais e distúrbios metabólicos em cães e gatos.',
    preparo:
      'A coleta pode ser feita na clínica (inclusive guiada por ultrassom quando indicada) ou trazida em frasco estéril conforme orientação. Confirme o preparo e o tempo máximo de transporte pelo WhatsApp.',
    indicacoes: [
      'Check-up renal preventivo em cães e gatos, especialmente pacientes idosos',
      'Investigação de infecção urinária, sangue na urina, dor ou aumento da frequência urinária',
      'Pesquisa de cristais, sedimentos, cilindros e proteinúria',
      'Acompanhamento de doença renal crônica e alterações endócrinas',
    ],
    equipamento:
      'Análise físico-química multiparâmetro (11 e 14 parâmetros) associada à sedimentoscopia microscópica detalhada.',
    paineis: [
      'Urinálise (11 parâmetros)',
      'Urinálise (14 parâmetros)',
      'Exame físico, químico e sedimentoscopia',
    ],
    metaTitle: 'Urinálise Veterinária em Volta Redonda – RJ (11 e 14 parâmetros)',
    metaDescription:
      'Urinálise veterinária de 11 e 14 parâmetros em Volta Redonda com avaliação físico-química e sedimentoscopia para cães e gatos na BioPet.',
    keywords: [
      'urinálise veterinária Volta Redonda',
      'exame de urina pet Volta Redonda',
      'urinálise 14 parâmetros veterinária',
      'exame renal cães gatos Volta Redonda',
    ],
    faqs: [
      {
        question: 'Qual a diferença entre Urinálise de 11 parâmetros e de 14 parâmetros?',
        answer:
          'Ambas avaliam os marcadores físico-químicos essenciais e a sedimentoscopia, mas a versão de 14 parâmetros amplia o rastreio urinário com parâmetros adicionais solicitados pelo médico veterinário para investigação renal mais detalhada.',
      },
      {
        question: 'Como funciona a coleta de urina para a urinálise?',
        answer:
          'A amostra pode ser coletada por micção espontânea em frasco estéril recente ou por coleta assistida/guiada por ultrassom (cistocentese) quando solicitada pelo veterinário. Orientamos o melhor método pelo WhatsApp.',
      },
    ],
  },
]

export const EXAME_SLUGS = EXAMES_CATALOGO.map((exame) => exame.slug)

/**
 * Busca um exame no catálogo pelo slug da rota dinâmica.
 */
export function getExameBySlug(slug: string): ExameItem | undefined {
  return EXAMES_CATALOGO.find((exame) => exame.slug === slug)
}
