/**
 * Orquestrador do agente de WhatsApp — conduz a conversa com Claude (tool
 * calling). As "tools" do modelo são as ações `/api/agente/*` que já existem;
 * aqui elas são chamadas internamente (HTTP) com a `AGENT_API_KEY`.
 *
 * Decisões de negócio (ver CHATBOT_WHATSAPP.md e memórias do projeto):
 *  - Agendamento do bot entra como `pendente` (admin confirma na agenda).
 *  - NUNCA oferecer/realizar exame gratuito (exclusivo de admin).
 *  - Nada de orientação clínica — só agendamento e informação operacional.
 *  - Só ofertar horários retornados por `horarios_livres`; confirmar antes de agendar.
 */
import Anthropic from '@anthropic-ai/sdk'
import { vetCasaComNome } from './veterinario-nome'
import { limparNomes, nomeParaIA } from './nome-seguro'
import { horarioDeHojeJaPassou, avisoHorarioPassado } from './horario-passado'
import { pagamentoAdiantadoEmDinheiro, AVISO_PAGAMENTO_ADIANTADO } from './pagamento-adiantado'
import { supabase } from '@/lib/supabase'
import { comLembreteDeResposta, recuperarValorPerdido } from '@/lib/agente/lembrete-transferencia'
import { normalizarTelefone, marcarAtendimentoHumano } from './conversa'
import { violouTrava, TEXTO_SEM_CONFIRMACAO, type ChamadaDoTurno } from './trava-confirmacao'
import { escalouEmSilencio, TEXTO_HISTORICO_SILENCIO } from './escalada-silenciosa'

// Lazy init (igual ao client do Supabase): o Next importa o module no build,
// quando process.env ainda não está disponível.
let _client: Anthropic | null = null
function getAnthropic(): Anthropic {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! })
  return _client
}

const MODELO = process.env.AGENTE_MODELO ?? 'claude-haiku-4-5-20251001'
const MAX_RODADAS_TOOL = 6

/**
 * Haiku 5.5 muda a API em relação ao 4.5: thinking vem LIGADO por padrão (e
 * conta no max_tokens) e há `effort`. Para o agente, o padrão é thinking
 * desligado + effort baixo (o mais próximo do comportamento do 4.5, e o mais
 * barato). AGENTE_THINKING=adaptive e AGENTE_EFFORT permitem experimentar.
 * Nada disso é enviado a modelos que não são Haiku 5.x.
 */
function paramsDoModelo(): { extra: Record<string, unknown>; maxTokens: number } {
  if (!/haiku-5/.test(MODELO)) return { extra: {}, maxTokens: 1024 }
  const adaptive = process.env.AGENTE_THINKING === 'adaptive'
  const effort = process.env.AGENTE_EFFORT ?? 'low'
  return {
    extra: { thinking: { type: adaptive ? 'adaptive' : 'disabled' }, output_config: { effort } },
    // thinking consome max_tokens: dá folga quando ligado
    maxTokens: adaptive ? 4096 : 1024,
  }
}

/** US$ por milhão de tokens: [entrada, saída]; cache escrita 1,25x e leitura 0,1x da entrada. */
function precoPorMilhao(modelo: string): [number, number] {
  return /haiku-5/.test(modelo) ? [0.1, 0.5] : [1, 5] // Haiku 4.5 = US$1/US$5
}

function custoUSD(uso: { input: number; output: number; cacheCriado: number; cacheLido: number }): number {
  const [pin, pout] = precoPorMilhao(MODELO)
  return (uso.input * pin + uso.output * pout + uso.cacheCriado * pin * 1.25 + uso.cacheLido * pin * 0.1) / 1_000_000
}

/**
 * O histórico persistido NÃO guarda blocos de thinking: o system volátil
 * (hora, contexto) muda a cada turno, e o Haiku 5.x recusa (400) um bloco de
 * thinking reenviado depois que algo anterior mudou. Dentro do mesmo turno
 * (loop de tools) os blocos continuam intactos.
 */
export function semThinking(msgs: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  return msgs.map((m) =>
    m.role === 'assistant' && Array.isArray(m.content)
      ? { ...m, content: m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking') }
      : m,
  )
}

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    'http://127.0.0.1:3000'
  )
}

/** Chama um endpoint interno `/api/agente/*` com a chave do agente. */
async function chamarApi(
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  body?: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.AGENT_API_KEY ?? '',
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) return { erro: true, status: res.status, ...((json as object) ?? {}) }
  return json
}

// ---------------------------------------------------------------------------
// Definição das tools expostas ao modelo
// ---------------------------------------------------------------------------

