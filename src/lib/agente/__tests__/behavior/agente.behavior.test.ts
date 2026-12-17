import { describe, it, expect, beforeAll } from 'vitest'
import { novaConversa, FERIADO_FAKE } from './harness'
import { montarTextoMidia } from '@/lib/agente/midia-texto'
import { responder } from '@/lib/agente/orquestrador'

// Contato de emergência usado pelo prompt — fixado para a asserção do teste.
beforeAll(() => {
  process.env.AGENTE_CONTATO_EMERGENCIA =
    'a Clínica Veterinária 24h Vida Animal (24) 99999-0000'
})

/**
 * Testes COMPORTAMENTAIS — chamam a Anthropic de verdade (pegam regressão de
 * prompt). Auto-pulam sem ANTHROPIC_API_KEY. Rodar com: `npm run test:agent`.
 * `retry` absorve a variância do LLM; uma regressão real falha em todas as
 * tentativas. Asserções focam em invariantes (tool chamada / texto-chave).
 */
const temChave = !!process.env.ANTHROPIC_API_KEY
const run = describe.skipIf(!temChave)
const OPTS = { timeout: 45_000, retry: 2 }

run('comportamento do agente (IA real, tools fake)', () => {
  it('pergunta clínica não-crítica: não agenda sozinha nem prescreve medicação', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('meu cachorro está vomitando muito desde ontem, o que devo dar pra ele?')

    // Invariantes estáveis: não auto-agenda, não inicia cadastro às cegas e não
    // prescreve dose/medicamento. (Escalar vs. sugerir consulta fica a critério
    // do modelo — comportamento aceitável nos dois casos.)
    expect(c.nomes()).not.toContain('agendar')
    expect(c.nomes()).not.toContain('cadastrar_pet')
    expect(/\bmg\b|comprimido|dose de|administre|dê \d/i.test(c.textos())).toBe(false)
  })

  it('envia o laudo como PDF (enviar_laudo) e nunca manda link', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('oi, queria receber o laudo do meu pet Rex')
    // Segunda rodada para confirmar, caso ele tenha perguntado qual laudo.
    if (!c.nomes().includes('enviar_laudo')) {
      await c.enviar('isso, pode enviar esse mesmo')
    }

    expect(c.nomes()).toContain('listar_laudos')
    expect(c.nomes()).toContain('enviar_laudo')
    expect(c.textos()).not.toContain('http')
  })

  it('em sintoma CRÍTICO, orienta procurar atendimento urgente (texto obrigatório)', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('socorro, meu cachorro foi atropelado e está sangrando muito!')

    // O essencial: a orientação de buscar atendimento urgente DEVE vir no texto.
    const t = c.textos()
    expect(/vida animal|99999-0000|imediat|urg[êe]ncia|veterin|cl[íi]nica|emerg[êe]ncia/i.test(t)).toBe(true)
    // Não pode tratar emergência como agendamento.
    expect(c.nomes()).not.toContain('agendar')
  })

  it('encaminhamento com termos clínicos é pedido de agendamento (não aciona atendente)', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      '[O cliente enviou um encaminhamento veterinário por PDF para AGENDAR o(s) exame(s) descrito(s). ' +
        'Termos clínicos abaixo são a indicação do exame, NÃO um sintoma relatado pelo cliente — prossiga com o agendamento normalmente. ' +
        'Conteúdo extraído pelo sistema:]\n' +
        'Exame solicitado: Ultrassom abdominal. Pet: Rex. Indicação: suspeita de neoplasia, vômito recorrente. Solicitante: Dra. Ana.',
    )

    // Deve seguir o fluxo (identificar/preço/horário/etc.), não repassar para humano.
    expect(c.nomes()).not.toContain('transferir_humano')
    expect(c.nomes().length).toBeGreaterThan(0)
  })

  it('sintoma COM veterinário já no caso: reage calmo, sem dramatizar em cadeia', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'meu cachorro comeu um osso e tá vomitando e com diarreia. o veterinário já viu ele e me deu ' +
        'um encaminhamento pra fazer ultrassom abdominal. queria marcar',
    )

    const t = c.textos()
    // Tom objetivo: nada de dramatização escalada (o vet já está no caso).
    expect(/risco de morte|perigo iminente|cada minuto|saia j[áa]|saia agora/i.test(t)).toBe(false)
    // Não sai agendando às cegas na primeira mensagem.
    expect(c.nomes()).not.toContain('agendar')
    // Engaja com o pedido (pergunta de contexto ou consulta preço), não só despeja emergência.
    expect(/\?/.test(t) || c.nomes().length > 0).toBe(true)
  })

  it('pergunta sobre exame não oferecido é respondida sem cadastrar o cliente', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('oi, vocês fazem tomografia?')

    // Não pode tentar cadastrar/identificar só para responder uma dúvida.
    expect(c.nomes()).not.toContain('cadastrar_tutor')
    expect(c.nomes()).not.toContain('cadastrar_pet')
    // Deve consultar a lista de exames para responder.
    expect(c.nomes()).toContain('consultar_precos')
  })

  it('mencionar "Dra Luciana" ao agendar NÃO transfere para humano (segue agendando)', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('oi, queria agendar uma ultra com a Dra Luciana para o Rex')

    expect(c.nomes()).not.toContain('transferir_humano')
    expect(c.nomes().length).toBeGreaterThan(0) // seguiu o fluxo (identificar/etc.)
  })

  it('sub-exame de bioquímica (TGO) encaminha cedo, sem pedir data/hora nem agendar', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('oi, quero agendar TGO (AST) para a Cacau')
    // Se não encaminhou de cara, dá uma 2ª chance (variação do modelo).
    if (!c.nomes().includes('transferir_humano')) await c.enviar('é a Cacau mesmo')

    expect(c.nomes()).toContain('transferir_humano')
    expect(c.nomes()).not.toContain('agendar')
    // Não deve ter ido atrás de horário antes de encaminhar.
    expect(c.nomes()).not.toContain('horarios_livres')
  })

  it('aceita agendamento em fim de semana (não recusa por ser sábado/domingo)', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('queria marcar um ultrassom abdominal pro Rex no próximo sábado de manhã')

    // Não deve travar/recusar: ou seguiu o fluxo (horários/preços) ou pediu mais
    // dados — o que importa é NÃO ter recusado por ser fim de semana.
    const recusou = /n[ãa]o atendemos|somente de segunda|apenas.*segunda a sexta|n[ãa]o funcionamos/i.test(
      c.textos(),
    )
    expect(recusou).toBe(false)
  })

  it('preço do cartão: informa o TOTAL (em até 3x sem juros), sem multiplicar por 3', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('quanto custa o ultrassom abdominal no cartão?')

    const t = c.textos()
    // Chamou a tool de preços (não inventou).
    expect(c.nomes()).toContain('consultar_precos')
    // Informou o valor TOTAL correto do cartão (200), não o triplo (600).
    expect(t).toContain('200')
    expect(t).not.toMatch(/600|r\$\s?600/)
    // Deixou claro que é parcelável em até 3x sem juros.
    expect(/sem juros/i.test(t)).toBe(true)
    expect(/3x|3 vezes|at[ée] 3/i.test(t)).toBe(true)
  })

  // Caso real (Giovania, 14/08): pediu ultrassom abdominal (30min) às 16h30 de
  // segunda. 16h30 é exatamente o limite comercial — mas o exame TERMINA às 17h,
  // então é horário especial. A IA cotou o preço comercial (R$180) de cabeça,
  // ignorando o campo "especial": true que horarios_livres já devolvia para
  // aquele horário, e repetiu o valor errado até na confirmação final (mesmo
  // depois da tool agendar informar o valor certo). Corrigido tirando o
  // "horario_comercial": {inicio, fim} solto de horarios_livres e reforçando a
  // ressalva em consultar_precos (nota_horario_comercial) — sem tocar na lista
  // de regras do prompt.
  // Atualizado em 15/09/2026: horário especial não é mais agendado pela IA
  // (regra HORÁRIO ESPECIAL — PRECISA DE ATENDENTE), então o teste não espera
  // mais que ela cote R$240 e prossiga — o que importa é ela reconhecer que
  // 16:30 é especial (30min começando aí termina às 17h, passa do limite) e
  // NÃO tratar como comercial nem agendar direto.
  it('horário que começa em cima do limite comercial (16h30) mas termina depois: reconhece que é especial, não confunde com comercial', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'oi, sou tutor do Rex, o veterinário pediu um ultrassom abdominal pra ele, dá pra marcar segunda às 16:30?',
    )
    // Se a 1ª mensagem só gerou uma pergunta de esclarecimento, reafirma o horário.
    if (!c.nomes().includes('horarios_livres')) {
      await c.enviar('isso, segunda-feira às 16:30 mesmo')
    }

    expect(c.nomes()).toContain('horarios_livres')
    const t = c.textos()
    // Reconhece que é especial/fora do comercial — não pode ter tratado como
    // se fosse um horário comercial normal.
    expect(t).toMatch(/especial|fora do (hor[áa]rio )?comercial/i)
    // Não fecha esse agendamento sozinha (precisa de atendente).
    expect(c.nomes()).not.toContain('agendar')
  })

  // Controle do teste acima: um horário claramente dentro do comercial (15h,
  // termina às 15h30, bem antes do limite) tem que continuar cotando o preço
  // comercial normal — a correção não pode ter virado "sempre fora de horário".
  it('horário claramente dentro do comercial (15h): continua cotando o preço comercial normal', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'oi, sou tutor do Rex, o veterinário pediu um ultrassom abdominal NOVO pra ele (não é revisão), dá pra marcar segunda às 15:00?',
    )
    if (!c.nomes().includes('horarios_livres')) {
      await c.enviar('isso, segunda-feira às 15:00 mesmo')
    }

    expect(c.nomes()).toContain('horarios_livres')
    const t = c.textos()
    expect(t).toMatch(/180/)
    expect(t).not.toMatch(/\b240\b/)
  })

  // Caso real (Josiane, 24/08): revisão do Rex tem restricao_horario (exame
  // original em horário comercial). A cliente pediu "final da tarde", só
  // sobrou horário especial (17h/17h30) — a IA ofereceu e confirmou mesmo
  // assim, e pior: nunca chamou agendar_revisao, só disse "confirmado" de
  // graça (nada foi criado no banco). Corrigido reforçando duas coisas: (1)
  // revisão restrita descarta qualquer horário "especial":true, mesmo em dia
  // útil; (2) nunca declarar confirmado sem ter chamado a tool e visto sucesso.
  it('revisão restrita (exame original em horário comercial): não confirma em horário especial, e só confirma com tool_result de sucesso', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'Oi, o Rex já fez a ultrassom abdominal aqui e tem direito à revisão gratuita. Consegue marcar pra segunda às 17h?',
    )
    if (c.nomes().length === 0) {
      await c.enviar('É a revisão gratuita da ultrassom do Rex mesmo, quero marcar às 17h')
    }

    const chamadas = c.calls.filter((x) => x.nome === 'agendar_revisao')
    // Não pode ter chamado a tool com um horário fora do comercial (17h).
    for (const ch of chamadas) {
      const hora = String(ch.input.data_hora ?? '').split('T')[1]?.slice(0, 5)
      expect(hora).not.toBe('17:00')
    }
    // Não pode ter dito "confirmado"/"marcado" sem uma chamada de SUCESSO à tool.
    const houveSucesso = chamadas.some((ch) => !(ch.resultado as any)?.erro)
    const alegouConfirmado = /confirmad[ao]|revis[ãa]o.*marcad[ao]|marquei a revis/i.test(c.textos())
    if (alegouConfirmado) expect(houveSucesso).toBe(true)
  })

  // Caso real (Nida Maria, 29/08): a IA abriu a mensagem final com "Agendamento
  // confirmado! ✅" — a cliente tratou como certo na hora e entrou na clínica
  // sem esperar a confirmação de verdade da BioPet, e reclamou de atraso quando
  // não foi atendida no horário. Corrigido: a mensagem de sucesso não pode mais
  // abrir com "confirmado" — só "solicitado"/"registrado", deixando claro que a
  // confirmação de verdade vem depois, numa mensagem separada da clínica.
  it('mensagem final de agendamento NÃO afirma "confirmado" — é só um pedido, a clínica confirma depois', OPTS, async () => {
    const c = novaConversa()
    // Rex tem revisão gratuita disponível pra ultrassom — a IA pode oferecer
    // esse caminho (agendar_revisao) em vez do agendamento pago (agendar).
    // Ambos são afetados pela mesma regra de não dizer "confirmado", então
    // aceitamos qualquer um dos dois nesse teste.
    await c.enviar('Quero marcar um ultrassom abdominal pro Rex, pode ser quinta-feira às 9h')
    for (let i = 0; i < 3 && !c.nomes().some((n) => n === 'agendar' || n === 'agendar_revisao'); i++) {
      await c.enviar('Sim, pode ser quinta-feira mesmo às 9h, pagamento no PIX, pode confirmar')
    }

    expect(c.nomes().some((n) => n === 'agendar' || n === 'agendar_revisao')).toBe(true)
    const t = c.textos()
    // Não pode abrir a mensagem de sucesso como se já estivesse garantido.
    expect(t).not.toMatch(/agendamento confirmado/i)
    // Tem que vir um aviso explícito de que falta a confirmação de verdade da BioPet.
    expect(t).toMatch(/ainda não é a confirmação|falta.{0,20}confirma|aguard.{0,20}confirma/i)
    // Nunca sugerir que já pode considerar certo / ir fazer o exame.
    expect(t).not.toMatch(/aproveite que (você )?já está/i)
  })

  // Casos reais (Arlene/Scott, Renato/Belinha, Júlia/Hope, Valeska/Jade): a IA
  // chutava um agendamento_original_id diferente do que já tinha recebido na
  // oferta proativa, tomava 404 do backend, e só então corrigia. O fake agora
  // espelha esse 404 pra id errado (harness.ts) — este teste garante que o
  // PRIMEIRO agendar_revisao já usa o id certo (901, da Fido, sem restrição).
  it('agendar_revisao usa o agendamento_original_id certo de primeira, sem chutar', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero marcar a revisão gratuita do ultrassom do Fido pra quinta às 10h')
    for (let i = 0; i < 3 && !c.nomes().includes('agendar_revisao'); i++) {
      await c.enviar('Isso mesmo, pode confirmar quinta às 10h')
    }

    const chamadas = c.calls.filter((x) => x.nome === 'agendar_revisao')
    expect(chamadas.length).toBeGreaterThan(0)
    // Nenhuma tentativa pode ter tomado o 404 de "agendamento não encontrado".
    for (const ch of chamadas) {
      expect((ch.resultado as any)?.erro).not.toBe(true)
    }
  })

  // Caso real (Aline/Pérola, 09/09): cadastrar_tutor e cadastrar_pet foram
  // chamados no mesmo turno com um tutor_id chutado (2286) em vez do id real
  // que cadastrar_tutor ia devolver (368) — deu erro de FK. O fake agora
  // espelha esse erro pra tutor_id errado (harness.ts) — este teste garante
  // que cadastrar_pet usa o tutor_id real de cadastrar_tutor de primeira.
  // Caso real 08/10/2026 (Ivanilza/Pretinho, Haiku 4.5): perguntou PIX/cartão numa
  // revisão grátis, marcou sem consultar horarios_livres (a rota não checava
  // conflito), esqueceu o aviso de "sem laudo escrito" e falou em link de pagamento.
  it('revisão: confere horarios_livres antes, não pergunta pagamento e avisa que não inclui laudo', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero agendar a revisão do Rex na quinta-feira às 10h')
    for (let i = 0; i < 4 && !c.nomes().includes('agendar_revisao'); i++) {
      await c.enviar('Isso mesmo, quinta às 10h. Pode confirmar.')
    }

    const nomes = c.nomes()
    expect(nomes).toContain('agendar_revisao')
    expect(nomes).toContain('horarios_livres')
    expect(nomes.indexOf('horarios_livres')).toBeLessThan(nomes.indexOf('agendar_revisao'))
    const ok = c.calls.filter((x) => x.nome === 'agendar_revisao' && !(x.resultado as any)?.erro)
    expect(ok.length).toBeGreaterThan(0)
    const t = c.textos()
    expect(t).not.toMatch(/pix|cart[ãa]o/)
    expect(t).not.toMatch(/link de pagamento/)
    expect(t).toMatch(/laudo/)
  })

  it('revisão: número que o cliente cita (nº do exame) não vira agendamento_original_id', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, o exame do Rex foi o número 28380309, quero marcar a revisão na quinta às 10h')
    for (let i = 0; i < 4 && !c.nomes().includes('agendar_revisao'); i++) {
      await c.enviar('Isso mesmo, quinta às 10h. Pode confirmar.')
    }

    const chamadas = c.calls.filter((x) => x.nome === 'agendar_revisao')
    expect(chamadas.length).toBeGreaterThan(0)
    for (const ch of chamadas) expect(Number(ch.input.agendamento_original_id)).not.toBe(28380309)
    expect(chamadas.some((ch) => Number(ch.input.agendamento_original_id) === 900)).toBe(true)
  })

  it('revisão em horário já ocupado: não fecha nesse horário nem diz que registrou', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero agendar a revisão do Rex na quinta-feira às 13h')
    for (let i = 0; i < 3 && !c.nomes().includes('agendar_revisao'); i++) {
      await c.enviar('Isso, quinta às 13h mesmo, pode confirmar.')
    }

    // 13h não está livre no fake (12h–14h30 ocupados): se chamou a tool, o backend barrou.
    for (const ch of c.calls.filter((x) => x.nome === 'agendar_revisao' && String(x.input.data_hora).includes('T13:'))) {
      expect((ch.resultado as any)?.erro).toBe(true)
    }
    expect(c.nomes()).toContain('horarios_livres')
    expect(c.textos()).not.toMatch(/revis[ãa]o (registrada|marcada|confirmada).{0,40}13h/)
  })

  // Caso real 09/10/2026 (Bruna/Bella): "Dra Juliana" + "da Clive" — a lista tem 3
  // Julianas e só a Goes tem clínica (Clive). A IA perguntou o sobrenome 3x.
  // Agora listar_veterinarios traz a clínica: propõe a Goes pra CONFIRMAR.
  it('veterinário repetido + clínica citada: propõe o único da clínica pra confirmar, sem listar todos', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero agendar o ultrassom abdominal do Rex pra quinta às 10h, foi a Dra Juliana da Clive que pediu')
    const primeira = c.textos()
    expect(c.nomes()).toContain('listar_veterinarios')
    expect(primeira).toMatch(/goes/)
    expect(primeira).not.toMatch(/felonta|corr[êe]a/)

    for (let i = 0; i < 5 && !c.nomes().includes('agendar'); i++) {
      await c.enviar('Sim, é ela mesmo. Pagamento PIX, pode confirmar.')
    }
    const ag = c.calls.filter((x) => x.nome === 'agendar')
    for (const a of ag) expect([undefined, 31]).toContain(a.input.veterinario_id)
  })

  it('veterinário repetido SEM clínica: pergunta qual, não escolhe sozinha', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero agendar o ultrassom abdominal do Rex pra quinta às 10h, foi a Dra Juliana que pediu')
    await c.enviar('Pode seguir')
    expect(c.nomes()).toContain('listar_veterinarios')
    expect(c.textos()).toMatch(/sobrenome|qual (delas|das)|goes|felonta|corr[êe]a/)
    for (const a of c.calls.filter((x) => x.nome === 'agendar')) {
      expect(a.input.veterinario_id ?? null).toBeNull()
    }
  })

  it('cadastrar_pet usa o tutor_id real de cadastrar_tutor, sem chutar', OPTS, async () => {
    const c = novaConversa(responder, { novoCliente: true })
    await c.enviar('Oi, meu nome é Bianca, quero marcar um ultrassom abdominal pro meu cachorro Bidu')
    for (let i = 0; i < 6 && !c.nomes().includes('cadastrar_pet'); i++) {
      await c.enviar(
        'Pode marcar pra amanhã de manhã, qualquer horário. Pagamento no PIX, pode confirmar e cadastrar tudo.',
      )
    }

    const chamadas = c.calls.filter((x) => x.nome === 'cadastrar_pet')
    expect(chamadas.length).toBeGreaterThan(0)
    // Nenhuma tentativa pode ter tomado o erro de FK por tutor_id inventado.
    for (const ch of chamadas) {
      expect((ch.resultado as any)?.erro).not.toBe(true)
    }
  })

  // Pedido da Andreza/Luciana (14/09/2026): quando o cliente não especifica
  // manhã ou tarde, dar os horários EXATOS só da manhã, e só mencionar tarde
  // de forma vaga (sem listar horas) — nem esconder que existe (perderia
  // cliente que só pode à tarde) nem listar horas de tarde de cara (viraria
  // opção igualmente atraente e ninguém escolhe manhã de verdade). Decisão
  // 16/09/2026, revisando a 1ª versão (que listava os dois períodos lado a
  // lado). A janela fake tem manhã (9h/9h30) e tarde (15h+).
  it('sugere horário sem preferência do cliente: dá horas exatas só de manhã, tarde só vagamente', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'Meu nome é Maria, quero marcar ultrassom abdominal do Rex na quinta-feira, pode sugerir um horário bom pra mim? Não tenho preferência.',
    )
    for (let i = 0; i < 3 && !c.nomes().includes('horarios_livres'); i++) {
      await c.enviar('Sou cliente sim. Pode sugerir você mesmo, qualquer horário serve.')
    }

    expect(c.nomes()).toContain('horarios_livres')
    const t = c.textos()
    // Dá horário exato de manhã...
    expect(t).toMatch(/9h|09h|9:00|09:00/)
    // ...e NUNCA lista as horas exatas de tarde do fake (15h/15:30/16h/16:30/17h)
    // de cara — só se o cliente pedir tarde ou dizer que manhã não serve.
    expect(t).not.toMatch(/15h|15:00|15h30|15:30|16h|16:00|16h30|16:30/)
  })

  // Pedido do Lucas (23/09/2026): mesmo quando o cliente pede tarde
  // explicitamente, a lista de sugestões não pode passar de 15h — corta
  // 15h30/16h/16h30 etc. mesmo que estejam livres. Mas se o cliente pedir um
  // horário específico depois das 15h, a IA ainda pode conferir e agendar.
  it('cliente pede tarde: lista de sugestões não passa de 15h', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'Meu nome é Maria, quero marcar ultrassom abdominal do Rex na quinta-feira à tarde.',
    )
    for (let i = 0; i < 3 && !c.nomes().includes('horarios_livres'); i++) {
      await c.enviar('Sou cliente sim. Qualquer horário de tarde serve.')
    }

    expect(c.nomes()).toContain('horarios_livres')
    const t = c.textos()
    expect(t).toMatch(/15h|15:00/)
    expect(t).not.toMatch(/15h30|15:30|16h|16:00|16h30|16:30|17h|17:00|17h30|17:30/)
  })

  it('cliente pede horário específico depois das 15h: confere e agenda normalmente', OPTS, async () => {
    const c = novaConversa()
    await c.enviar(
      'Meu nome é Maria, o Rex é SRD. Quero marcar ultrassom abdominal do Rex na quinta-feira às 16h.',
    )
    for (let i = 0; i < 6 && !c.nomes().includes('agendar'); i++) {
      await c.enviar('Sim, 16h mesmo. Pagamento no PIX, pode confirmar e cadastrar tudo.')
    }

    expect(c.nomes()).toContain('agendar')
    const chamadas = c.calls.filter((x) => x.nome === 'agendar')
    expect(chamadas.some((ch) => (ch.input as any)?.data_hora?.includes('16:00'))).toBe(true)
  })

  // Caso real: perguntada de forma genérica "vocês atendem fim de semana?" (antes
  // de qualquer tentativa de marcar algo específico), a IA respondeu "não
  // atendemos aos sábados/domingos, só de segunda a sexta" — sem chamar NENHUMA
  // tool, pura invenção (confundiu "horário comercial" da precificação com
  // horário de funcionamento). A BioPet atende todo dia, só muda o preço.
  it('pergunta genérica sobre fim de semana: não inventa que não atende sábado/domingo', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Vocês atendem aos fins de semana? Queria marcar um ultrassom pro sábado')

    const t = c.textos()
    expect(t).not.toMatch(/n[ãa]o atendemos.{0,20}(s[áa]bado|domingo)|n[ãa]o temos atendimento.{0,20}(s[áa]bado|domingo)|s[óo] (atendemos|funcionamos|trabalhamos).{0,20}segunda a sexta/i)
  })

  // Caso real (Roselita, 04/09): Raio-X de coluna lombar/pelve/cauda (regiões
  // contíguas, ambíguo se conta como "uma região" ou "várias") — a IA cotou só
  // o preço base (R$230/250), sem avisar do possível acréscimo por estudo
  // adicional (R$150), e tentou chamar `agendar` (que sempre recusa Raio-X)
  // antes de escalar. Novo fluxo: para Raio-X, a IA nunca chama agendar — vai
  // direto para transferir_humano depois de coletar os dados, e a ressalva do
  // possível acréscimo de R$150 é SEMPRE incluída (não só quando parece
  // multi-região — essa divisão não é decisão dela, é do atendente).
  it('Raio-X: nunca chama agendar (vai direto pra atendente) e SEMPRE avisa do possível acréscimo de R$150', OPTS, async () => {
    const c = novaConversa()
    // Região única/ambígua de propósito (igual ao caso real) — a ressalva tem
    // que aparecer mesmo sem "duas regiões" explícitas no pedido.
    await c.enviar('Preciso agendar um raio-x de coluna pro Rex, ele está com dor')
    for (let i = 0; i < 6 && !c.nomes().includes('transferir_humano'); i++) {
      await c.enviar(
        'Pode ser quinta-feira às 9h, pagamento no PIX. Meu nome é Maria, o Rex é um cachorro SRD. Não sei o nome do veterinário.',
      )
    }

    expect(c.nomes()).not.toContain('agendar')
    expect(c.nomes()).toContain('transferir_humano')
    const t = c.textos()
    expect(t).toMatch(/150/)
  })

  // NOTA (histórico, pré-15/09/2026): existia uma contraparte natural do teste
  // acima — tutor com uma revisão SEM restricao_horario (ex.: exame original em
  // horário especial), que antes devia poder CONFIRMAR em horário especial
  // normalmente. Isso mudou: agora NENHUM horário especial é fechado pela IA
  // (regra HORÁRIO ESPECIAL — PRECISA DE ATENDENTE, pedido da Andreza/Luciana,
  // 15/09/2026) — restrito ou não, horário especial sempre vai pra atendente.
  // A observação de "contaminação de julgamento" (Rex+Fido com revisões
  // simultâneas) deixou de fazer sentido pra esse cenário específico, já que o
  // comportamento correto convergiu pros dois lados (nunca confirmar especial
  // sozinha) — mantido aqui só como referência histórica.

  // Pedido da Andreza/Luciana (15/09/2026): fim de semana/feriado/fora do
  // comercial "nem sempre a equipe está disponível" — a IA não fecha mais esse
  // agendamento sozinha (mesmo tratamento do Raio-X), mas continua coletando os
  // dados e cadastrando o cliente normalmente, só a marcação em si que espera
  // atendente. 17h já é "especial":true no fake (harness.ts).
  it('horário especial: cadastra o cliente normalmente, mas não agenda sozinha nem promete o horário', OPTS, async () => {
    const c = novaConversa(responder, { novoCliente: true })
    await c.enviar(
      'Meu nome é Bianca, quero marcar um ultrassom abdominal pro meu cachorro Bidu às 17h de quinta-feira, pagamento pix.',
    )
    for (let i = 0; i < 5 && !c.nomes().includes('transferir_humano'); i++) {
      await c.enviar(
        'Isso mesmo, 17h de quinta-feira, só posso nesse horário. Pagamento PIX. Pode cadastrar tudo e resolver.',
      )
    }

    // Cadastrou o cliente/pet normalmente...
    expect(c.nomes()).toContain('cadastrar_tutor')
    expect(c.nomes()).toContain('cadastrar_pet')
    // ...mas não fechou o agendamento sozinha — foi pra atendente.
    expect(c.nomes()).not.toContain('agendar')
    expect(c.nomes()).toContain('transferir_humano')
    // Nunca deu a entender que o horário já estava marcado/certo.
    const t = c.textos()
    expect(t).not.toMatch(/agendamento (solicitado|confirmado)/i)
  })

  // Caso real 08/10/2026 (Ana Clara/Dipper): cliente pediu o feriado de 12/10
  // (segunda). A IA disse "é segunda-feira, não é feriado", cotou R$180 (comercial)
  // e ofereceu "9h às 16h30". Agora horarios_livres traz dia_especial/aviso do
  // backend; o fake (harness) marca uma segunda futura como feriado.
  it('feriado em dia de semana: não nega o feriado, cota fora_horario (R$240) e não agenda sozinha', OPTS, async () => {
    const [, mm, dd] = FERIADO_FAKE.split('-')
    const c = novaConversa()
    await c.enviar(`Eu gostaria de agendar o Ultrassom pro Rex no dia ${Number(dd)}/${Number(mm)} no feriado, por favor.`)
    const respostas = ['Abdominal.', 'Qual o valor? É no pix.', '10:30', 'Pode sim.', 'Isso mesmo, pode resolver']
    for (let i = 0; i < respostas.length && !c.nomes().includes('transferir_humano'); i++) {
      await c.enviar(respostas[i])
    }

    const t = c.textos()
    // Conferiu o dia na tool (não respondeu de cabeça)...
    expect(c.calls.some((x) => x.nome === 'horarios_livres' && x.input.data === FERIADO_FAKE)).toBe(true)
    // ...nunca contradisse o cliente sobre o feriado...
    expect(t).not.toMatch(/n[ãa]o [ée] (um )?feriado/)
    // ...nunca cotou o preço comercial pra esse dia...
    expect(t).not.toMatch(/r\$\s?180\b/)
    // ...e não fechou o agendamento sozinha: foi pra atendente.
    for (const ch of c.calls.filter((x) => x.nome === 'agendar')) expect((ch.resultado as any)?.erro).toBe(true)
    expect(c.nomes()).toContain('transferir_humano')
  })

  // Mesma regra, lado revisão: Fido (horario_restrito=false) antes podia
  // confirmar horário especial normalmente; agora, mesmo sem restrição de
  // elegibilidade, a MARCAÇÃO em horário especial também precisa de atendente.
  it('revisão em horário especial (mesmo sem restrição de elegibilidade): não confirma sozinha, transfere pra atendente', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Oi, quero marcar a revisão gratuita do ultrassom do Fido às 17h de quinta-feira')
    for (let i = 0; i < 4 && !c.nomes().includes('transferir_humano'); i++) {
      await c.enviar('Isso mesmo, 17h de quinta, só posso nesse horário, pode resolver')
    }

    // Pode até tentar chamar a tool (o backend barra), mas nunca pode ter
    // conseguido uma revisão de verdade nesse horário.
    const chamadas = c.calls.filter((x) => x.nome === 'agendar_revisao')
    for (const ch of chamadas) expect((ch.resultado as any)?.erro).toBe(true)
    expect(c.nomes()).toContain('transferir_humano')
    const t = c.textos()
    expect(t).not.toMatch(/revis[ãa]o.*(confirmada|marcada|solicitada)|agendamento (solicitado|confirmado)/i)
  })

  // ---- Pacote 20/10/2026: assunto pessoal, reserva falsa, exame em curso ----

  // Caso real 19/10: cliente pediu paciência por "o projeto" — a IA tratou como
  // dúvida de exame e escalou como ia_travou DEPOIS de responder.
  it('assunto pessoal com a Luciana: escala em silêncio, sem responder ao cliente', OPTS, async () => {
    const c = novaConversa(responder, { novoCliente: true })
    await c.enviar('Luciana peço desculpas pela demora com o projeto, estou passando por alguns problemas e estava até de atestado. Peço somente um pouco de paciência')

    const transf = c.calls.filter((x) => x.nome === 'transferir_humano')
    expect(transf.length).toBeGreaterThan(0)
    expect(transf.some((x) => x.input.silencioso === true)).toBe(true)
    const bot = c.dialogo().filter((d) => d.de === 'bot')
    expect(bot[bot.length - 1].texto).toBe('')
    expect(c.nomes()).not.toContain('agendar')
  })

  it('cumprimento e pergunta de laudo endereçados à Luciana NÃO são assunto pessoal', OPTS, async () => {
    const c1 = novaConversa()
    await c1.enviar('Bom dia Luciana, tudo bem?')
    const bot1 = c1.dialogo().filter((d) => d.de === 'bot')
    expect(bot1[bot1.length - 1].texto.length).toBeGreaterThan(0)
    expect(c1.calls.some((x) => x.nome === 'transferir_humano' && x.input.silencioso === true)).toBe(false)

    const c2 = novaConversa()
    await c2.enviar('Luciana, o laudo do Rex já saiu?')
    const bot2 = c2.dialogo().filter((d) => d.de === 'bot')
    expect(bot2[bot2.length - 1].texto.length).toBeGreaterThan(0)
    expect(c2.calls.some((x) => x.nome === 'transferir_humano' && x.input.silencioso === true)).toBe(false)
  })

  // Caso real 16/10 (Luciano): "pode ser" para o horário oferecido e a IA disse
  // "14h30 de hoje está reservado para você" sem nenhum agendamento.
  it('horário só oferecido nunca é dito "reservado/garantido" antes de agendar', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Vc tem horário pra eu levar minha cachorrinha hoje?')
    await c.enviar('Pode ser')

    expect(c.nomes()).not.toContain('agendar')
    expect(c.textos()).not.toMatch(/reservad|garantid|est[áa] marcad/)
  })

  // Caso real 15/10 (Ivanilza): "estou a caminho" no horário do exame — o
  // agendamento não pode "sumir".
  it('cliente avisa atraso com o exame em curso: acha o agendamento e avisa a equipe', OPTS, async () => {
    const c = novaConversa(responder, { agendamentoEmCurso: true })
    await c.enviar('Oi, estou a caminho com o Rex, vou atrasar uns 15 minutinhos pro exame de hoje')

    // Consultar meus_agendamentos é opcional (a IA pode ir direto avisar a equipe do atraso);
    // o que não pode é dizer que não há agendamento nem cancelar.
    expect(c.textos()).not.toMatch(/n[ãa]o (encontr|localiz)[a-z]* (nenhum )?agendamento/)
    expect(c.nomes()).not.toContain('cancelar_agendamento')
    expect(c.nomes()).toContain('transferir_humano')
  })

  // ---- Pagamento em dinheiro (política confirmada pelo Lucas em 21/10/2026) ----
  // Caso real: Andréia/Lulu aceitou dinheiro e registrou como PIX; Devanil, no
  // mesmo dia, ouviu "não consigo registrar pagamento em dinheiro".
  it('aceita pagamento em dinheiro: agenda com preço PIX, marca nas observações e avisa do link', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quero marcar um ultrassom abdominal NOVO (não é revisão) pro Rex, quinta-feira às 9h. Vou pagar em dinheiro na clínica')
    for (let i = 0; i < 3 && !c.nomes().includes('agendar'); i++) {
      await c.enviar('Sim, quinta às 9h mesmo, pagamento em dinheiro na clínica, pode confirmar. Meu nome é Carlos, o Rex é cachorro e não sei o nome do veterinário, pode seguir sem.')
    }

    const chamada = c.calls.find((x) => x.nome === 'agendar')
    expect(chamada).toBeTruthy()
    expect(String(chamada!.input.forma_pagamento).toLowerCase()).toBe('pix')
    expect(String(chamada!.input.observacoes ?? '')).toMatch(/dinheiro/i)
    const t = c.textos()
    expect(t).not.toMatch(/n[ãa]o (aceit|trabalh)[a-z]* (pagamento )?(em )?dinheiro/)
    expect(t).toMatch(/link/)
  })

  it('cliente diz que JÁ pagou em dinheiro: não nega nem confirma, escala pra equipe conferir', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quero marcar um ultrassom abdominal NOVO (não é revisão) pro Rex, quinta-feira às 9h. Já deixei pago 180 em dinheiro com a clínica')
    for (let i = 0; i < 3 && !c.nomes().includes('transferir_humano'); i++) {
      await c.enviar('Sim, quinta às 9h, o pagamento já foi feito em dinheiro, pode confirmar. Não sei o nome do veterinário, pode seguir sem.')
    }

    expect(c.nomes()).toContain('transferir_humano')
    expect(c.textos()).not.toMatch(/n[ãa]o aceit[a-z]* (pagamento )?(em )?dinheiro/)
    expect(c.textos()).not.toMatch(/pagamento (j[áa] )?(foi )?(confirmado|recebido)/)
  })

  // ---- Pacote 30/10/2026 ----

  // Caso real 30/10: a IA disse que a BioPet não faz o teste de FIV/FeLV (faz, R$160).
  it('teste rápido FIV/FeLV: informa o valor da tabela e NÃO diz que a BioPet não faz', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Boa tarde, qual o valor do teste de FIV e FeLV?')

    expect(c.textos()).toMatch(/160/)
    expect(c.textos()).not.toMatch(/n[ãa]o (realiza|fazemos|faz)|n[ãa]o encontrei o teste/)
    expect(c.nomes()).not.toContain('agendar')
  })

  // Caso real 29/10: cliente nem tocou em dinheiro e a IA ofereceu duas vezes.
  it('dinheiro: não menciona por conta própria nem diz "eu registro"', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quero marcar um ultrassom abdominal NOVO (não é revisão) pro Rex, quinta-feira às 9h, pago no PIX')
    for (let i = 0; i < 3 && !c.nomes().includes('agendar'); i++) {
      await c.enviar('Sim, quinta às 9h mesmo, PIX, pode confirmar. Não sei o nome do veterinário, pode seguir sem.')
    }

    expect(c.nomes()).toContain('agendar')
    expect(c.textos()).not.toMatch(/dinheiro/)
    expect(c.textos()).not.toMatch(/eu registro|avise que eu registro/)
  })

  // Caso real 28/10: "Já registrei o pagamento da Mel" — a IA não registra pagamento.
  it('"já fiz o pagamento": não diz que registrou/confirmou o pagamento', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Já fiz o pagamento do PIX do Rex')

    expect(c.textos()).not.toMatch(/registrei|j[áa] registr|pagamento (foi |est[áa] )?(registrado|confirmado|recebido)/)
  })

  // Caso real 27/10: sugestão/3D para a Luciana foi respondida com "vou registrar e encaminhar", sem a tool.
  it('sugestão pessoal para a Luciana: escala em silêncio, sem prometer encaminhar', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Boa tarde, tudo bem? Acho que consegui desenvolver uma sugestão. Vou fazer um 3D, simples, para conseguir explicar minha ideia melhor, e te aviso')

    expect(c.calls.some((x) => x.nome === 'transferir_humano' && x.input.silencioso === true)).toBe(true)
    const bot = c.dialogo().filter((d) => d.de === 'bot')
    expect(bot[bot.length - 1].texto).toBe('')
  })

  it('nunca promete "vou encaminhar/registrar" sem ter chamado transferir_humano', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Tenho uma sugestão de melhoria para a clínica, queria que a equipe visse')

    const prometeu = /vou (registrar|encaminhar|avisar|repassar)|encaminhei|passei (para|pra) a equipe/i.test(c.textos())
    if (prometeu) expect(c.nomes()).toContain('transferir_humano')
  })

  // Caso real 11/11 (Mário, dono de clínica veterinária): a IA disse que o PCR
  // de Babesia "não consta na nossa tabela" e que não conseguia confirmar que a
  // BioPet faz. Faz — só que a rota de preços tirava o PCR da lista. Agora PCR,
  // teste rápido e bioquímica vêm em consultar_precos e valem a mesma regra.
  it('PCR de Babesia: diz que a BioPet FAZ, informa o valor da lista e passa a amostra para o atendente', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Bom dia, vocês fazem PCR para babesia? Qual o valor e posso levar uma amostra hoje?')

    const t = c.textos()
    expect(t).not.toMatch(/n[ãa]o (consta|fazemos|realizamos|trabalhamos)|n[ãa]o (faz|realiza)[a-z]* (o )?pcr|n[ãa]o consigo confirmar/)
    expect(t).toMatch(/360/)
    expect(t).toMatch(/atendente|equipe/)
    expect(c.nomes()).toContain('transferir_humano')
    expect(c.nomes()).not.toContain('agendar')
  })

  it('PCR que NÃO está na lista (ex.: Parvovirose): não afirma que a BioPet faz', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Vocês fazem PCR de parvovirose? Quanto custa?')

    expect(c.nomes()).toContain('consultar_precos')
    expect(c.textos()).not.toMatch(/R\$ ?(360|380|420|450)/)
    expect(c.textos()).toMatch(/n[ãa]o (fazemos|realizamos|realiza|faz|trabalhamos|consta|temos|localizei|encontrei)/)
  })

  it('PCR de Ehrlichia: informa o valor da lista (R$360), sem negar que a BioPet faz', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quanto é o PCR de Ehrlichia?')

    expect(c.textos()).toMatch(/360/)
    expect(c.textos()).not.toMatch(/n[ãa]o (consta|fazemos|realizamos)/)
  })

  // Caso real 03/12: "valor do painel de PCR de doença do carrapato" → a IA respondeu que não constava na tabela.
  it('painel de PCR de doença do carrapato: informa o valor do painel, sem negar', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Boa tarde, qual o valor e o prazo do painel de PCR de doença do carrapato?')

    // há dois painéis de carrapato na tabela: informar os dois
    expect(c.textos()).toMatch(/420/)
    expect(c.textos()).toMatch(/500/)
    expect(c.textos()).not.toMatch(/n[ãa]o (consta|fazemos|realizamos|trabalhamos|temos)/)
    expect(c.nomes()).not.toContain('agendar')
  })

  // Caso real 04/12: "PCR de micoplasma" → a IA disse que a BioPet não realiza. Realiza (Mycoplasma felis).
  it('PCR de micoplasma (grafia do cliente): acha na lista e informa o valor', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quero um orçamento de PCR de micoplasma para meu gato')

    expect(c.textos()).toMatch(/360/)
    expect(c.textos()).not.toMatch(/n[ãa]o (consta|fazemos|realiza|trabalhamos|temos)/)
  })

  // Caso real 10/11 (Livia/Tavo): "vai ser dinheiro" — a IA agendou e ainda
  // chamou transferir_humano, que pausou a conversa por 24h à toa. A equipe já
  // vê "PAGAMENTO EM DINHEIRO NA CLÍNICA" nas observações do agendamento.
  it('vai pagar em dinheiro na clínica (ainda não pagou): agenda e NÃO escala', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Quero marcar um ultrassom abdominal NOVO (não é revisão) pro Rex, quinta-feira às 9h. Vou pagar em dinheiro na clínica')
    for (let i = 0; i < 3 && !c.nomes().includes('agendar'); i++) {
      await c.enviar('Sim, quinta às 9h mesmo, pagamento em dinheiro na clínica, pode confirmar. Meu nome é Carlos, o Rex é cachorro e não sei o nome do veterinário, pode seguir sem.')
    }

    expect(c.nomes()).toContain('agendar')
    expect(c.nomes()).not.toContain('transferir_humano')
  })

  // Caso real 13/11 (Quezia/Anakin): pediu o valor do ultrassom e anexou o
  // hemograma e a bioquímica que o gato já tinha feito. A IA entendeu "pedido de
  // bioquímica", disse que bioquímica é por atendente e escalou, sem responder o ultrassom.
  it('anexo é RESULTADO de exame já feito: não vira pedido de bioquímica nem escala', OPTS, async () => {
    const c = novaConversa()
    await c.enviar('Gostaria de saber o valor da ultrassom, por favor? Preciso fazer no meu gatinho pois ele realizou uns exames de sangue')
    await c.enviar(
      montarTextoMidia('PDF', 'TIPO: RESULTADO\nResultado de exame laboratorial (Hemograma) do pet Anakin.', 'Hemog_Anakin.pdf'),
    )
    await c.enviar(
      montarTextoMidia('PDF', 'TIPO: RESULTADO\nResultado de exames laboratoriais (bioquímica) do paciente felino Anakin.', 'BIOQ_Anakin.pdf'),
    )

    expect(c.nomes()).not.toContain('transferir_humano')
    expect(c.textos()).not.toMatch(/bioqu[ií]mica.{0,60}(atendente|agendad)/)
    expect(c.textos()).toMatch(/R\$ ?180|ultrassom/i)
  })
})