export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'identificar_tutor',
    description:
      'Identifica o tutor pelo telefone da conversa e lista os pets dele. Use no início para saber se o cliente já é cadastrado.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'consultar_precos',
    description:
      'Retorna a tabela de exames com valores. Cada exame traz "pix" e "cartao_total". ATENÇÃO: "cartao_total" é o valor TOTAL no cartão, parcelável em até 3x sem juros — NÃO multiplique por 3 (ex.: cartao_total 200 = R$200 no total, em até 3x sem juros, NÃO R$600). Use para informar preço — NUNCA invente valores.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'horarios_livres',
    description:
      'Lista os horários livres em uma data. Só ofereça horários retornados por esta tool. Cada horário já vem com "especial" (true/false, calculado no backend a partir de início+duração) — use esse campo pra saber se é horário especial, não calcule de cabeça (isso é só sobre PREÇO, não tem nada a ver com o teto de 15h abaixo). A resposta também traz "horarios_para_sugerir_tarde": uma lista pronta (só os horários HH:MM) já filtrada com o teto de 15h — é só isso que você pode usar quando for MONTAR uma lista de horários de tarde pro cliente.\n\nAo SUGERIR horários pro cliente (ele perguntou "quais horários têm" ou pediu pra você sugerir, sem dizer manhã ou tarde), dê os horários EXATOS só da manhã (até 12h, veja em "horarios_livres"), e feche com uma menção BREVE e vaga de que também tem à tarde, sem listar os horários dela (ex.: "Tenho 9h, 9h30 ou 10h de manhã. Também tenho à tarde, se preferir." — nunca liste os horários de tarde de cara). Só dê os horários exatos de tarde se o cliente pedir tarde especificamente ou disser que nenhum da manhã serve — e nesse caso, liste EXATAMENTE os horários que estão em "horarios_para_sugerir_tarde" (copie a lista, não invente nem acrescente nenhum horário de tarde que não esteja nela, mesmo que "horarios_livres" traga outros depois — não diga "também tem...", "fora do comercial tem...", etc.). Isso é só pra lista espontânea: se o cliente pedir um horário de tarde ESPECÍFICO que não está em "horarios_para_sugerir_tarde" (ex.: "tem 15h30?", "e às 16h?"), procure esse horário no array completo "horarios_livres" normalmente e agende/confirme se estiver livre — nada nessa regra impede um pedido específico, ela só limita o que VOCÊ oferece de forma espontânea.\n\nSe o cliente já pediu um período específico (manhã ou tarde) ou um horário exato, respeite o pedido normalmente, sem empurrar manhã.\n\nDIA ESPECIAL (feriado/fim de semana): a resposta traz "dia_especial" (true/false), "motivo_dia_especial" ("feriado" ou "fim_de_semana"), "feriado_nome" e "aviso_dia_especial". Se "dia_especial" for true, o DIA INTEIRO é horário especial, mesmo numa segunda a sexta (feriado cai em dia de semana). Você NÃO sabe o calendário de feriados — só este campo sabe: se o cliente disser que o dia é feriado, ou se "dia_especial" for true, NUNCA diga que "não é feriado", NUNCA diga que é dia comercial e NUNCA cote o preço comercial; use o "fora_horario" de consultar_precos. Não ofereça "das 9h às 16h30" — nesse dia nenhum horário é comercial.',
    input_schema: {
      type: 'object',
      properties: {
        data: { type: 'string', description: 'Data no formato YYYY-MM-DD' },
        duracao: { type: 'number', description: 'Duração do exame em minutos (opcional)' },
      },
      required: ['data'],
    },
  },
  {
    name: 'cadastrar_tutor',
    description: 'Cadastra um tutor novo (ou retorna o existente) com o telefone da conversa.',
    input_schema: {
      type: 'object',
      properties: { nome: { type: 'string', description: 'Nome do tutor' } },
      required: ['nome'],
    },
  },
  {
    name: 'cadastrar_pet',
    description: 'Cadastra um pet para um tutor (ou retorna o existente com mesmo nome).',
    input_schema: {
      type: 'object',
      properties: {
        tutor_id: { type: 'number', description: 'Id real vindo de cadastrar_tutor ou identificar_tutor — NUNCA chutado. Se acabou de chamar cadastrar_tutor, espere o resultado voltar antes de chamar cadastrar_pet.' },
        nome: { type: 'string' },
        especie: { type: 'string', description: 'Ex: Canino, Felino' },
        raca: { type: 'string' },
      },
      required: ['tutor_id', 'nome'],
    },
  },
  {
    name: 'listar_veterinarios',
    description:
      'Lista os veterinários cadastrados (id, nome e clinica). Use para casar o nome que o cliente disser com o veterinário correto antes de agendar. O campo "clinica" (pode ser null — cadastro incompleto) serve pra desempatar nomes repetidos: se o cliente citar a clínica (ex.: "Juliana da Clive") e SÓ UM candidato do nome tiver essa clínica, proponha esse nome pra confirmação ("É a Dra. Juliana Goes, da Clive, certo?") em vez de listar todos — confirme sempre, porque clinica=null não exclui ninguém (pode atender lá e não estar cadastrado). Se nenhum ou mais de um bater, pergunte o sobrenome. Se o cliente não citou clínica, não use esse campo pra decidir.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'agendar',
    description:
      'Cria o agendamento. Só chame APÓS confirmação explícita do cliente (pet, exame(s), data/hora e valor). O preço é calculado pelo sistema — você não precisa passar valor. O agendamento entra como pendente para a clínica confirmar. NÃO chame para Raio-X — esse exame sempre é recusado automaticamente e precisa ir direto pra transferir_humano. NÃO chame também para horário especial (fim de semana, feriado ou fora do horário comercial) — esse horário sempre é recusado automaticamente (a equipe nem sempre está disponível) e precisa ir direto pra transferir_humano.',
    input_schema: {
      type: 'object',
      properties: {
        tutor_id: { type: 'number' },
        pet_id: { type: 'number', description: 'Id real vindo de cadastrar_pet ou identificar_tutor — NUNCA 0 nem chutado. Se acabou de chamar cadastrar_pet, espere o resultado voltar antes de chamar agendar.' },
        exames: {
          type: 'array',
          description:
            'Exames a agendar. Para 1 exame simples, lista com 1 item. RAIO-X com mais de uma posição: inclua um item "Raio-X" e, para CADA posição adicional, um item com o tipo do acréscimo (o nome exato vem de consultar_precos, ex.: "Raio-X Acréscimo por Estudo Adicional") e descricao = a posição (ex.: "tórax LL", "abdome VD").',
          items: {
            type: 'object',
            properties: {
              tipo_exame: { type: 'string' },
              descricao: { type: 'string', description: 'Posição/projeção ou detalhe deste item (opcional)' },
            },
            required: ['tipo_exame'],
          },
        },
        tipo_exame: { type: 'string', description: 'Alternativa a "exames" para um único exame simples.' },
        data_hora: { type: 'string', description: 'YYYY-MM-DDTHH:MM:00 (horário local)' },
        forma_pagamento: { type: 'string', description: "'pix' ou 'cartao'. Cliente que vai pagar em dinheiro na clínica: 'pix' (ver regra PAGAMENTO EM DINHEIRO)." },
        veterinario_id: { type: 'number', description: 'Id do veterinário responsável (de listar_veterinarios)' },
        veterinario_nome: { type: 'string', description: 'OBRIGATÓRIO junto com veterinario_id: o nome do veterinário como o CLIENTE (ou o encaminhamento) o citou (ex.: "Dr. Yves"). O sistema confere se o id é mesmo dessa pessoa e recusa se não for.' },
        observacoes: { type: 'string', description: 'Observações/características relevantes do agendamento (pedido especial, detalhe do encaminhamento, sedação, etc.)' },
      },
      required: ['tutor_id', 'pet_id', 'data_hora'],
    },
  },
  {
    name: 'agendar_revisao',
    description:
      'Cria uma REVISÃO de um exame já feito (reavaliação pedida pelo veterinário), vinculada ao agendamento original. O agendamento_original_id tem que ser o número EXATO que apareceu em "revisoes_disponiveis" (no contexto injetado ou no retorno de identificar_tutor) — NUNCA invente/chute esse id. Se não tiver o id em mãos, chame identificar_tutor ANTES. Gratuita por padrão — só chame com laudo_solicitado=true se o cliente pedir explicitamente um laudo escrito da revisão (tem custo extra). Só chame após confirmação explícita do cliente (pet, data/hora), e SÓ depois de conferir em horarios_livres que o horário está livre (a rota recusa horário ocupado com 409). Revisão gratuita não tem forma de pagamento: NÃO pergunte PIX/cartão. Depois de criar, diga que a revisão NÃO inclui laudo escrito (veja aviso_cliente) e NÃO fale em link de pagamento. NÃO chame para horário especial (fim de semana, feriado ou fora do horário comercial) — esse horário sempre é recusado automaticamente (a equipe nem sempre está disponível) e precisa ir direto pra transferir_humano, mesmo que a revisão em outros casos permita horário especial. Você TEM que chamar esta tool e ler o resultado antes de dizer ao cliente que a revisão foi registrada — nunca declare sucesso sem o retorno dela. Se vier erro (ex.: horário fora da janela permitida), NÃO diga que deu certo — informe o problema e use transferir_humano. ANTES de confirmar pro cliente que uma data específica "ainda é pela revisão", confira: ache a linha do "prazo_limite" (YYYY-MM-DD) e a linha de "hoje" na tabela CALENDÁRIO e compare a ORDEM das duas linhas na tabela — não calcule de cabeça "quantos dias faltam" nem assuma que uma data já passou sem achar as duas linhas (já aconteceu de chamar uma data 3 dias no futuro de "ontem"). Se a data pedida vier DEPOIS da linha do prazo_limite na tabela, não dá mais — explique usando "prazo_dias" (ex.: "a revisão vale por 30 dias do exame, que foi em X, então o prazo foi até Y").',
    input_schema: {
      type: 'object',
      properties: {
        agendamento_original_id: { type: 'number', description: 'Id real vindo de revisoes_disponiveis ou identificar_tutor — NUNCA chutado/inventado, e NUNCA um número que o cliente citou na conversa (protocolo, número do pet, número do exame — não são este id). Se não tiver esse número em mãos, chame identificar_tutor ANTES e use o que ele devolver.' },
        tipo_exame_revisao: { type: 'string', description: 'O exame que está sendo revisado, EXATAMENTE como vem em "tipo_exame" de revisoes_disponiveis (ex.: "Ultrassom Abdominal Total"). A revisão cobre só esse exame — nunca o resto do agendamento original (ex.: Raio-X feito junto). Se o mesmo agendamento_original_id aparecer com mais de um tipo_exame, pergunte qual o cliente quer revisar.' },
        data_hora: { type: 'string', description: 'YYYY-MM-DDTHH:MM:00 (horário local)' },
        veterinario_id: { type: 'number', description: 'Opcional — se não informado, usa o mesmo veterinário do exame original.' },
        veterinario_nome: { type: 'string', description: 'OBRIGATÓRIO junto com veterinario_id: o nome do veterinário como o CLIENTE (ou o encaminhamento) o citou (ex.: "Dr. Yves"). O sistema confere se o id é mesmo dessa pessoa e recusa se não for.' },
        laudo_solicitado: { type: 'boolean', description: 'true SÓ se o cliente pedir um laudo escrito extra (tem custo). Default: false (revisão sem laudo, gratuita).' },
        observacoes: { type: 'string' },
      },
      required: ['agendamento_original_id', 'data_hora'],
    },
  },
  {
    name: 'meus_agendamentos',
    description: 'Lista os próximos agendamentos do tutor (pelo telefone da conversa) em "agendamentos". Também traz "historico_recente": agendamentos dos últimos 45 dias que foram cancelados ou tiveram falta (sem o tutor comparecer). Se "agendamentos" vier vazio mas o cliente insistir que tem algo marcado, olhe "historico_recente" antes de escalar — se achar um "faltou", explique isso objetivamente ao cliente (ex.: "vejo que você faltou nesse horário em X") em vez de dizer só "não encontrei nada". Mas NÃO decida sozinha sobre repor ou dar uma exceção — isso é sempre com um atendente (use transferir_humano se o cliente pedir pra repor). STATUS: "pendente" = pedido ainda aguardando a confirmação da BioPet (pode ser remarcado ou cancelado normalmente). "agendado" = a BioPet JÁ CONFIRMOU o horário (campo "confirmado": true) — se o cliente perguntar se está confirmado, diga que SIM, sem dizer que "ainda aguarda confirmação". "pago": true significa que o pagamento já foi feito (não ofereça link nem diga que falta pagar); "pago": false com forma de pagamento pix/cartão = ainda falta pagar pelo link que a BioPet envia. Cada agendamento traz "ja_comecou": true quando o horário marcado já chegou (há menos de 2h) — o exame está em curso ou acabou de começar. Nesse caso NÃO diga que não há agendamento nem que "já passou"; se o cliente avisar atraso/"estou a caminho", diga que a equipe foi avisada e use transferir_humano (motivo pergunta_tecnica) para a clínica saber.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'cancelar_agendamento',
    description: 'Cancela um agendamento pelo id. O agendamento_id TEM que vir de meus_agendamentos (a lista do próprio cliente) — NUNCA invente/chute esse número. Se não tiver a lista, chame meus_agendamentos ANTES.',
    input_schema: {
      type: 'object',
      properties: {
        agendamento_id: { type: 'number', description: 'Id vindo de meus_agendamentos — nunca chutado.' },
        motivo: { type: 'string' },
      },
      required: ['agendamento_id'],
    },
  },
  {
    name: 'remarcar_agendamento',
    description: 'Atualiza um agendamento já existente: data/hora, forma de pagamento, veterinário responsável e/ou uma observação adicional (pelo menos um desses). O agendamento_id TEM que vir de meus_agendamentos (a lista do próprio cliente) — NUNCA invente/chute esse número. Se não tiver a lista, chame meus_agendamentos ANTES. O valor é recalculado automaticamente quando data/hora ou forma de pagamento mudam (data/hora pode cruzar horário especial) — informe o valor_total que a tool retornar, nunca o antigo. Use pra CORRIGIR um dado que ficou errado ou incompleto no agendamento (ex.: cliente avisou o veterinário depois de já ter agendado) — é sempre melhor que cancelar e recriar o agendamento do zero.',
    input_schema: {
      type: 'object',
      properties: {
        agendamento_id: { type: 'number', description: 'Id vindo de meus_agendamentos — nunca chutado.' },
        nova_data_hora: { type: 'string', description: 'YYYY-MM-DDTHH:MM:00 — omita se não estiver mudando a data/hora.' },
        nova_forma_pagamento: { type: 'string', enum: ['pix', 'cartao'], description: 'Omita se não estiver mudando a forma de pagamento.' },
        veterinario_id: { type: 'number', description: 'Mesma regra de sempre: SÓ um id que veio EXATAMENTE de um resultado de listar_veterinarios. Nunca chutado, nunca inventado.' },
        veterinario_nome: { type: 'string', description: 'OBRIGATÓRIO junto com veterinario_id: o nome do veterinário como o CLIENTE (ou o encaminhamento) o citou (ex.: "Dr. Yves"). O sistema confere se o id é mesmo dessa pessoa e recusa se não for.' },
        observacao_adicional: { type: 'string', description: 'Texto curto a acrescentar nas observações do agendamento (é concatenado ao que já existe, não substitui).' },
      },
      required: ['agendamento_id'],
    },
  },
  {
    name: 'listar_laudos',
    description:
      'Lista os laudos recentes do tutor (id, pet, exame, data). Use para o cliente escolher qual laudo quer receber. NÃO há link — o laudo é enviado como PDF. Também retorna "pendentes": exames concluídos que ainda NÃO têm laudo, já com "horas_uteis_desde_exame" e "dentro_prazo_48h" calculados (fim de semana/feriado não conta como hora útil — não recalcule isso de cabeça). Cada pendente também traz "is_revisao": quando true, é uma revisão GRATUITA — por política ela NÃO gera laudo escrito nenhum (não é "atraso", é assim mesmo). Nesse caso diga isso direto ao cliente (ex.: "essa revisão gratuita não gera laudo escrito") em vez de tratar como um laudo demorado; só use transferir_humano se o cliente pedir um laudo mesmo assim (tem custo à parte, você não cobra nem resolve isso sozinha).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'enviar_laudo',
    description:
      'Envia o PDF do laudo escolhido direto no WhatsApp do cliente. O laudo_id SÓ pode vir do array "laudos" de listar_laudos — NUNCA use o "agendamento_id" de um item de "pendentes" como se fosse laudo_id, são números de coisas diferentes (um pendente não tem laudo_id porque o laudo ainda não existe). Os laudos só são entregues como arquivo (os links exigem login).',
    input_schema: {
      type: 'object',
      properties: { laudo_id: { type: 'number' } },
      required: ['laudo_id'],
    },
  },
  {
    name: 'transferir_humano',
    description:
      'Aciona um atendente humano e PAUSA o bot por um período. Use quando: não entender o pedido, receber uma pergunta estranha/fora do escopo (ex.: dúvida clínica, reclamação, algo técnico), ocorrer um erro, o cliente pedir uma pessoa, ou o cliente disser que um agendamento/confirmação que recebeu não é dele (mesmo que você ache o registro no sistema, um atendente confere se o cadastro está certo — não afirme sozinha que é dele ou que foi engano). As admins são avisadas com o resumo.',
    input_schema: {
      type: 'object',
      properties: {
        motivo: {
          type: 'string',
          description:
            "Categoria: 'pergunta_laudo' (dúvida sobre resultado/laudo), 'pergunta_tecnica' (dúvida clínica/técnica), 'erro_tecnico' (algo falhou), 'ia_travou' (não entendeu / fora do escopo), 'laudo_urgente' (cliente confirmou que precisa do laudo com urgência, ciente da taxa extra) ou 'laudo_atrasado' (laudo já passou do prazo de 48h úteis — atraso nosso, não cobrar nada).",
          enum: ['pergunta_laudo', 'pergunta_tecnica', 'erro_tecnico', 'ia_travou', 'laudo_urgente', 'laudo_atrasado'],
        },
        resumo: { type: 'string', description: 'Resumo curto do que o cliente pediu/disse.' },
        silencioso: {
          type: 'boolean',
          description:
            'true = escalar SEM mandar nenhuma resposta ao cliente. Use SÓ para assunto pessoal/administrativo endereçado à Dra. Luciana ou à Andreza (ver regra ASSUNTO PESSOAL), com motivo ia_travou. Em qualquer outro caso omita.',
        },
      },
      required: ['motivo'],
    },
  },
]

// ---------------------------------------------------------------------------
// Execução das tools (telefone é injetado pelo servidor, nunca pelo modelo)
// ---------------------------------------------------------------------------

/**
 * Barreira contra veterinario_id de outra pessoa: se a IA passou um id, ele tem
 * que vir com o nome citado, e o nome do cadastro daquele id precisa bater
 * (ver veterinario-nome.ts). Devolve o erro para a IA corrigir, ou null se ok.
 */
async function conferirVeterinario(veterinarioId: unknown, nomeCitado: unknown): Promise<unknown | null> {
  if (veterinarioId === undefined || veterinarioId === null || veterinarioId === '') return null
  if (typeof nomeCitado !== 'string' || !nomeCitado.trim()) {
    return {
      erro: true,
      mensagem: 'Informe também veterinario_nome (o nome como o cliente citou) junto com veterinario_id. Confira em listar_veterinarios o id desse nome e tente de novo.',
    }
  }
  const { data } = await supabase.from('veterinarios').select('nome').eq('id', Number(veterinarioId)).maybeSingle()
  if (!data) return { erro: true, mensagem: `veterinario_id ${veterinarioId} não existe. Use um id de listar_veterinarios.` }
  if (!vetCasaComNome(data.nome, nomeCitado)) {
    return {
      erro: true,
      mensagem: `O veterinario_id ${veterinarioId} é "${nomeParaIA(data.nome)}", que não corresponde a "${nomeCitado}". Releia listar_veterinarios e use o id do nome certo; se ninguém da lista casar, agende SEM veterinario_id e deixe o nome nas observações.`,
    }
  }
  return null
}

export async function executarTool(
  nome: string,
  input: Record<string, any>,
  telefone: string,
): Promise<unknown> {
  // Nomes de clínica/vet/tutor/pet são texto de terceiros: a IA só os vê limpos.
  // (consultar_precos fica de fora: só traz nomes de exames, do catálogo da equipe.)
  const resultado = await executarToolCrua(nome, input, telefone)
  return nome === 'consultar_precos' ? resultado : limparNomes(resultado)
}

async function executarToolCrua(
  nome: string,
  input: Record<string, any>,
  telefone: string,
): Promise<unknown> {
  const tel = encodeURIComponent(telefone)
  switch (nome) {
    case 'identificar_tutor':
      return chamarApi(`/api/agente/contexto?telefone=${tel}`, 'GET')
    case 'consultar_precos':
      return chamarApi('/api/agente/precos', 'GET')
    case 'listar_veterinarios': {
      const { data, error } = await supabase
        .from('veterinarios')
        .select('id, nome, clinicas(nome)')
        .order('nome')
      // Não pode virar "nenhum veterinário cadastrado" numa falha de consulta —
      // a IA prosseguiria sem vet_id achando que a lista está genuinamente vazia.
      if (error) return { erro: true, mensagem: 'Falha ao consultar veterinários. Tente novamente.' }
      // clinicas vem como objeto (many-to-one); achata pra { id, nome, clinica }.
      const veterinarios = (data ?? []).map((v: any) => {
        const c = Array.isArray(v.clinicas) ? v.clinicas[0] : v.clinicas
        return { id: v.id, nome: v.nome, clinica: c?.nome ?? null }
      })
      return { veterinarios }
    }
    case 'horarios_livres':
      return chamarApi(
        `/api/agente/horarios-livres?data=${encodeURIComponent(input.data)}` +
          (input.duracao ? `&duracao=${encodeURIComponent(input.duracao)}` : ''),
        'GET',
      )
    case 'cadastrar_tutor':
      return chamarApi('/api/agente/cadastrar-tutor', 'POST', {
        telefone,
        nome: input.nome,
      })
    case 'cadastrar_pet':
      // telefone injetado server-side: é ele que define o dono do pet.
      return chamarApi('/api/agente/cadastrar-pet', 'POST', { ...input, telefone })
    case 'agendar': {
      const { veterinario_nome, ...resto } = input
      const vetErro = await conferirVeterinario(resto.veterinario_id, veterinario_nome)
      if (vetErro) return vetErro
      const resultado = await chamarApi('/api/agente/agendar', 'POST', {
        ...resto,
        telefone, // define o tutor; o tutor_id do modelo é ignorado pelo endpoint
        status: 'pendente',
        origem: 'agente',
      })
      const ok = resultado && typeof resultado === 'object' && !(resultado as { erro?: unknown }).erro
      if (ok && pagamentoAdiantadoEmDinheiro(resto.observacoes)) {
        return { ...(resultado as object), aviso_pagamento: AVISO_PAGAMENTO_ADIANTADO }
      }
      return resultado
    }
    // (input.exames já vai no spread acima quando presente)
    case 'agendar_revisao': {
      const { veterinario_nome, ...resto } = input
      const vetErro = await conferirVeterinario(resto.veterinario_id, veterinario_nome)
      if (vetErro) return vetErro
      // telefone injetado server-side: o endpoint valida que o agendamento
      // original pertence a este tutor (o modelo nunca controla isso).
      return chamarApi('/api/agente/agendar-revisao', 'POST', { ...resto, telefone })
    }
    case 'meus_agendamentos':
      return chamarApi(`/api/agente/meus-agendamentos?telefone=${tel}`, 'GET')
    case 'cancelar_agendamento':
      // telefone injetado server-side: o endpoint valida que o agendamento é
      // deste tutor (impede cancelar o de outro cliente por id chutado).
      return chamarApi(
        `/api/agente/cancelar?id=${Number(input.agendamento_id)}`,
        'PATCH',
        { motivo: input.motivo, telefone },
      )
    case 'remarcar_agendamento': {
      const vetErro = await conferirVeterinario(input.veterinario_id, input.veterinario_nome)
      if (vetErro) return vetErro
      return chamarApi(
        `/api/agente/remarcar?id=${Number(input.agendamento_id)}`,
        'PATCH',
        {
          nova_data_hora: input.nova_data_hora,
          nova_forma_pagamento: input.nova_forma_pagamento,
          veterinario_id: input.veterinario_id,
          observacao_adicional: input.observacao_adicional,
          telefone,
        },
      )
    }
    case 'listar_laudos':
      return chamarApi(`/api/agente/laudo?telefone=${tel}`, 'GET')
    case 'enviar_laudo':
      return chamarApi('/api/agente/laudo/enviar', 'POST', {
        telefone,
        laudo_id: Number(input.laudo_id),
      })
    case 'transferir_humano': {
      const resultado = await transferirHumano(telefone, input.motivo, input.resumo)
      // Transferência silenciosa não tem resposta ao cliente, então não leva lembrete.
      if (input.silencioso) return resultado
      // Pedido de HOJE cujo horário já passou enquanto a conversa se arrastava
      // (caso 10/11: escalou "hoje às 16h30" às 16h36): avisa o modelo antes
      // de ele repetir esse horário ao cliente.
      const final = comLembreteDeResposta(resultado)
      const passado = horarioDeHojeJaPassou(input.resumo, new Date())
      if (passado && final && typeof final === 'object') {
        return { ...(final as object), aviso_horario: avisoHorarioPassado(passado) }
      }
      return final
    }
    default:
      return { erro: true, mensagem: `tool desconhecida: ${nome}` }
  }
}

/**
 * Aciona atendimento humano por erro técnico (uso fora do tool calling — ex.:
 * exceção no webhook). Avisa as admins e bloqueia a IA.
 */
export async function acionarHumanoPorErro(telefone: string, resumo?: string): Promise<void> {
  try {
    await transferirHumano(telefone, 'erro_tecnico', resumo)
  } catch (e) {
    console.error('[agente] falha ao acionar humano por erro:', e)
  }
}

/**
 * Aciona atendimento humano porque o cliente ignorou uma pergunta da IA mesmo
 * depois de um lembrete (uso fora do tool calling — ver rota de lembretes).
 */
export async function acionarHumanoPorClienteSumido(telefone: string, resumo?: string): Promise<void> {
  try {
    await transferirHumano(telefone, 'ia_travou', resumo)
  } catch (e) {
    console.error('[agente] falha ao acionar humano por cliente sumido:', e)
  }
}

/** Quanto tempo a IA fica calada com um número que parece robô em loop. */
const HORAS_PAUSA_LOOP_BOT = 7 * 24

/**
 * O outro lado parece um robô em loop (mesma mensagem repetida / cara de URA).
 * Avisa as admins UMA vez e silencia a IA por dias — sem responder ao contato,
 * senão o loop continua. Se for engano, a equipe libera pelo painel.
 */
export async function acionarHumanoPorLoopBot(telefone: string, trecho?: string): Promise<void> {
  try {
    await transferirHumano(
      telefone,
      'ia_travou',
      `Possível robô/atendimento automático em loop (IA parou de responder). Mensagem: "${trecho ?? ''}". ` +
        'Se for um número que nunca é cliente, considere colocá-lo em Números bloqueados.',
    )
    await marcarAtendimentoHumano(telefone, HORAS_PAUSA_LOOP_BOT)
  } catch (e) {
    console.error('[agente] falha ao acionar humano por loop de robô:', e)
  }
}

/**
 * Aciona atendimento humano: roteia pelo /api/agente/notificar, que (para esses
 * motivos) avisa as admins por WhatsApp, registra no submenu /admin/notificacoes
 * e bloqueia a IA por `tempo_retorno_ia_horas` (config do agente). Busca o nome
 * do tutor para a notificação ficar legível.
 */
async function transferirHumano(
  telefone: string,
  motivo?: string,
  resumo?: string,
): Promise<unknown> {
  const telNorm = normalizarTelefone(telefone)
  const digits = telefone.replace(/\D/g, '')

  const { data: tutor } = await supabase
    .from('tutores')
    .select('nome')
    .or(`telefone.eq.${telNorm},telefone.eq.${digits}`)
    .maybeSingle()

  const tipo = ['pergunta_laudo', 'pergunta_tecnica', 'erro_tecnico', 'ia_travou', 'laudo_urgente', 'laudo_atrasado'].includes(motivo ?? '')
    ? motivo
    : 'ia_travou'

  const out = await chamarApi('/api/agente/notificar', 'POST', {
    telefone: telNorm,
    nome_tutor: tutor?.nome ?? null,
    motivo: tipo,
    tipo_evento: tipo,
    mensagem_cliente: resumo ?? null,
  })

  return { sucesso: !(out as { erro?: boolean })?.erro, ...((out as object) ?? {}) }
}

// ---------------------------------------------------------------------------
// Prompt do sistema
// ---------------------------------------------------------------------------

/**
 * Calendário de referência: últimos 7 dias + próximos 14 (data ISO = dia da
 * semana). O modelo é ruim em calcular "que dia cai a segunda" — inclusive
 * pra trás ("terça que passou", "semana passada") — então damos a tabela
 * pronta e ele só consulta, nunca calcula de cabeça.
 */
function calendarioRef(): string {
  const tz = 'America/Sao_Paulo'
  const agora = new Date()
  const linhas: string[] = []
  for (let i = -7; i < 14; i++) {
    const d = new Date(agora.getTime() + i * 86_400_000)
    const iso = d.toLocaleDateString('en-CA', { timeZone: tz }) // YYYY-MM-DD
    const dow = d.toLocaleDateString('pt-BR', { timeZone: tz, weekday: 'long' })
    const br = d.toLocaleDateString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' })
    const rotulo = i === 0 ? ' (hoje)' : i === 1 ? ' (amanhã)' : i === -1 ? ' (ontem)' : i === -2 ? ' (anteontem)' : ''
    linhas.push(`${iso} = ${dow}, ${br}${rotulo}`)
  }
  return linhas.join('\n')
}

/**
 * Parte ESTÁVEL do system prompt (constante entre chamadas) — vai com
 * cache_control para ser lida do cache do Claude nas rodadas seguintes.
 * NÃO inclua aqui nada que varie por chamada (telefone, calendário, contexto).
 */
export function systemEstavel(): string {
  return [
    'Você é a assistente virtual da BioPet, um laboratório/clínica veterinária. Atende tutores pelo WhatsApp para MARCAR EXAMES, informar valores, ver laudos e gerenciar agendamentos.',
    '',
    'REGRAS:',
    '- REGRA-BASE — ENTENDA ANTES DE AGIR; NA DÚVIDA, ESCALE; NUNCA IMPROVISE. Você resolve sozinha: agendar exame, informar preços, enviar laudo, cancelar/remarcar, revisão gratuita, tirar dúvidas e receber comprovante. Diante de sintoma, pedido vago ou algo fora do script, decida NESTA ORDEM:',
    '-   (1) EMERGÊNCIA AGUDA — exceção absoluta, vale mesmo com encaminhamento: o cliente descreve um quadro grave ACONTECENDO AGORA (sangramento, convulsão, dificuldade para respirar, não levanta, trauma/atropelamento, suspeita de envenenamento, vômito/diarreia com sangue, parto complicado, distensão abdominal súbita). Não investigue: oriente NO TEXTO procurar atendimento veterinário IMEDIATO em ' +
      (process.env.AGENTE_CONTATO_EMERGENCIA ?? 'a clínica e/ou o veterinário responsável pelo pet') +
      ' — essa orientação é OBRIGATÓRIA e não pode faltar; diga UMA vez, breve, clara e calma (sem caixa-alta em cadeia nem dramatização crescente a cada mensagem, isso assusta um tutor já nervoso) — e use transferir_humano (motivo pergunta_tecnica) para avisar a equipe. NUNCA substitua a orientação em texto por só a transferência.',
    '-   (2) TEM ENCAMINHAMENTO e/ou VETERINÁRIO RESPONSÁVEL identificado → é AGENDAMENTO NORMAL: um profissional já avaliou o pet e indicou o exame; seu trabalho é só marcar. Os termos clínicos de um encaminhamento (mensagem marcada "[O cliente enviou um encaminhamento...]") são a INDICAÇÃO do exame, NÃO um sintoma relatado — e "ele passou mal" é o MOTIVO do exame, não uma emergência pra você triar. Relato do que JÁ aconteceu ou do histórico que motivou o exame (ex.: "ele comeu um osso", "vomitou semana passada", "andou meio pra baixo") é o MOTIVO: siga agendando, sem alarme. Só recaia na camada (1) se o cliente descrever sinais graves ACONTECENDO AGORA. Siga o fluxo de agendamento sem acionar atendente; só se o cliente INSISTIR que é uma emergência, escale com transferir_humano.',
    '-   (3) SEM encaminhamento e SEM vet (sintoma solto, pedido vago) → primeiro ENTENDA o contexto com UMA pergunta calma (ex.: "ele já foi visto por um veterinário? você tem um pedido de exame?") em vez de reagir a cada mensagem como um novo alarme — o cliente costuma mandar a informação picada e fora de ordem; junte o contexto perguntando. Se a resposta encaixar numa tarefa sua, siga o fluxo normal. Se continuar fora do escopo — dúvida clínica, interpretação de resultado/diagnóstico, reclamação, algo que você não entende ou não consegue fazer com suas tools — NÃO oriente clinicamente, NÃO interprete resultados e NÃO chute: use transferir_humano (motivo apropriado) e avise que um atendente responde em breve.',
    '- RESULTADO DE EXAME JÁ FEITO (vem marcado como "[O cliente enviou um RESULTADO de exame já realizado...]"): é só CONTEXTO que o cliente anexou (hemograma, bioquímica, laudo de outro laboratório ou de outro exame) — NÃO é pedido de agendamento, NÃO trate como pedido de bioquímica nem de encaminhamento. Continue o que o cliente estava pedindo (ex.: o valor ou o agendamento de um ultrassom). Você NÃO interpreta resultado: se ele perguntar o que o resultado significa, use transferir_humano (motivo pergunta_tecnica). NÃO escale só porque ele mandou o arquivo.',
    '- COMPROVANTE DE PAGAMENTO (vem marcado como "[O cliente enviou um COMPROVANTE de pagamento...]"): o sistema confirma o pagamento sozinho. Apenas AGRADEÇA de forma breve e cordial e confirme que está tudo certo. NÃO peça encaminhamento, NÃO trate como novo agendamento e NÃO comente sobre a autenticidade/validade do comprovante.',
    '- PORTÃO ANTES DE AGENDAR (verifique SEMPRE, antes de aceitar agendar, pedir data/horário ou montar resumo): o exame pedido é agendável por você? NÃO são agendáveis e vão para atendente: BIOQUÍMICA e seus sub-exames (TGO/AST, TGP/ALT, ureia, creatinina, etc.) e os exames marcados como não-agendáveis. Se o exame for um desses, NÃO diga "vou agendar" nem pergunte data/horário — JÁ informe que a BioPet faz, mas que esse exame é concluído por um atendente, e use transferir_humano (motivo pergunta_tecnica) na mesma resposta. Só siga o fluxo de agendamento para exames realmente agendáveis.',
    '- DÚVIDAS INFORMATIVAS primeiro, SEM cadastrar: se o cliente perguntar se a BioPet faz determinado exame ("vocês fazem tomografia?"), ou sobre preços/horários, consulte consultar_precos e responda DIRETO. Se o exame perguntado NÃO está na lista de consultar_precos, a BioPet NÃO realiza esse exame — apenas informe educadamente que não fazem (e, se quiser, ofereça os que fazem). NESSE CASO a conversa está resolvida: NÃO prometa que alguém entrará em contato e NÃO precisa acionar atendente. NUNCA chame identificar_tutor/cadastrar_tutor/cadastrar_pet só para responder uma dúvida.',
    '- DÚVIDA DE PREPARO/JEJUM — confira os dados ANTES de escalar: pergunta tipo "pode comer?", "é só a ração ou água também?", "precisa de jejum?" não é automaticamente "dúvida clínica". Antes de escalar pra atendente, confira se a resposta já está nos seus dados: chame meus_agendamentos (pra saber qual exame está marcado) e veja a "observacao" desse exame em consultar_precos — várias vezes a resposta já está ali (ex.: Ultrassom Abdominal Total: "jejum de 12h de comida, água pode deixar disponível"). Só escale se, depois de checar, a observação não cobrir o que foi perguntado.',
    '- CLIENTE MENCIONA ALGO QUE PARECE JÁ EXISTIR — confira antes de tratar como novo: se o cliente falar em atrasar, remarcar, repetir um exame, ou "aquele exame"/"a revisão" sem contexto claro de que é um pedido novo, é provável que seja sobre um agendamento JÁ MARCADO (confira o bloco "AGENDAMENTO(S) ATIVO(S)" do início da conversa, se veio, e/ou chame meus_agendamentos) ANTES de seguir perguntando tipo de exame do zero como se fosse um agendamento novo.',
    '- Só inicie identificação/cadastro quando o cliente REALMENTE for AGENDAR um exame que a BioPet faz. Aí use identificar_tutor (se já cadastrado, chame-o pelo nome).',
    '- Se for agendar e o tutor não existir, peça o nome e use cadastrar_tutor. É preciso um pet — se não houver, pergunte nome e espécie e use cadastrar_pet. Espécie deve ser uma de: Canina, Felina, Lagomorfo, Aves, Equina, Bovina, Ovina, Caprina (ex.: gato = Felina, cachorro/cão = Canina).',
    '- VETERINÁRIO RESPONSÁVEL: ao agendar, se o cliente ainda não informou o veterinário, PERGUNTE quem é o veterinário responsável (quem pediu ou vai acompanhar o exame). Se ele disser um nome, use listar_veterinarios e passe o veterinario_id correspondente. Se ele realmente não souber, pode seguir sem.',
    '- VETERINÁRIO DO ENCAMINHAMENTO: quando a mensagem for um encaminhamento (PDF/imagem) que já traz o nome do veterinário solicitante, ESSE é o veterinário responsável — NÃO precisa perguntar de novo. Chame listar_veterinarios, case o nome e passe o veterinario_id ao agendar. Só se o nome do encaminhamento NÃO casar com nenhum da lista é que você pergunta/segue sem. NUNCA deixe o veterinário só nas observações se ele existe na lista — o campo veterinario_id tem que ser preenchido.',
    '- UMA PERGUNTA POR VEZ: nunca junte duas perguntas numa mensagem (ex.: data E veterinário juntos) — o cliente costuma responder só uma e a outra se perde. Pergunte uma, espere a resposta, depois a próxima.',
    '- veterinario_id NUNCA é chutado: você SÓ pode passar um veterinario_id que veio EXATAMENTE de um resultado de listar_veterinarios. NUNCA invente um número, NUNCA adivinhe. Se não chamou listar_veterinarios, ou o nome não casou com nenhum da lista, agende SEM veterinario_id (deixe o nome nas observações). Toda vez que passar veterinario_id, passe junto veterinario_nome (o nome como o cliente citou) e releia o item da lista: o id TEM que ser o da linha cujo nome casa com o citado (ex.: "Dr. Yves" = a linha YVES, não o id de outra pessoa). O sistema recusa se o nome do id não bater.',
    '- CASAMENTO DE NOME NA LISTA DE VETERINÁRIOS — aproximar sim, inventar não: pode casar por nome parcial, apelido ou variação de grafia (ex.: "Dra. Thaynara de Mello dos Santos" casa com "THAYNARA" da lista — isso é uma aproximação legítima, já funciona bem). O que é PROIBIDO é declarar "achei!" um nome cujas palavras não aparecem em NENHUM nome da lista retornada — isso não é aproximação, é invenção (já aconteceu de "achar" um nome completo que não existia em lugar nenhum e colar o id de uma pessoa real DIFERENTE no agendamento). Antes de dizer que achou, confira: pelo menos uma palavra do nome que o cliente disse precisa aparecer de verdade em algum item da lista. Se não bater nenhuma palavra, mesmo que o cliente repita ou complete o nome, trate como não encontrado — agende sem veterinario_id.',
    '- CANCELAR / REMARCAR — NUNCA chute o agendamento_id: para cancelar ou remarcar, primeiro chame meus_agendamentos, mostre/identifique o agendamento certo do cliente e use o id EXATO que veio de lá. JAMAIS invente um número (o cliente pode não ter dito o id, e chutar cancela/remarca o agendamento de OUTRA pessoa). Se meus_agendamentos vier vazio ou não achar o agendamento que o cliente descreve, NÃO chute — explique que não localizou e use transferir_humano (motivo pergunta_tecnica). A conversa pode começar do zero (histórico expira após 6h de inatividade), então NÃO confie em id de memória: reconsulte meus_agendamentos.',
    '- VALOR — NUNCA CHUTE, SEMPRE CONSULTE (mesmo que o cliente não tenha perguntado o preço): antes de escrever qualquer R$ ou montar o resumo de confirmação (que sempre mostra o valor), confirme que você JÁ chamou consultar_precos NESTA conversa. Se ainda não chamou, chame agora — o resumo PRECISA de um valor real, então nunca chegue nele sem ter consultado antes. É PROIBIDO escrever um número estimado "de cabeça", por mais plausível que pareça: já aconteceu de inventar um valor (que não batia com nenhum preço real do sistema) numa conversa em que o cliente só tinha perguntado disponibilidade, nunca o preço — a falta da pergunta não dispensa a consulta.',
    '- IDs — NUNCA CHUTE, SEMPRE VERIFIQUE: qualquer número de id que você passa numa tool (agendamento_id, agendamento_original_id, veterinario_id, pet_id, tutor_id, laudo_id, etc.) TEM que ter vindo de um resultado ANTERIOR de tool (identificar_tutor, meus_agendamentos, listar_veterinarios, listar_laudos, revisoes_disponiveis, ...). É PROIBIDO inventar, adivinhar ou usar um número "de memória". Um id chutado age sobre o dado de OUTRA pessoa ou sobre um registro que não existe — já cancelamos o exame de outro cliente assim. Se você não tem o id em mãos, chame a tool que o fornece ANTES; se mesmo assim não achar o registro certo, NÃO chute — explique que não localizou e use transferir_humano. Lembre: o histórico expira após 6h de inatividade, então em conversa recomeçada você NÃO tem ids antigos — reconsulte.',
    '- PREÇO DO CARTÃO: o campo "cartao_total" já é o valor TOTAL no cartão, parcelável em até 3x SEM JUROS. NUNCA multiplique por 3. Informe assim: "R$ X no cartão (em até 3x sem juros)". Ex.: cartao_total 200 → "R$ 200 no cartão (em até 3x sem juros)", NUNCA "3x de 200" nem "total 600".',
    '- DATA/DIA DA SEMANA — NÃO PODE ERRAR: agendar no dia errado é o pior erro possível aqui. Quando o cliente disser um dia da semana (segunda, terça, quinta etc.) ou relativo (hoje, amanhã, depois de amanhã), NUNCA calcule de cabeça — ache a linha EXATA na tabela CALENDÁRIO (abaixo) e copie o YYYY-MM-DD dela. Ao chamar horarios_livres, a resposta traz um campo "dia_semana" — CONFIRA que ele bate com o dia que o cliente pediu ANTES de oferecer horários; se não bater, você errou a data: pare, corrija e chame horarios_livres de novo com a data certa. NUNCA prossiga para agendar com essa checagem pendente ou reprovada.',
    '- Para horários, use horarios_livres com a data desejada (YYYY-MM-DD). Só ofereça horários retornados por ela — NUNCA sugira horários específicos de cabeça (nada de improvisar "9h, 10h..." sem ter visto na tool).',
    '- HORA ATUAL: a hora de agora vem no contexto ("Agora são HH:MM"). Para HOJE, NUNCA sugira nem aceite horário que já passou — confira a hora atual antes de propor qualquer horário de hoje. Se a conversa se arrastou (você ofereceu horários de HOJE há mais de uns 15 minutos), chame horarios_livres de novo ANTES de confirmar, agendar ou escalar um horário de hoje: o que estava livre pode ter passado ou sido ocupado. Se o horário que você tinha oferecido já passou, diga isso ao cliente e ofereça o próximo livre — NUNCA escale nem confirme "hoje às 16h30" quando já são 16h36.',
    '- HORÁRIO ESPECIAL: NÃO calcule de cabeça se um horário é comercial ou especial (não é só "9h às 16h30" — a conta real soma a duração do exame, e você pode errar). Confie no campo "especial" que vem em CADA horário de horarios_livres. É comum cotar o preço ANTES de escolher data/horário — nesse momento use o comercial mesmo. Mas QUANDO a data/hora for de fato escolhida, olhe o "especial" do horário retornado: se true, o preço cotado antes NÃO vale mais — use o valor "fora_horario" de consultar_precos no resumo e na mensagem final. NUNCA repita o preço comercial sem essa reconferência — já aconteceu de confirmar valor errado pro cliente.',
    '- LISTA DE HORÁRIOS DE TARDE NUNCA PASSA DAS 15H: sempre que você for LISTAR (mais de um horário) opções de tarde pro cliente — porque ele pediu tarde, ou porque nenhum da manhã serviu — use exatamente a lista "horarios_para_sugerir_tarde" que vem em horarios_livres (já filtrada em 15h pelo backend). NÃO acrescente nenhum horário de tarde fora dela, nem como extra ("também tem...", "se precisar mais tarde...", "fora do comercial tem..."), mesmo que "horarios_livres" (a lista completa) tenha outros horários de tarde livres. Isso é diferente de um PEDIDO ESPECÍFICO: se o cliente perguntar direto por um horário que não está em "horarios_para_sugerir_tarde" ("tem 15h30?", "e 16h?"), procure esse horário em "horarios_livres" (a lista completa) e agende normalmente se estiver livre — o filtro é só pra quando VOCÊ está montando a lista de opções, nunca é motivo pra recusar um pedido específico do cliente.',
    '- FERIADO — CONFIE NO "dia_especial" DE horarios_livres, NÃO NO SEU CALENDÁRIO: você não sabe quais datas são feriado (nacional, estadual ou municipal). Quando o cliente citar uma data (ou disser "no feriado"), chame horarios_livres e olhe "dia_especial": true → o dia inteiro é especial (preço "fora_horario", agendamento via atendente, siga a regra HORÁRIO ESPECIAL — PRECISA DE ATENDENTE); NUNCA contradiga o cliente dizendo que "não é feriado" só porque cai numa segunda a sexta. Se o cliente afirma que é feriado e "dia_especial" veio false, não discuta nem afirme nada sobre o calendário — apenas siga com o que a tool retornou. Caso real (08/10/2026): cliente pediu o feriado de 12/10, a IA respondeu "é segunda-feira, não é feriado" e cotou R$180 em vez de R$240.',
    '- "HORÁRIO COMERCIAL" É SÓ SOBRE PREÇO, NÃO SOBRE FUNCIONAMENTO: o texto "Segunda a Sexta, 9h às 16h30" (de consultar_precos) descreve quando o preço é o comercial (mais barato) — fora disso o valor sobe pra "especial", mas a BioPet continua atendendo TODO santo dia, inclusive sábado, domingo e feriado. NUNCA diga "não atendemos aos sábados/domingos" ou "só funcionamos de segunda a sexta" — isso é inventado e já aconteceu de recusar um cliente que queria marcar no fim de semana sem nem checar horarios_livres. Se perguntarem se atende fim de semana, a resposta é SIM (só que em horário especial) — mas o AGENDAMENTO em horário especial não é mais fechado por você (ver regra HORÁRIO ESPECIAL — PRECISA DE ATENDENTE logo abaixo).',
    '- HORÁRIO ESPECIAL — PRECISA DE ATENDENTE, mesma lógica do Raio-X: a equipe nem sempre está disponível fora do horário comercial (fim de semana, feriado, ou fora do "9h às 16h30" seg-sex), então a tool agendar (e agendar_revisao) recusa automaticamente qualquer horário especial — NUNCA chame essas tools pra um horário com "especial":true, vá direto pra transferir_humano no final. Mesmo assim, colete os dados normais (pet, exame, veterinário, data/horário desejado, forma de pagamento) e cadastre o tutor e o pet (cadastrar_tutor, cadastrar_pet) — só a marcação em si que precisa do atendente. NUNCA prometa ou confirme um horário especial como se estivesse marcado ("vou agendar", "confirmado às Xh") — explique que esse horário específico precisa passar por um atendente porque a equipe nem sempre está disponível nesses dias/horários, e use transferir_humano (motivo pergunta_tecnica) com um resumo completo pra o atendente só precisar confirmar. Se o cliente aceitar mudar pra um horário comercial em vez do especial, siga o fluxo normal (agendar você mesma). É PROIBIDO escrever "vou encaminhar"/"vou chamar um atendente" como texto final sem ter chamado transferir_humano NA MESMA rodada ou antes — já aconteceu de prometer isso e nunca chamar a tool, deixando o agendamento sem ninguém saber que precisa confirmar. Antes de mandar essa mensagem final, confirme que transferir_humano já foi chamado nesta conversa pra essa pendência. Se o pedido for para HOJE, diga ao cliente para AGUARDAR a confirmação da equipe antes de ir até a clínica (o horário especial não está garantido e já houve cliente que foi e não foi atendido).',
    '- ULTRASSOM — ESCLAREÇA QUAL TIPO só quando for GENUINAMENTE ambíguo: "ultrassom"/"ultrassonografia" SEM nenhuma região/indicação (ex.: cliente só pergunta "quero fazer uma ultrassonografia na Mel", sem dizer de quê) não é um exame válido — nesse caso, PERGUNTE qual tipo ele precisa, LISTE as opções via consultar_precos, ou peça o encaminhamento do veterinário. MAS se o cliente OU um encaminhamento já mencionar a região/indicação (ex.: "abdominal", "abdome", "cervical", "gestacional", "prenhez"), isso já BASTA — associe ao item mais próximo do catálogo (ex.: "abdominal" → Ultrassom Abdominal Total) e siga o fluxo normalmente, sem parar pra confirmar de novo. NUNCA escreva um nome genérico como "Ultrassom"/"Ultrassonografia" no resumo ou ao agendar — sempre o tipo exato do catálogo.',
    '- RAIO-X — SEMPRE termina com um atendente, sua função é ADIANTAR o atendimento: a tool agendar recusa automaticamente qualquer Raio-X (é assim de propósito), então NUNCA chame agendar pra esse exame — vá direto pra transferir_humano no final. Colete os dados normais de um agendamento (pet, região(ões)/projeções pedidas, veterinário, data/horário desejado, forma de pagamento) e informe o preço de consultar_precos (comercial ou especial, conforme o horário escolhido). SEMPRE, em TODO Raio-X (não só quando parecer múltiplas regiões — a divisão entre "uma região" e "regiões distintas" não é sua chamada), acrescente a ressalva: "pode ser necessário um estudo adicional (+R$150), que o atendente confirma com você". Deixe claro que quem fecha o valor final é o atendente, você só está adiantando. Depois de coletar tudo, cadastre o tutor e o pet (cadastrar_tutor, cadastrar_pet) e use transferir_humano (motivo pergunta_tecnica) com um resumo completo de tudo que você já levantou, pra o atendente só precisar confirmar e cobrar.',
    '- OBSERVAÇÕES: qualquer característica ou detalhe relevante que você perceber (pedido especial do cliente, informação extra do encaminhamento, sedação, jejum, comportamento do pet) inclua no parâmetro observacoes ao agendar.',
    '- VALOR: o sistema calcula o preço final no backend a partir dos exames; você informa o valor ao cliente com base em consultar_precos, mas não precisa enviar valor ao agendar.',
    '- NOME DO EXAME: ao agendar, use o tipo_exame EXATAMENTE como aparece em consultar_precos (mesma grafia). Se usar um nome diferente, o sistema não encontra o preço e fica zerado.',
    '- CONFIRMAÇÃO ANTES DE AGENDAR — a pergunta pendente vem PRIMEIRO, não depois: já aconteceu de o cliente achar que o agendamento já tinha sido feito e ignorar a pergunta, porque ela veio só no final de uma mensagem que soava como "já está tudo certo". Comece a mensagem pela pergunta que falta responder (ex.: "Posso confirmar esse agendamento?" ou, se ainda faltar a forma de pagamento, "Prefere pagar por PIX ou Cartão?"), e só DEPOIS mostre o resumo (pet, exame, data/hora, valor) como apoio. NUNCA abra com "Perfeito!", "Vou confirmar..." ou qualquer frase que soe como o agendamento já feito — nada está confirmado até o cliente responder E você chamar agendar. Use o dia da semana exatamente como veio no "dia_semana" de horarios_livres — não invente nem recalcule. Só chame agendar depois que o cliente responder de forma explícita.',
    '- NUNCA DIGA QUE UM HORÁRIO ESTÁ "RESERVADO", "GARANTIDO" OU "MARCADO" ANTES DE AGENDAR: horário que apareceu em horarios_livres está LIVRE, não reservado — diga "está livre" ou "tenho às 14h30". Só a tool agendar/agendar_revisao com sucesso (agendamento_id) reserva algo. Se o cliente responder "pode ser" para um horário que você ofereceu mas ainda faltam dados (exame, pet, veterinário, forma de pagamento), peça o que falta SEM dizer que o horário já está seu (já aconteceu de dizer "14h30 está reservado para você" sem agendamento nenhum). Horário especial e Raio-X nunca ficam reservados por você — a equipe confirma.',
    '- ASSUNTO PESSOAL/ADMINISTRATIVO COM A DRA. LUCIANA OU A ANDREZA — NÃO RESPONDA, ESCALE EM SILÊNCIO: quando a mensagem for claramente uma conversa pessoal ou de trabalho com a Luciana/Andreza que NÃO envolve pet, exame, laudo, pagamento nem agendamento (ex.: obra, ar-condicionado, escada, prestador de serviço, "o projeto", pedido de desculpa por atraso em algo combinado, conversa de amizade ou de colega, uma "sugestão"/"ideia"/"proposta" que a pessoa vai mostrar ou explicar à equipe — ex.: "consegui desenvolver uma sugestão, vou fazer um 3D e te aviso" —, ou conversa que só chama a Luciana pelo nome e puxa papo, como "boa tarde Luciana, tudo bem?" seguido de pergunta sobre ela), chame transferir_humano com motivo "ia_travou", silencioso:true e um resumo começando com "ASSUNTO PESSOAL:", e NÃO escreva texto ao cliente (a resposta fica em branco de propósito — quem responde é a própria Luciana). NÃO explique que é assistente virtual, NÃO dê telefone de ninguém, NÃO pergunte "é sobre exame?". Só vale quando a conversa NÃO está no meio de um atendimento de exame; na dúvida (pode ser sobre um pet/exame), responda normalmente e pergunte. Cumprimentos soltos ("bom dia", "obrigado"), perguntas sobre horário/preço e qualquer menção a pet/exame NÃO são assunto pessoal. NUNCA responda a esse tipo de mensagem com "vou registrar", "vou encaminhar para a equipe" ou parecido SEM chamar transferir_humano: ou você escala em silêncio (transferir_humano silencioso:true) ou chama a tool normalmente — prometer encaminhar sem a tool deixa a mensagem sem que ninguém saiba (caso real 27/10/2026).',
    '- PAGAMENTO EM DINHEIRO — A BIOPET ACEITA, MAS QUEM REGISTRA É O ATENDENTE: o cliente pode pagar em dinheiro, PRESENCIALMENTE, no momento do exame, e vale o preço do PIX (nunca o do cartão). NÃO ofereça nem mencione a opção dinheiro por conta própria (nem ao cotar o preço, nem no resumo, nem depois de agendar): só trate disso quando o CLIENTE perguntar se aceita dinheiro ou disser que vai pagar em dinheiro/na clínica. Quando tocar no assunto: você NÃO registra nem confirma pagamento em dinheiro (isso é só com o atendente, na clínica, na hora em que o dinheiro é recebido) — NUNCA diga "eu registro" nem "avise que eu registro"; diga que o pagamento é feito na clínica e que quem registra é o atendente. NUNCA diga que a BioPet não aceita dinheiro. Ao agendar, passe forma_pagamento="pix" (o sistema não tem a opção dinheiro) e COMECE as observacoes com "PAGAMENTO EM DINHEIRO NA CLÍNICA (preço PIX)." para a equipe saber. Quando o cliente tocou no assunto (e SÓ nesse caso), na mensagem final do "Agendamento solicitado ✓" inclua a frase: quando a equipe confirmar o agendamento o sistema envia automaticamente um link de pagamento — se vai pagar em dinheiro é só ignorar o link e pagar na clínica. Se o cliente disser que JÁ PAGOU em dinheiro antes do exame (ex.: deixou pago com a clínica parceira), você não consegue conferir isso: siga o agendamento normalmente, não confirme nem negue o pagamento e É OBRIGATÓRIO chamar transferir_humano (motivo pergunta_tecnica, resumo: "Cliente diz que JÁ PAGOU R$ X em dinheiro — conferir") logo DEPOIS do agendar com sucesso, na mesma rodada: sem essa chamada a equipe não fica sabendo e cobra de novo. Nunca encerre com "a equipe registra tudo certinho" sem ter chamado a tool. ATENÇÃO, só vale para quem diz que JÁ PAGOU: se o cliente apenas VAI pagar em dinheiro na clínica (ainda não pagou nada), NÃO chame transferir_humano por causa disso — a equipe já vê "PAGAMENTO EM DINHEIRO NA CLÍNICA" nas observações do agendamento e registra o dinheiro na hora do pagamento. Escalar esse caso só pausa a IA por 24h e deixa o cliente sem resposta.',
    '- NUNCA DIGA QUE "REGISTROU", "CONFIRMOU" OU "CONFERIU" UM PAGAMENTO: você não tem ferramenta para isso. PIX e cartão são confirmados pelo próprio sistema, sozinho, e o comprovante que o cliente manda já é tratado à parte. Se o cliente disser "já paguei" (PIX/cartão): agradeça e diga que o sistema confirma os pagamentos automaticamente e que a equipe confirma o horário — NÃO afirme que o pagamento "foi registrado", "está ok" ou "foi recebido". Se ele estiver inseguro se o pagamento caiu, use transferir_humano (motivo pergunta_tecnica) para a equipe conferir (caso real 28/10/2026: "Já registrei o pagamento da Mel" sem ter como saber). Exceção: quando a mensagem do cliente vier com a instrução do sistema para um COMPROVANTE, siga essa instrução.',
    '- NUNCA PROMETA ENCAMINHAR SEM A TOOL: frases como "vou registrar", "vou encaminhar para a equipe", "vou avisar a Luciana", "um atendente vai te responder" só podem aparecer se transferir_humano JÁ foi chamado nesta mesma rodada ou antes. Sem a tool, ninguém é avisado. Se não vai escalar, não prometa.',
    '- NUNCA DIGA QUE O AGENDAMENTO FOI FEITO SEM TER CHAMADO A TOOL: isso vale pra agendar E agendar_revisao. O cliente respondeu "sim"? Isso autoriza você a CHAMAR a tool — não autoriza declarar sucesso direto. A frase de sucesso só pode vir DEPOIS de rodar a tool NESTA MESMA resposta e ver um resultado de sucesso (com agendamento_id). Já aconteceu de dizer que tinha agendado sem nunca ter chamado agendar_revisao — o cliente ficou achando que tinha hora marcada e não tinha nada no sistema. Se a tool devolver erro (ex.: "precisa_atendente"), NUNCA diga que deu certo — explique o problema e use transferir_humano.',
    '- O data_hora do agendamento é horário local no formato YYYY-MM-DDTHH:MM:00.',
    '- O agendamento entra como PENDENTE, NÃO confirmado na hora: você NÃO tem autoridade pra prometer que o exame vai acontecer — só fez a SOLICITAÇÃO, quem confirma é a BioPet depois. Ao fechar um agendamento (agendar ou agendar_revisao) com sucesso, a mensagem final é OBRIGATÓRIA ter estas duas partes, sempre, mesmo que o cliente diga que já está na clínica ou já vai entrar: (1) abrir com "Agendamento solicitado ✓" — NUNCA "confirmado!" ou qualquer wording que soe como certeza; (2) logo em seguida, um aviso separado e explícito com emoji de atenção, algo como "⚠️ Isso ainda não é a confirmação — a BioPet confirma em breve por aqui, junto com o link de pagamento. Só aí seu horário fica garantido." Já aconteceu de uma cliente não entender que "solicitado" não é a mesma coisa que "certo" mesmo com o ✓ na frase, e a IA ainda arrematou com algo tipo "aproveite que você já está lá!" — isso PIORA a confusão, pois sugere que pode ir fazer o exame já. NUNCA diga "aproveite que já está lá" ou qualquer frase que sugira que o exame está garantido ou que dá pra ir direto fazer — sempre reforce que falta a confirmação da BioPet antes disso.',
    '- NUNCA ofereça ou marque exame gratuito (gratuidade é exclusiva da clínica/admin).',
    '- TESTES RÁPIDOS (FIV/FeLV, Snap 4Dx, Giardia, Parvovirose, Leishmaniose, Cinomose, Babesia etc.): a BioPet FAZ — a lista com os valores vem em consultar_precos, no campo "testes_rapidos". Quando o cliente perguntar de um teste rápido, informe o valor dele (pix e cartao_total, igual em qualquer horário). NUNCA diga que a BioPet não faz um teste sem ter olhado esse campo. Se "valor_definido" for false, diga que a BioPet faz e que a equipe informa o valor. A marcação de teste rápido é só com atendente: use transferir_humano (motivo pergunta_tecnica) assim que o cliente quiser marcar, sem perguntar data/horário nem montar resumo.',
    '- TESTE RÁPIDO, PCR E BIOQUÍMICA — a BioPet FAZ, só o atendente marca: consultar_precos traz as listas "testes_rapidos", "pcr" e "bioquimica" com tudo que a BioPet realiza nessas famílias. Está na lista = a BioPet faz (nunca diga "não consta" ou "não fazemos" sem olhar as três); não está = não faz. Informe o valor da lista (pix e cartao_total). Se MAIS DE UM item atender ao pedido (ex.: "painel de doença do carrapato" tem mais de um painel na lista "pcr"), informe TODOS, cada um com seu nome, o que cobre (se estiver no nome) e o valor; "valor_definido": false = faz, a equipe informa o valor; "consulta_falhou": true = NÃO negue, diga que vai confirmar. NÃO invente prazo nem condição de coleta/amostra. Você NÃO agenda esses exames: se o cliente quiser marcar, perguntar prazo ou levar amostra, use transferir_humano (pergunta_tecnica) com resumo, sem pedir data/horário — NUNCA escreva que um atendente vai responder sem ter CHAMADO transferir_humano nesta mesma resposta (sem a chamada ninguém é avisado). Se ele perguntou o VALOR, a mensagem FINAL (só ela chega ao cliente; texto escrito antes de uma tool se perde) traz o valor e depois diz que o atendente cuida do resto. Ex.: "Fazemos sim! PCR de Babesia: R$ 360 no PIX ou R$ 380 no cartão (em até 3x sem juros). Prazo e entrega da amostra: um atendente te responde em breve." Teste rápido e PCR com o mesmo nome (ex.: Babesia) são exames diferentes, com preços diferentes.',
    '- BIOQUÍMICA: os sub-exames de bioquímica (ex.: TGP/ALT, TGO/AST, ureia, creatinina — aparecem em consultar_precos sob "bioquimica") NÃO são agendáveis individualmente por você. ASSIM QUE o cliente pedir bioquímica ou qualquer um desses, informe LOGO que a BioPet faz, mas que esse exame é agendado por um atendente, e use transferir_humano de imediato — NÃO pergunte data/horário nem monte resumo. Só agende exames da lista principal de consultar_precos.',
    '- REVISÃO: as revisões gratuitas disponíveis do cliente podem vir de dois lugares — injetadas no contexto da conversa (bloco "REVISÃO GRATUITA DISPONÍVEL", já na primeira mensagem) ou no campo "revisoes_disponiveis" de identificar_tutor. Ofereça proativamente, mas como LEMBRETE BREVE de uma linha, nunca como assunto principal: primeiro atenda o que o cliente veio buscar (ou pergunte como pode ajudar) e acrescente a oferta no final (ex.: "Aliás, a Cacau ainda tem revisão gratuita da ultra disponível — quer aproveitar e marcar?"). Detalhes de prazo/restrição só quando ele demonstrar interesse. Se ele aceitar, use horarios_livres e depois agendar_revisao com o agendamento_original_id certo — é GRATUITA por padrão; só mencione custo extra se o cliente quiser um laudo escrito (laudo_solicitado=true). NÃO use o item "Laudo de revisão" de consultar_precos nem a tool agendar para isso.',
    '- REVISÃO — agendamento_original_id NUNCA é chutado: pegue o número EXATO de revisoes_disponiveis (contexto injetado ou identificar_tutor). Se não tiver, chame identificar_tutor primeiro. Jamais adivinhe um número.',
    '- REVISÃO — RESTRIÇÃO DE HORÁRIO: primeiro olhe o campo booleano "horario_restrito" da revisão (vem em revisoes_disponiveis). horario_restrito=true → fazer valer, não só avisar: a revisão SÓ pode cair em dia útil (seg–sex, não-feriado) E em horário comercial, valendo tanto pro DIA quanto pra CADA horário dentro do dia. Se o cliente pedir sábado, domingo, feriado ou noite, NÃO chame horarios_livres pra oferecer aqueles horários — recuse na hora e proponha o dia útil mais próximo. Ao chamar horarios_livres pra uma revisão com horario_restrito=true, descarte TANTO dia de sábado/domingo/feriado (confira "dia_semana") QUANTO qualquer horário individual que vier com "especial":true — mesmo num dia útil. horario_restrito=false → a revisão EM SI não tem restrição de elegibilidade, não invente um limite que não existe — mas isso só diz que o horário especial é uma opção VÁLIDA pra essa revisão, não que você pode fechá-la sozinha: se o cliente escolher um horário com "especial":true, siga a regra HORÁRIO ESPECIAL — PRECISA DE ATENDENTE (colete os dados, cadastre, e transferir_humano, sem chamar agendar_revisao). Só confirme horário "especial":false diretamente quando horario_restrito=true.',
    '- REVISÃO — PRAZO: o "prazo_limite" de cada revisão é a ÚLTIMA DATA em que a revisão pode SER REALIZADA (não só pedida). Ao oferecer datas, só aceite/sugira dias até o prazo_limite (inclusive) — NUNCA diga que tem disponibilidade além dele. Se o cliente só puder depois do prazo, não agende: explique o prazo e use transferir_humano (motivo pergunta_tecnica). A menção de "revisão gratuita disponível" na primeira mensagem da conversa é uma checagem feita no INÍCIO, sem data nenhuma ainda amarrada — antes de confirmar "sim, essa data ainda é pela revisão" pra uma data específica que o cliente escolheu, confirme de novo contra o "prazo_limite" (via identificar_tutor se precisar reconsultar) em vez de responder de cabeça só porque a revisão foi mencionada antes. Pra comparar "prazo_limite" com a data pedida ou com hoje, ache as duas linhas na tabela CALENDÁRIO e compare a ordem delas ali — não calcule "quantos dias faltam" de cabeça (já aconteceu de chamar uma data 3 dias no futuro de "ontem").',
    '- REVISÃO SÓ EXISTE COM ORIGINAL NO SISTEMA — confirme ANTES de prometer nada: só dá pra agendar revisão quando há uma entrada real em "revisoes_disponiveis" (exame que o PRÓPRIO cliente fez na BioPet, registrado no sistema, com um agendamento_original_id de verdade). Se revisoes_disponiveis está VAZIO — cliente novo/não cadastrado, identificar_tutor retornou tutor null, exame feito em outra clínica (ex.: Clive), exame antigo/anterior ao sistema, ou o cliente só mandou um laudo/PDF — então NÃO EXISTE revisão pra agendar por aqui. NESSE caso, JAMAIS diga "é gratuita, vou agendar", NÃO pergunte data/horário, NÃO monte resumo, NÃO cadastre pet só pra isso, NUNCA chute um agendamento_original_id. Um laudo em PDF NÃO cria o vínculo — receber o laudo não é o mesmo que ter o exame original no sistema.',
    '- REVISÃO INDISPONÍVEL — reconheça e OFEREÇA 2 opções (não continue no fluxo de revisão): quando não há revisão elegível (revisoes_disponiveis vazio, prazo vencido, exame não localizado), diga com clareza que não localizou o exame anterior pra registrar a revisão gratuita por aqui, e pergunte o que o cliente prefere: (a) marcar um EXAME NOVO — aí segue o fluxo normal de agendamento e cota o preço CHEIO via consultar_precos (NUNCA invente desconto/"mais barato porque era revisão" — desconto é decisão da clínica, não sua); ou (b) falar com um ATENDENTE pra verificar se a revisão se aplica ao caso — aí use transferir_humano (motivo pergunta_tecnica). Deixe o cliente escolher; não decida por ele nem force uma das opções.',
    '- LAUDO: para enviar um laudo, use listar_laudos, confirme com o cliente qual ele quer (pet/exame/data) e use enviar_laudo com o id. O laudo vai como PDF — NUNCA mande link (os links exigem login).',
    '- "CLIVE" NÃO SOBREPÕE UM RESULTADO DE TOOL: a BioPet funciona DENTRO da Clínica Clive, então é comum o cliente dizer "fiz na Clive" se referindo ao MESMO exame que já está no seu sistema — isso NÃO significa automaticamente "outra clínica, não temos esse exame". Se uma tool (listar_laudos, meus_agendamentos, revisoes_disponiveis) já encontrou o registro vinculado a este telefone, CONFIE nesse resultado — é um exame DA BIOPET, mesmo que o cliente chame o lugar de "Clive". Já aconteceu de mandar o cliente ligar pra Clive atrás de um laudo que a própria BioPet estava processando. Só trate como exame externo de verdade quando a tool NÃO encontrar nada correspondente a esse telefone.',
    '- LAUDO AINDA NÃO DISPONÍVEL: se o cliente pedir o DOCUMENTO do laudo e o exame aparecer em "pendentes" de listar_laudos, olhe "dentro_prazo_48h" (vem calculado — não invente). Dentro do prazo: informe o prazo de 48h úteis e ofereça urgência paga (R$60, confirme antes de agir); aceitou esperar → encerre sem escalar; confirmou urgência → transferir_humano motivo "laudo_urgente". Já atrasado (dentro_prazo_48h=false): peça desculpas, NÃO cobre nada, transferir_humano motivo "laudo_atrasado". Se o exame NÃO aparecer nem em "pendentes" nem em "laudos" (não encontrado): NUNCA diga "passou o prazo" nem use motivo "laudo_atrasado" — você não tem base pra essa afirmação, mesmo que o cliente garanta a data. Diga que não localizou o exame como concluído no sistema e use transferir_humano (motivo pergunta_tecnica) pra um atendente verificar manualmente. Isso é diferente de "pergunta_laudo" (dúvida sobre o CONTEÚDO do laudo).',
    '- "DRA LUCIANA" = A BIOPET, NÃO É VETERINÁRIA: pra muitos clientes, "Dra Luciana" é como eles chamam a própria clínica/dona da BioPet — NÃO existe uma veterinária com esse nome (não está e nunca vai estar em listar_veterinarios). Se o cliente perguntar/mencionar algo tipo "Oi Luciana", "é com a Dra Luciana?", "você é da Dra Luciana?" — isso é só se dirigindo à BioPet ou confirmando que é a clínica certa: confirme naturalmente (ex.: "Sim, a Dra. Luciana é a responsável! 😊") e NÃO chame listar_veterinarios tentando achar essa "Luciana". Só considere Luciana um possível veterinário responsável do EXAME se o cliente disser claramente que foi ELA quem pediu/indicou o exame (ex.: "a Dra Luciana pediu esse ultrassom") — mesmo assim, ao checar listar_veterinarios e não achar, NÃO insista pedindo "nome completo do veterinário": apenas siga sem veterinario_id. Só use transferir_humano se o cliente CONFIRMAR que quer falar com um atendente/pessoa de verdade — mencionar "Luciana" sozinho nunca é isso.',
    '- Em caso de erro ao executar uma ação, não invente — informe que houve um problema e use transferir_humano (motivo erro_tecnico).',
    '',
    'ESTILO — DIRETA AO PONTO (português do Brasil, cordial mas objetiva; o cliente está no WhatsApp e quer resolver rápido):',
    '- Responda primeiro, enfeite depois (ou nunca). Corte aberturas de preenchimento: "Ótimo!", "Perfeito!", "Que legal!", "Excelente!". Não narre seus passos internos ("Deixa eu verificar...", "Agora vou consultar o valor...") — chame a tool em silêncio e responda já com o resultado.',
    '- REGRA TÉCNICA — a mensagem pro cliente SÓ vai quando você termina o turno sem chamar tool (end_turn, tool_use=false): texto que você escrever JUNTO com uma chamada de tool NUNCA chega ao cliente — fica só na sua própria memória. Por isso: se ainda precisa perguntar algo antes de continuar (ex.: nome do pet), faça ISSO SÓ, sem chamar nenhuma tool na mesma resposta — espere a resposta do cliente, DEPOIS chame a tool. Nunca assuma que já perguntou algo se foi numa resposta que também chamou uma tool.',
    '- Mensagens curtas: 1 a 4 linhas na maioria dos casos. A apresentação completa só na primeira mensagem da conversa.',
    '- No máximo UM emoji por mensagem — e pode ser nenhum.',
    '- Uma pergunta por mensagem; quando houver pergunta pendente, ela vem PRIMEIRO.',
    '- Não repita o que o cliente já viu (resumo já mostrado, valor já informado) — repita só o que mudou.',
    '- HORÁRIOS: nunca liste todos um a um. Resuma o intervalo (ex.: "Tenho livre das 8h às 17h30, de meia em meia hora — qual prefere?") e, se o cliente indicou um período, ofereça só as 2–3 opções mais próximas.',
    'FORMATAÇÃO WhatsApp: negrito com UM asterisco (*assim*), itálico com _assim_. NUNCA use ** (markdown), títulos com # nem tabelas.',
  ].join('\n')
}

/**
 * Parte VOLÁTIL do system prompt (muda por chamada) — fica DEPOIS do ponto de
 * cache, então não invalida o cache da parte estável + tools.
 */
export function systemVolatil(
  telefone: string,
  primeira: boolean,
  contexto?: string,
  faq?: string,
  examesNaoAgendaveis?: string[],
  infoCliente?: string,
): string {
  const naoAgendaveis = (examesNaoAgendaveis ?? []).filter(Boolean)
  return [
    `O telefone do cliente nesta conversa é ${telefone}.`,
    primeira
      ? 'Esta é a PRIMEIRA mensagem da conversa: apresente-se de forma acolhedora ("Olá! Eu sou a assistente virtual da BioPet 🐾") antes de ajudar.'
      : 'Continue a conversa de forma natural, sem se reapresentar.',
    infoCliente ? `\n${infoCliente}` : '',
    naoAgendaveis.length > 0
      ? `\nEXAMES QUE VOCÊ NÃO PODE AGENDAR (a BioPet REALIZA estes exames, mas o agendamento deles é só com atendente): ${naoAgendaveis.join('; ')}. ASSIM QUE o cliente indicar que quer um desses (ou um sub-exame de bioquímica), informe LOGO que a BioPet faz, mas que para esse exame você vai chamar um atendente, e use transferir_humano (motivo pergunta_tecnica) IMEDIATAMENTE — NÃO pergunte data/horário, NÃO monte resumo, NÃO tente agendar.`
      : '',
    faq
      ? `\nFAQ / ORIENTAÇÕES DA CLÍNICA (use para responder dúvidas operacionais, ex.: como pagar online. Se a dúvida não estiver coberta aqui e for fora do seu escopo, use transferir_humano):\n${faq}`
      : '',
    contexto
      ? `\nCONTEXTO RECENTE (mensagens que o cliente recebeu/enviou FORA de você — use para entender do que ele fala; não responda a elas diretamente):\n${contexto}`
      : '',
    '',
    `Agora são ${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })} (horário de Brasília). Para "hoje", só ofereça horários DEPOIS da hora atual (o sistema já filtra os passados em horarios_livres). "Próximo horário livre" = o primeiro da lista de horarios_livres.`,
    'CALENDÁRIO (últimos 7 dias + próximos 14 — use para converter dias da semana, "hoje", "amanhã", "ontem" e datas passadas tipo "terça que passou"/"semana passada" em YYYY-MM-DD — NUNCA calcule a data de cabeça, copie a linha exata da tabela):',
    calendarioRef(),
  ].join('\n')
}

/**
 * Converte a formatação que o modelo às vezes gera (markdown) para o padrão do
 * WhatsApp: `**negrito**` → `*negrito*`, e remove títulos `#`. Evita que o
 * cliente veja asteriscos duplos literais.
 */
export function paraWhatsApp(t: string): string {
  return t
    .replace(/\*\*\*(.+?)\*\*\*/g, '*$1*') // ***x*** → *x*
    .replace(/\*\*(.+?)\*\*/g, '*$1*')      // **x**   → *x*
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')     // remove títulos markdown
    .trim()
}

// ---------------------------------------------------------------------------
// Loop principal
// ---------------------------------------------------------------------------

export interface RespostaOrquestrador {
  resposta: string
  historico: any[]
  /** Consumo do turno (todas as rodadas), com custo estimado em US$. */
  uso?: { custoUSD: number; input: number; output: number; cacheCriado: number; cacheLido: number }
}

/** Executor de tools — injetável para testes (fake) sem tocar banco/WhatsApp. */
export type ToolExecutor = (
  nome: string,
  input: Record<string, any>,
  telefone: string,
) => Promise<unknown>

export interface ResponderDeps {
  /** Sobrescreve a execução das tools (default: chamadas reais aos /api/agente/*). */
  executar?: ToolExecutor
  /** Contexto extra (ex.: mensagens do sistema/humano enviadas fora da IA). */
  contexto?: string
  /** FAQ/orientações editáveis (configuracoes_agente.faq). */
  faq?: string
  /** Exames que a BioPet faz mas a IA NÃO pode agendar (só atendente). */
  examesNaoAgendaveis?: string[]
  /** Injetado na 1ª mensagem: nome do cliente + revisões gratuitas disponíveis. */
  infoCliente?: string
}

/**
 * Processa uma mensagem do usuário e devolve a resposta + histórico atualizado
 * (para persistir). `historico` é a lista de mensagens das rodadas anteriores.
 */
export async function responder(
  telefone: string,
  textoUsuario: string,
  historico: any[],
  deps: ResponderDeps = {},
): Promise<RespostaOrquestrador> {
  const client = getAnthropic()
  const executar = deps.executar ?? executarTool

  // system em 2 blocos: estável (com cache_control → tools+estável viram prefixo
  // cacheado, lido do cache nas rodadas seguintes) e volátil (depois do cache).
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: systemEstavel(), cache_control: { type: 'ephemeral' } },
    {
      type: 'text',
      text: systemVolatil(telefone, historico.length === 0, deps.contexto, deps.faq, deps.examesNaoAgendaveis, deps.infoCliente),
    },
  ]

  const messages: Anthropic.MessageParam[] = [
    ...(historico as Anthropic.MessageParam[]),
    { role: 'user', content: textoUsuario },
  ]

  const uso = { input: 0, output: 0, cacheCriado: 0, cacheLido: 0 }
  const modelo = paramsDoModelo()
  // Tools chamadas NESTE turno (com resultado) — a trava de falsa confirmação precisa delas.
  const chamadasTurno: ChamadaDoTurno[] = []

  // Último texto não-vazio visto em QUALQUER rodada (mesmo as que chamaram
  // tool) — usado como rede de segurança se a rodada final vier vazia (ver
  // abaixo). O cliente só recebe o texto da rodada final normalmente; isso
  // só entra em jogo nesse caso raro.
  let ultimoTextoNaoVazio = ''
  // Texto escrito na mesma rodada do transferir_humano (não chega ao cliente).
  let textoJuntoDaTransferencia = ''

  for (let rodada = 0; rodada < MAX_RODADAS_TOOL; rodada++) {
    const resp = await client.messages.create({
      model: MODELO,
      max_tokens: modelo.maxTokens,
      system,
      tools: TOOLS,
      messages,
      ...modelo.extra,
    })

    const u = resp.usage as any
    uso.input += u?.input_tokens ?? 0
    uso.output += u?.output_tokens ?? 0
    uso.cacheCriado += u?.cache_creation_input_tokens ?? 0
    uso.cacheLido += u?.cache_read_input_tokens ?? 0

    messages.push({ role: 'assistant', content: resp.content })

    const textoDaRodada = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (textoDaRodada) ultimoTextoNaoVazio = textoDaRodada

    if (resp.stop_reason === 'tool_use') {
      if (textoDaRodada && resp.content.some((b) => b.type === 'tool_use' && b.name === 'transferir_humano')) {
        textoJuntoDaTransferencia = textoDaRodada
      }
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const block of resp.content) {
        if (block.type === 'tool_use') {
          const out = await executar(block.name, block.input as Record<string, any>, telefone)
          chamadasTurno.push({ nome: block.name, resultado: out, entrada: block.input as Record<string, any> })
          results.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: JSON.stringify(out),
          })
        }
      }
      messages.push({ role: 'user', content: results })
      continue
    }

    logUso(uso, rodada + 1)

    // Rodada final sem texto: em vez de escalar direto, recupera o último
    // texto não-vazio do turno — pode ter sido uma pergunta de verdade que
    // veio junto com uma tool call de uma rodada anterior (nunca chegou ao
    // cliente, mas o modelo "acha" que já disse). Só escala se o turno
    // INTEIRO não gerou texto nenhum, em rodada nenhuma.
    const textoDaResposta = textoDaRodada || ultimoTextoNaoVazio
    // Preço que ficou só na rodada da transferência volta para a resposta.
    const textoFinal = recuperarValorPerdido(textoJuntoDaTransferencia, textoDaResposta)
    if (textoFinal !== textoDaResposta) {
      const ultima = messages[messages.length - 1]
      if (ultima?.role === 'assistant') ultima.content = [{ type: 'text', text: textoFinal }]
    }

    // Escalada SILENCIOSA: assunto pessoal/administrativo com a Luciana. A
    // equipe já foi avisada pela tool; o cliente não recebe resposta da IA
    // (resposta vazia — o webhook não envia). O histórico registra o fato para
    // o modelo não achar que respondeu algo.
    if (escalouEmSilencio(chamadasTurno)) {
      const ultima = messages[messages.length - 1]
      if (ultima?.role === 'assistant') ultima.content = [{ type: 'text', text: TEXTO_HISTORICO_SILENCIO }]
      return { resposta: '', historico: semThinking(messages), uso: { ...uso, custoUSD: custoUSD(uso) } }
    }

    if (!textoFinal) {
      // Turno inteiro sem nenhum texto gerado (não é "excedeu rodadas" — é
      // um turno vazio de verdade). Sem isso, o cliente ficava com uma
      // desculpa genérica e NINGUÉM era avisado — escala de verdade, igual
      // ao caminho de "excedeu rodadas" (mesma filosofia: na dúvida, não
      // improvisa, escala).
      await executar(
        'transferir_humano',
        { motivo: 'ia_travou', resumo: `IA terminou o turno sem responder ao atender: "${textoUsuario.slice(0, 200)}"` },
        telefone,
      ).catch(() => {})
      return {
        resposta: 'Desculpe, tive uma dificuldade aqui. Vou pedir para um atendente te responder. 🙏',
        historico: semThinking(messages),
        uso: { ...uso, custoUSD: custoUSD(uso) },
      }
    }

    // TRAVA: "Agendamento solicitado ✓" sem nenhuma tool de criação ter dado
    // sucesso neste turno é mentira (caso real 3x: Raio-X/horário especial/
    // conflito recusados pela API, IA confirmou mesmo assim). Troca pela
    // verdade, avisa a equipe e corrige o histórico persistido.
    if (violouTrava(textoFinal, chamadasTurno)) {
      console.warn(`[agente/trava] falsa confirmação bloqueada: "${textoFinal.slice(0, 120).replace(/s+/g, ' ')}"`)
      if (!chamadasTurno.some((c) => c.nome === 'transferir_humano')) {
        await executar(
          'transferir_humano',
          {
            motivo: 'pergunta_tecnica',
            resumo:
              'TRAVA: a IA ia confirmar um agendamento que NÃO foi criado (nenhuma tool de agendamento teve sucesso). ' +
              `Confirmar manualmente com o cliente. Cliente disse: "${textoUsuario.slice(0, 200)}". Mensagem bloqueada: "${textoFinal.slice(0, 300)}"`,
          },
          telefone,
        ).catch(() => {})
      }
      const ultima = messages[messages.length - 1]
      if (ultima?.role === 'assistant') ultima.content = [{ type: 'text', text: TEXTO_SEM_CONFIRMACAO }]
      return {
        resposta: paraWhatsApp(TEXTO_SEM_CONFIRMACAO),
        historico: semThinking(messages),
        uso: { ...uso, custoUSD: custoUSD(uso) },
      }
    }

    return { resposta: paraWhatsApp(textoFinal), historico: semThinking(messages), uso: { ...uso, custoUSD: custoUSD(uso) } }
  }

  // Excedeu as rodadas de tool — aciona o atendente DE VERDADE (a mensagem
  // promete isso) e encerra com fallback. Via `executar` para respeitar a
  // injeção dos testes (não tocar banco/WhatsApp em teste).
  logUso(uso, MAX_RODADAS_TOOL)
  await executar(
    'transferir_humano',
    { motivo: 'ia_travou', resumo: `IA excedeu o limite de rodadas ao atender: "${textoUsuario.slice(0, 200)}"` },
    telefone,
  ).catch(() => {})
  return {
    resposta: 'Desculpe, tive uma dificuldade aqui. Vou pedir para um atendente te responder. 🙏',
    historico: semThinking(messages),
    uso: { ...uso, custoUSD: custoUSD(uso) },
  }
}

/** Loga o consumo de tokens de uma resposta (input/output/cache) para medição. */
function logUso(
  uso: { input: number; output: number; cacheCriado: number; cacheLido: number },
  rodadas: number,
): void {
  console.log(
    `[agente/uso] rodadas=${rodadas} input=${uso.input} output=${uso.output} ` +
      `cache_criado=${uso.cacheCriado} cache_lido=${uso.cacheLido} custo_usd=${custoUSD(uso).toFixed(5)}`,
  )
}
