# Regras de negócio — BioPet Vet

Levantamento feito em 20/10/2026 a partir do código (rotas em `src/app/api`, regras em `src/lib`, migrations em `supabase/`).
Cada regra tem um número para facilitar a validação ("3.4 está errada", "7.2 ok").

Legenda da coluna **Teste**:
- ✅ já tinha teste automatizado
- 🆕 teste criado neste levantamento
- ⬜ sem teste (depende de banco/integração ou ainda não coberto)

No fim de cada etapa há **⚠️ Pontos para validar**: lugares onde o código faz algo que parece contradizer outra regra ou o que está registrado como decisão. Não mudei nada nesses pontos; preciso que você diga qual comportamento é o certo.

---

## Etapa 1 — Acesso e perfis

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 1.1 | Existem 4 portas de entrada: **usuário do sistema** (admin ou user), **clínica parceira**, **veterinário** e o **agente de IA** (chave `AGENT_API_KEY`). | `system-auth`, `clinica-auth`, `vet-auth`, `agent-auth` | ✅ |
| 1.2 | O perfil (admin/user) é lido do **banco** a cada requisição, não do cookie. Usuário desativado perde o acesso na hora. | `system-auth.ts` | ✅ |
| 1.3 | Só **admin**: confirmar/recusar agendamento, marcar falta, confirmar pagamento manual, editar agendamento, emitir recibo financeiro, estatísticas globais de pagamento, atualizar faixas etárias de referência, registrar repasse e comissão de clínica, pagamentos de comissão, extrações, configurar exames permitidos da clínica, dispensar/vincular laudo, registrar óbito do pet (ou o agente). | rotas `admin/*`, `pagamentos/stats`, `agendamentos/[id]/recibo`, `bioquimica/faixas-etarias` | ✅ |
| 1.4 | Usuário comum (não admin) só vê e envia por WhatsApp **os próprios laudos**, só consulta agendamentos próprios ou dos exames liberados em `permissoes.laudos_exames`, e só vê **as próprias revisões**. | `laudos/route.ts`, `laudos/[id]/whatsapp`, `agendamentos/[id]`, `revisoes/route.ts` | 🆕 |
| 1.5 | Clínica só vê e cria agendamentos **dela**, só dos **exames liberados** (`clinica_exames_permitidos`), só com **veterinários vinculados a ela** e sem desconto. | `clinica/agendamentos` | 🆕 |
| 1.6 | O catálogo de testes rápidos/bioquímica mostra a **comissão** só para admin; a clínica vê o **repasse** (preço PIX − comissão); o público não vê nenhum dos dois. | `comissoes/testes-rapidos` | ⬜ |
| 1.7 | A chave antiga do agente (`biopet_agent_2026`) é recusada pelo código. | `agent-auth.ts` | ✅ |
| 1.8 | A revisão de laudo por IA usa apenas o endpoint oficial da Anthropic (rejeitando `endpoint` customizado do cliente para impedir SSRF/vazamento da chave global), e a listagem `/api/admin/ai-models` é exclusiva de **admin**. | `admin/ai-review`, `admin/ai-models` | 🆕 |
| 1.9 | Ao concluir o primeiro acesso de veterinário ou clínica parceira, `token_convite` é limpo (`null`) para impedir reutilização do link; resetar senha de veterinário invalida o cache de sessão na hora. | `vet/cadastro`, `clinica/cadastro`, `veterinarios/[id]/resetar-senha` | 🆕 |

## Etapa 2 — Tutor, pet e telefone

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 2.1 | O tutor é identificado **pelo telefone**. Telefone é normalizado: com `+` mantém o DDI; já começando com 55 mantém; até 11 dígitos ganha 55; mais de 11 dígitos é internacional e não ganha 55. | `telefone.ts` | ✅ |
| 2.2 | Ao agendar, se o telefone já existe usa o tutor; senão cria. Nome e CPF só são preenchidos se estavam vazios (nunca sobrescreve). | `upsertTutor` | ⬜ |
| 2.3 | Cliente que manda de outro número vira "cliente novo" para a IA — limitação aceita. | memória | — |
| 2.4 | Espécie em texto livre é normalizada (gato/felino → Felina, cão/cachorro → Canina…); se não reconhecer, mantém o texto. | `especies.ts` | ✅ |
| 2.5 | Faixa etária por espécie (configurável): idade < `filhote_ate_meses` → filhote; < `adulto_ate_meses` → adulto; senão idoso. Sem configuração ou idade ilegível → "todos". | `faixas-etarias.ts` | 🆕 |
| 2.6 | Óbito do pet exige `falecido=true` e data; registrado por admin ou pelo agente. | `pets/[id]/falecimento` | ⬜ |
| 2.7 | Em produção, agendamentos/laudos/tutores/pets **não podem ser apagados** (trigger); só com `SET LOCAL app.allow_delete`. Em dev é livre. | migrations | ⬜ |

**⚠️ Pontos para validar**
- **2.A** O admin reaproveita um pet com o mesmo nome do tutor; a **clínica sempre cria um pet novo** quando não manda `pet_id`. Pode gerar pets duplicados. É intencional?

## Etapa 3 — Horário comercial, horário especial e feriados

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 3.1 | Horário comercial padrão **08:00–17:00**, configurável em `system_config`. | `calcularEspecial` | ⬜ |
| 3.2 | É **horário especial** quando: é feriado; ou sábado/domingo; ou começa antes do início; ou **termina** depois do fim (conta a duração total dos exames). | `isHorarioEspecial` | 🆕 |
| 3.3 | Encaixe sem hora definida: só conta o dia (feriado/fim de semana). | `calcularEspecial` | 🆕 |
| 3.4 | Feriados gerados automaticamente para Volta Redonda: nacionais fixos, São Jorge (RJ), Santo Antônio (13/06), aniversário da cidade (17/07), Carnaval (2ª e 3ª), Sexta-feira Santa e Corpus Christi (pela Páscoa). | `gerarFeriadosPorAno` | 🆕 |
| 3.5 | Feriado em dia de semana = **dia inteiro especial**; o backend avisa a IA explicitamente. | `infoDiaEspecial` | ✅ |
| 3.6 | Prazos em "horas úteis" (ex.: laudo em 48h úteis) **pausam** em fim de semana e feriado; dia útil conta 24h corridas. | `horasUteisDesde` | 🆕 |
| 3.7 | Clínica prefere que a IA diga "indisponível" no horário especial e empurre pro comercial, em vez de oferecer escalar. | memória | — |

## Etapa 4 — Preço

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 4.1 | **O backend recalcula todo preço** a partir de `comissoes_exame`; valor e flag de horário especial enviados pelo cliente são ignorados. | `precificarExames` | 🆕 |
| 4.2 | Exame que não varia por horário: preço comercial (PIX ou cartão). Cartão sem preço cai para o PIX. | `precoExame` | 🆕 |
| 4.3 | Exame que varia por horário, em horário especial: preço especial; sem preço especial cai para o comercial. | `precoExame` | 🆕 |
| 4.4 | Bioquímica, Teste Rápido e PCR = soma dos itens escolhidos lidos do catálogo no banco (`preco_pix`/`preco_cartao` de `bioquimica_exames`, `testes_rapidos` e `exames_pcr`; o que vier do cliente é ignorado e ao menos 1 item é obrigatório, exceto em gratuito pelo admin). | `precoBioquimica`, `resolverComissoes` | 🆕 |
| 4.5 | Pagamento pela **clínica** é sempre preço **PIX**, sem desconto, e a BioPet recebe **preço − comissão da clínica** nos itens de bioquímica/teste rápido. | `formaEfetiva`, `precificarExames` | 🆕 |
| 4.6 | Preço e comissão de cada item de bioquímica/teste rápido/PCR vêm exclusivamente do catálogo no banco; IDs inexistentes são recusados na criação (pela clínica, inativos também). Gratuito grava o preço do catálogo com comissão 0. | `resolverComissoes` | 🆕 |
| 4.7 | **Desconto só admin** (clínica e usuário comum recebem 403; desconto negativo dá 400), limitado entre 0 e o valor do exame. Total nunca fica negativo. | `admin/agendar`, `clinica/agendamentos`, `descontoEfetivo` | 🆕 |
| 4.8 | **Gratuidade só admin**: valor 0 sem consultar a tabela. Validado no backend: usuário comum e clínica recebem 403; o agente vai para atendente. A revisão sem custo continua saindo gratuita pela `revisao_config`. | `gratuidade.ts` | 🆕 |
| 4.9 | `agendamentos.valor` é sempre a soma dos `agendamento_exames.valor`; gratuito = 0; zero é gravado como `null`. | `recalcularTotal` | 🆕 |
| 4.10 | Tipo de exame sem cadastro de preço usa o valor enviado (defensivo). | `precificarExames` | 🆕 |
| 4.11 | Na **edição** pela equipe (e no remarcar da IA), mudar exames, data, forma ou responsável recalcula todos os exames pela tabela, inclusive os PCRs gravados (antes o PCR era recalculado a R$ 0); só o desconto da tela vale. Revisão e agendamento antigo sem linhas de exame ficam como estão. | `reprecificarAgendamento` | 🆕 |
| 4.12 | A **duração** dos exames agendados pela equipe, clínica ou IA vem sempre de `comissoes_exame` (padrão 30 min), ignorando o valor enviado pelo cliente. | `resolverDuracoesExames`, `agente/agendar` | 🆕 |

**Resolvidos em 20/10/2026:** 4.A (gratuito bloqueado no backend → 4.8), 4.B (edição recalcula pela tabela → 4.11), 4.C (duração da IA ignorada → 4.12).

## Etapa 5 — Agendamento: criação e ciclo de vida

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 5.1 | Status possíveis: `pendente`, `agendado`, `em atendimento`, `concluído`, `cancelado`, `faltou`. | `agendamentos/[id]` | ⬜ |
| 5.2 | Criado pela **equipe** → já nasce `agendado` (origem `manual`). Criado pela **clínica** → `pendente` (origem `clinica`) e avisa os admins. Criado pela **IA** → origem `agente`. | rotas de criação | ⬜ |
| 5.3 | Não pode haver dois agendamentos sobrepostos no mesmo horário (`cancelado` e `faltou` não bloqueiam o horário). Se a consulta de conflito falhar, **dá erro** em vez de deixar passar. | `verificarConflito` | 🆕 |
| 5.4 | **Encaixe** é só o dia, sem horário fixo: o backend grava sempre `T00:00:00` da data (ignora a hora enviada), não verifica conflito e não cobra horário especial. Na agenda da equipe, encaixes existentes não bloqueiam horários. Só o admin cria encaixe (clínica e IA gravam `encaixe: false`). | `admin/agendar`, `agendamento-helpers.ts` (`dataHoraDoEncaixe`) | 🆕 |
| 5.5 | Só agendamento **pendente** pode ser confirmado ou recusado. Recusar = cancelar com motivo e avisar clínica e tutor. | `confirmar`, `recusar` | ⬜ |
| 5.6 | Sedação e internação são cobradas pela clínica e não entram no valor; a mensagem ao tutor avisa. | `admin/agendar`, `confirmar` | ⬜ |
| 5.7 | Somente mudança **real** de data/hora na edição pela equipe avisa o tutor no WhatsApp (`"Seu agendamento foi remarcado!"`), a não ser que salve "em silêncio". | `agendamentos/[id]` PATCH | 🆕 |
| 5.8 | Agendamento vira **concluído** quando o número de laudos alcança o número de exames dele. | `laudos/*` | ⬜ |
| 5.9 | Teste rápido feito pela própria clínica com o tutor pagando a BioPet → a comissão do teste fica para essa clínica automaticamente. | `clinica/agendamentos` | ⬜ |

**Decidido:** 5.A — a clínica contar encaixe como conflito não é intencional, mas não atrapalha: encaixe fica gravado à meia-noite e a clínica não marca nesse horário. Fica como está.

## Etapa 6 — Pagamento

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 6.1 | Quem paga: **tutor** ou **clínica**. Como: PIX ou cartão. Entrega: **link** ou **presencial**. | vários | ⬜ |
| 6.2 | Status inicial do pagamento: gratuito → `pago`; clínica paga ou presencial → `a_receber`; link → `pendente` (PIX vira `a_receber` quando o link é gerado). | `admin/agendar`, `confirmar` | ⬜ |
| 6.3 | Que link o agendamento deve ter: clínica, gratuito ou presencial → nenhum; cartão → link do Mercado Pago; PIX → link da página PIX própria. | `reconciliarLinkPagamento` | 🆕 |
| 6.4 | Ao editar: se **já pago**, não mexe no link; cartão com valor novo → expira o link antigo e gera outro; cartão mesmo valor → mantém; virou PIX → expira o do MP e cria o PIX; virou presencial/gratuito/clínica → expira e limpa. Falha no MP não derruba a edição. | `reconciliarLinkPagamento` | 🆕 |
| 6.5 | Link PIX já pago abre por **7 dias após o exame**; em aberto continua válido. | `pixLinkExpirado` | ✅ |
| 6.6 | Página PIX: só para forma PIX + entrega link; precisa de CPF de 11 dígitos (o do cadastro ou digitado); QR expira na data do exame (ou 24h se já passou). | `pagamentos/criar-pix` | ⬜ |
| 6.7 | Webhook do Mercado Pago: assinatura HMAC obrigatória; idempotente pelo id do pagamento; marca `pago` + entrega `link`; valor menor que o esperado **só alerta** (não bloqueia). | `pagamentos/webhook` | ⬜ |
| 6.8 | Confirmação manual (só `a_receber`): tutor → `pago`; clínica → `pago_clinica` + repasse confirmado; vira entrega presencial e expira o link do cartão. | `confirmar-pagamento` | 🆕 |
| 6.9 | Cancelamento ou falta com pagamento já feito → `estorno_pendente`; gratuito nunca gera estorno. | `faltou`, `agente/cancelar` | 🆕 (falta) |
| 6.10 | No dev o Mercado Pago é sandbox: o PIX não é pagável. | memória | — |

## Etapa 7 — Falta e revisão

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 7.1 | Só dá para marcar falta em `agendado` ou `em atendimento`. Agendamentos com status `faltou` (assim como `cancelado`) não contam em receita, repasse de clínica, alertas de pagamento pendente nem comissão de extração. | `faltou`, `dashboard/resumo`, `relatorio/clinicas`, `comissao-saldo` | 🆕 |
| 7.2 | Faltar **na revisão** consome o direito à revisão gratuita (o tutor é avisado). Faltar no **original** perde a revisão só se o exame permite revisão; a mensagem não fala disso. | `faltou` | 🆕 |
| 7.3 | Revisão depende de configuração por exame (`revisao_config`): permite revisão, prazo em dias, máximo de revisões, gera laudo, valores. | `revisao-tipos` | ✅ |
| 7.4 | Sem revisão se o original foi **cancelado**, **faltou** ou **ainda não aconteceu**. | `revisoes`, `agendar-revisao` | ✅ (parcial) |
| 7.5 | Revisão dentro do prazo e abaixo do limite; o limite conta **por tipo de exame** (revisões agendadas, em atendimento, concluídas e faltas). | `calcularElegibilidadeRevisao` | ✅ |
| 7.6 | Exame combinado (ex.: Raio-X + Ultrassom): a revisão grava **só o exame revisado**, com a duração dele. | `escolherConfigRevisao` | ✅ |
| 7.7 | Original em horário comercial → revisão só em horário comercial (conta só o horário de início). | `dentroJanelaComercial` | ✅ |
| 7.8 | Preço da revisão: se o exame gera laudo, valor comercial ou fora do comercial; se não gera, é **gratuita**, e o laudo é cobrado à parte se pedido. | `revisoes`, `agendar-revisao` | ⬜ |
| 7.9 | Revisão gratuita não inclui laudo escrito; a IA avisa sem oferecer. | `agendar-revisao` | ⬜ |

**⚠️ Pontos para validar**
- **7.A Prazo da revisão diferente entre equipe e IA** (em aberto — Lucas vai confirmar com a clínica). Pela **IA**, a revisão precisa **acontecer** dentro do prazo. Pelo **painel**, basta **pedir** dentro do prazo; a data escolhida pode ficar depois.
- **7.B** (decidido, intencional) A revisão criada pela equipe nasce `agendado`; pela IA nasce `pendente` (equipe confirma).

## Etapa 8 — Laudos

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 8.1 | Um laudo por exame do agendamento: bloqueia novo laudo quando os laudos daquele tipo já alcançaram a quantidade de exames daquele tipo. Sem tipo informado, qualquer laudo bloqueia. | `jaTemLaudo` | 🆕 |
| 8.2 | O laudo grava preço, custo e comissão do exame calculados **no servidor** no momento da emissão (Teste Rápido: preço pelo snapshot de `agendamento_testes_rapidos` ou catálogo `testes_rapidos`; comissão = comissão de laudo de `comissoes_exame`; valores vindos do navegador são ignorados e ids repetidos contam uma vez). | `laudos/*`, `gerar-teste-rapido` | 🆕 |
| 8.3 | Laudo de teste rápido dá baixa de 1 kit por teste no estoque e grava o custo no laudo. | `baixarConsumoLaudo` | ⬜ |
| 8.4 | Laudo sem agendamento pode ser **vinculado** (sugestão por tipo igual, sem laudo, data próxima) ou **dispensado**. | `laudos/[id]/vincular` | ⬜ |
| 8.5 | Alerta "exames sem laudo": exame que passou há mais de **2 dias úteis** e não tem laudo (inclui `agendado`, para pegar falta não registrada). Ficam de fora: laudo dispensado e revisão sem laudo pedido. Também alerta laudo sem agendamento vinculado. | `dashboard/alertas` | ⬜ |
| 8.6 | PDF do laudo é acessado por token público. | `pdf/[token]` | ⬜ |
| 8.7 | Hemograma (URIT-5160), bioquímica (Mindray), hemogasometria e PCR (PDF Bioguard lido pelo Gemini) têm importadores próprios. | `mindray-parser`, `parse-gasometria-pdf` | ⬜ |

## Etapa 9 — Comissões e repasses

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 9.1 | Três tipos de comissão: **laudo** (para quem emitiu), **extração** (vet que coletou a hemogasometria) e **clínica**. | `comissao-saldo` | ✅ |
| 9.2 | Saldo por pessoa = saldo inicial + comissões desde **01/10/2026** − pagamentos não estornados. Vet com usuário vinculado soma no saldo do usuário. | `calcularSaldo` | ✅ |
| 9.3 | Usuário com `recebe_comissao = false` não acumula comissão de laudo. | `carregarPosicoes` | ⬜ |
| 9.4 | Pagamento de comissão: valor > 0 e ≤ R$ 100.000 (`parseMoeda` aceita vírgula ou ponto decimal sem multiplicar por 100×), data não futura. Se passar do devido, exige confirmar que é **adiantamento**. Vet com usuário vinculado não recebe pagamento separado. | `pagamentos-comissao`, `moeda.ts` | ✅ |
| 9.5 | Estorno de pagamento de comissão exige motivo e só uma vez. | `estornar` | ✅ |
| 9.6 | Comissão da clínica: só abate o repasse quando a clínica recebe do tutor; quando a BioPet recebe direto, a comissão fica devida à clínica (`comissao_clinica_id`) e é paga pela conta **Comissões** do financeiro da clínica (ver 16.x). | `precificarExames`, `financeiro-clinicas` | 🆕 (abatimento) |
| 9.7 | Repasse da clínica quitado por pagamento no financeiro da clínica → `pago_clinica` (ver 16.6). A confirmação exame por exame foi desligada. | `sincronizarBaixas` | 🆕 |
| 9.8 | Regras de comissão de clínica só valem **após pago**. | memória | ⬜ |

## Etapa 10 — Estoque de consumíveis

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 10.1 | Cada compra é um **lote** com custo e validade; saídas consomem os lotes na ordem **PEPS** (o mais antigo primeiro). | SQL `consumir_estoque` | ⬜ |
| 10.2 | Saída sem estoque fica **pendente** e é baixada na próxima compra (o custo do laudo é corrigido). | SQL `registrar_compra_consumivel` | ⬜ |
| 10.3 | Saída é `consumo` ou `perda`; quantidade > 0. | SQL | ⬜ |
| 10.4 | **Reservado** = kits de testes rápidos de agendamentos em aberto, de hoje em diante, ainda sem laudo. **Disponível** = estoque − reservado. | `resumoEstoque` | ⬜ |
| 10.5 | **Precisa repor** quando vai faltar (disponível < 0) ou quando o que sobra fica no mínimo ou abaixo dele. | `precisaRepor` | 🆕 |
| 10.6 | Alerta de validade vencida ou vencendo em 30 dias. | `DIAS_ALERTA_VALIDADE` | ⬜ |

## Etapa 11 — Agente de IA no WhatsApp

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 11.1 | A IA só agenda exames que existem na tabela de preços e não estão na lista de não agendáveis; o resto vai para atendente. | `exames-guard` | ✅ |
| 11.2 | Raio-X com mais de um estudo → atendente. | `raiox` | ✅ |
| 11.3 | Horário especial (fim de semana, feriado, fora do comercial) → atendente; a IA não fecha sozinha. | `agente/agendar` | ⬜ |
| 11.4 | Pet tem que existir (nunca id chutado). | `agente/agendar` | ⬜ |
| 11.5 | Cancelar, remarcar e pedir revisão só para agendamentos **do telefone da conversa**. | rotas `agente/*` | ⬜ |
| 11.6 | Remarcar não pode em cancelado; **novo horário especial vai para atendente** (mesma trava do agendar, com a duração gravada do agendamento); recalcula preço (8h → 9h muda o valor) pela mesma função da edição pela equipe — Bioquímica/Teste Rápido usam os itens gravados e revisão mantém o preço dela — e reconcilia o link. Forma só PIX ou cartão. | `agente/remarcar` | 🆕 |
| 11.7 | **Trava de falsa confirmação**: se a IA escrever "Agendamento solicitado ✓" sem ter criado nada, a mensagem é trocada por um aviso honesto. | `trava-confirmacao` | ✅ |
| 11.8 | Mensagens quebradas são juntadas por ~8s antes de responder; um telefone é processado por vez. | `debounce` | ✅ |
| 11.9 | Se um **humano** responde pelo WhatsApp da clínica, a IA pausa para aquele tutor (atendimento humano com prazo); bloqueios vencidos são limpos. Na dúvida (erro de banco), **não** pausa. | `outbound`, `tutores-bloqueados` | ✅ |
| 11.10 | Loop robô com robô (mesma mensagem 3x, ou 4 de 6 com cara de robô) para a IA. | `loop-bot` | ✅ |
| 11.11 | Webhook do agente só aceita o segredo; a rota pública responde 403. | `webhook-auth` | ✅ |
| 11.12 | Encaminhamento + vet = agendamento normal; emergência aguda é exceção absoluta; tutor já ciente com vet orientando não precisa escalar. | prompt / memória | comportamental |
| 11.13 | Lembrete de pergunta ignorada (reperguntar sozinha). | `agente/lembretes` | ⬜ (em andamento) |
| 11.14 | **Teste rápido, PCR e bioquímica**: a BioPet faz e a IA informa o valor do catálogo ativo, mas só o atendente marca. Consulta que falha não vira "não fazemos"; havendo mais de um painel de carrapato, informa todos. | `exames-por-atendente`, `agente/precos` | ✅ |
| 11.15 | Preço escrito junto com a chamada ao atendente não se perde: o sistema o recoloca na resposta final. | `lembrete-transferencia` | ✅ |
| 11.16 | A IA sabe quem é o cliente (nome, pets, revisões) em **toda** mensagem; a oferta proativa de revisão é só na primeira. | `revisoes-disponiveis`, `agente/webhook` | ✅ |
| 11.17 | Instância do WhatsApp caída (`close`) avisa por Telegram a **qualquer hora**; os demais alertas seguem só no horário de atendimento. Voltando a `open`, avisa que reconectou. | `vigia` | ✅ |
| 11.18 | Comandos do Telegram (`/status`, `/qr`, `/codigo`; `/reiniciar` e `/desconectar` com confirmação própria) só para o chat privado do dono; a rota exige o segredo do webhook. | `telegram-comandos`, `telegram/webhook` | ✅ |
| 11.19 | O nome do veterinário é reconhecido mesmo com grafia diferente e som igual (Ives/Yves). | `veterinario-nome` | ✅ |
| 11.20 | Pedido de HOJE cujo horário já passou: a IA é avisada na hora de escalar e não repete o horário. | `horario-passado` | ✅ |
| 11.21 | Dizer que **vai** pagar em dinheiro agenda normalmente (preço PIX, anotado nas observações); só quem diz que **já pagou** vai para atendente. | prompt | comportamental |
| 11.22 | Resultado de exame já feito anexado pelo cliente é contexto, não pedido de agendamento. | `midia-texto`, `midia` | ✅ |
| 11.23 | `agendado` = confirmado pela clínica: a IA recebe `confirmado` e `pago` em meus_agendamentos. | `agente/meus-agendamentos` | ✅ |

---

## Etapa 12 — Orçamento

| # | Regra | Teste | Status |
|---|---|---|---|
| 12.1 | Orçamento é só um PDF para o particular: PIX e cartão, preço sempre da tabela (nunca digitado), não cria agendamento, estoque nem comissão. Exame que varia por horário mostra o total fora do horário comercial à parte. | `orcamento` | ✅ |
| 12.2 | Validade padrão de 15 dias (mín. 1, máx. 90), contada da data de emissão no fuso de Brasília. | `orcamento` | ✅ |

---

## Etapa 13 — Segurança, Pagamentos e Integridade

| # | Regra | Onde | Status |
|---|---|---|---|
| 13.1 | Cliente Supabase do servidor exige `SUPABASE_SERVICE_ROLE_KEY` (nunca cai para chave pública/anon) e bloqueia import no client via `server-only`. | `supabase.ts` | ✅ |
| 13.2 | Gravação/substituição de PDF é atômica (`tmp` + `rename`), valida *path traversal* e arquiva versão anterior em `archive/`. | `pdf-storage.ts` | ✅ |
| 13.3 | Webhook Mercado Pago usa claim atômico (`mp_payment_id IS NULL`) evitando duplicidade concorrente; PIX rejeita agendamento `cancelado`/`faltou` e expira em `-03:00` sem deslocamento de +3h. | `webhook`, `criar-pix` | ✅ |
| 13.4 | Geração de PDF sanitiza HTML rico (remove scripts, iframes, SVG, `on*` e URIs externas/`file://`) e bloqueia navegação de rede não autorizada no Puppeteer. | `sanitize-laudo-html.ts`, `chromium.ts` | ✅ |
| 13.5 | Busca de tutores pela clínica: por **nome** só acha tutores que já têm agendamento com a clínica (por `clinica_id`, `comissao_clinica_id` ou vet da clínica); por **telefone/CPF** é global (dedup entre clínicas), mas só com o número **completo** e por igualdade. Nunca devolve CPF (só `tem_cpf`), nem pet falecido. Limite de 40 buscas/min por clínica. Decidido em dez/2026; telemetria removida. | `clinica/buscar-tutor` | 🆕 |
| 13.6 | Rotas de login e recuperação aplicam rate limit (`429`), `vet/auth` evita enumeração e recuperação de vet expira em 2h (convite/reset do admin: 7 dias). O IP do rate limit vem do `X-Real-IP` ou do **último** item do `X-Forwarded-For` (o primeiro é forjável pelo cliente). | `rate-limit.ts`, `vet/recuperar/*` | ✅ |
| 13.7 | Em PRD, além de agendamentos/laudos/tutores/pets, não podem ser apagados: pagamentos e saldo inicial de comissão, consumíveis e movimentos de estoque, clínicas, veterinários, usuários do sistema e histórico de preços (migration v56). | `migration_v56` | ⬜ |
| 13.8 | Todas as tabelas do schema `public` têm RLS ligado e nenhum privilégio para `anon`/`authenticated`; um pagamento do Mercado Pago só pode estar em um agendamento (índice único). | `migration_v55` | ⬜ |

---

## Etapa 14 — Avisos da equipe (post-its da Agenda)

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 14.1 | Avisos da equipe são recados entre as **administradoras**, mostrados só na tela da Agenda. Só **admin** vê, cria e tira (usuário comum, clínica, vet e agente não têm acesso). | `admin/avisos`, `AvisosEquipe` | 🆕 |
| 14.2 | Texto obrigatório, até 500 caracteres. Data opcional: com data aparece desde já e some sozinho depois desse dia (não aceita data passada); sem data fica até alguém tirar. | `avisos-equipe.ts` | 🆕 |
| 14.3 | Ordem: os de hoje primeiro, depois os datados pela data mais próxima, por último os sem data (mais novo antes). Dia com aviso ganha 📌 no calendário da semana. | `avisosParaMostrar` | 🆕 |
| 14.4 | Qualquer admin pode tirar qualquer aviso; não apaga do banco, grava quem tirou e quando (`removido_por`/`removido_em`). | `admin/avisos/[id]` | 🆕 |

---

## Etapa 15 — Labs Parceiros sem frete (Labocani e Hormonalle)

A BioPet encaminha exames a laboratórios que recolhem a amostra (sem frete) e revende com margem. Pedido próprio (`pedido_lab`), separado do agendamento. Branch `feature/labs-financeiro`, migration `v58`, catálogo em `seed_labs_v58.sql`. Só **admin** acessa (rotas `api/labs/*`, telas `/admin/labs/*`).

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 15.1 | O catálogo guarda o **custo** de cada exame (tabela do lab). Preço de venda = custo × (1 + margem): **+50% para tutor** e **+30% para clínica/vet**, margens configuráveis por lab. | `precoVendaLab` | 🆕 |
| 15.2 | Um exame pode ter o preço de cliente e/ou de parceiro **ajustado à mão**; o ajuste ganha da margem só naquela tabela. Limpar o ajuste volta para a margem. | `precoVendaLab`, `api/labs/exames/[id]` | 🆕 |
| 15.3 | Exame **sob consulta** ou sem custo não tem preço e não entra em pedido. A origem define a tabela: equipe lançando para o tutor → preço cliente; clínica ou vet → preço parceiro. | `precoVendaLab`, `tipoCobrancaFromOrigem` | 🆕 |
| 15.4 | O **tutor paga na hora**. Clínica e vet têm no cadastro se pagam **na hora** ou **em fatura** (com dia de vencimento sugerido); a forma é gravada no pedido na criação, mudar o cadastro não altera pedidos antigos. | `formaCobrancaPedido`, `api/labs/pagadores` | 🆕 |
| 15.5 | Ciclo do pedido: confirmado → (coleta agendada) → coletado → enviado ao lab → concluído (resultado recebido). Não pula etapa nem volta. | `transicaoValida` | 🆕 |
| 15.6 | Cancelar só **antes de enviar ao lab** e sem dinheiro envolvido: pago precisa desfazer o pagamento; faturado precisa cancelar a fatura. "Marcar pago" direto só vale para cobrança na hora; pedido de fatura é quitado pela fatura. | `podeCancelar`, `podeMarcarPago` | 🆕 |
| 15.7 | Fatura de clínica/vet junta os pedidos de fatura ainda não faturados do mesmo pagador (clínica; sem clínica, o vet). Total calculado no backend. Vencimento sugerido = próximo dia configurado depois de hoje (sem dia: hoje + 7), editável. Paga → todos os pedidos dela ficam pagos; cancelada → os pedidos voltam para "a faturar". | `vencimentoFatura`, `agruparAFaturar`, `api/labs/faturas` | 🆕 |
| 15.8 | A BioPet passa a **dever ao lab** o custo de cada exame quando o pedido é **enviado**. Cada lab tem sua regra: **mensal** (competência = mês do envio, vence no dia X do mês seguinte) ou **por pedido** (vence N dias após o envio). Datas sempre no fuso de Brasília. | `vencimentoPagamentoLab`, `agruparAPagar` | 🆕 |
| 15.9 | Pagamento ao lab registra o **previsto** (soma dos custos no sistema, calculado no backend) e o **pago de fato** (fatura do lab), mostrando a diferença. Um pagamento cobre um grupo (lab + competência ou lab + pedido); item não pode ser pago duas vezes. | `api/labs/pagamentos-lab` | 🆕 |
| 15.10 | Pedido guarda **snapshot** de custo e preço de cada exame: reajuste de tabela não muda pedido já feito. | `pedido_lab_item` | 🆕 |
| 15.11 | **Lucro** = preço cobrado − custo do lab. Pedido cancelado não entra em receita, custo nem lucro. O financeiro separa recebido de a receber e mostra a posição atual (a receber de tutores, faturas abertas/vencidas, a faturar, a pagar aos labs). | `resumoLucro`, `api/labs/financeiro` | 🆕 |
| 15.12 | Só **admin** abre as telas `/admin/labs/*` (usuário comum é mandado para Laudos) e usa as rotas `api/labs/*`. | `middleware.ts`, rotas `labs/*` | 🆕 |
| 15.13 | Regra de pagamento de cada lab (decidido em 08/12/2026): **Labocani** é paga **por pedido, à vista** (assim que a amostra é enviada); **Hormonalle** é **mensal, vence dia 10** do mês seguinte. | `migration_v58`, `lab_laboratorios` | — |
| 15.14 | **Reajuste de tabela** dos labs é feito pelo chat: o Lucas manda os preços novos e o Claude atualiza o `custo` no banco (mostrando a lista de mudanças antes). O preço de venda acompanha pela margem, exceto exame ajustado à mão; pedido já feito não muda (snapshot). | `lab_exames.custo` | — |
| 15.15 | Gerar, pagar, cancelar e estornar fatura acontecem cada um numa **transação única no banco** (funções `lab_gerar_fatura`, `lab_pagar_fatura`, `lab_cancelar_fatura`, `lab_estornar_fatura`, migration v59): ou tudo é gravado, ou nada. A função trava os registros e confere de novo o status, então duas pessoas ao mesmo tempo não pegam o mesmo pedido nem baixam a fatura duas vezes. | `migration_v59`, `erroFuncaoFatura` | 🆕 |
| 15.16 | Cada fatura guarda o **histórico** dos pedidos que entraram nela e o valor de cada um (`lab_fatura_pedido`). Fatura cancelada continua mostrando o que tinha (e quem cancelou e quando), mesmo depois que os pedidos voltam para "a faturar" e entram em outra. | `lab_fatura_pedido`, `api/labs/faturas/[id]` | 🆕 |
| 15.17 | O sistema **sugere o tubo** de cada exame: primeiro o que está no **cadastro** do exame (`lab_exames.tubos`, editável no catálogo); sem cadastro, pelo **nome** (ex.: urina, fezes, swab, citrato, fluoreto, formol, lâmina; perfil = EDTA + soro, com citrato se tiver coagulograma; PCR pelo material); por último pela **categoria** (hematologia → EDTA; bioquímica/hormônios/sorologia → soro). Sugestão vinda só da categoria aparece como **"Conferir"**. Os tubos da **Labocani** vêm da coluna TUBO da tabela de preços (cor do tubo para exames de sangue), gravados no cadastro por `seed_labs_tubos_labocani.sql`; linhas sem cor e as cinco em que o material não é sangue (swab, urina, penas, raspado) ficam na regra. Perfil pede só os tubos que o nome indica: EDTA se tiver hemograma, soro se tiver bioquímica, urina se tiver EAS, fezes se tiver fezes. | `sugerirTubo`, `api/labs/exames`, `seed_labs_tubos_labocani.sql` | 🆕 |
| 15.18 | Plano de coleta do pedido: exames do **mesmo lab** que usam tubo compartilhável (EDTA, soro, citrato, fluoreto, heparina, urina, fezes) vão no **mesmo tubo**; labs diferentes **nunca** dividem tubo; swab, formol, lâmina e parafina são um por exame. Exame com várias amostras (T0H/T1H, basal/pós, pré/pós, "N amostras/dosagens", também por extenso) ganha **um tubo por amostra** ("Amostra 1 de 3"). | `planejarTubos`, `api/labs/pedidos/[id]` | 🆕 |
| 15.19 | **Etiquetas** em PDF para impressora térmica **10×15** (papel sem corte): faixas na largura toda, **7 por folha**, com linha tracejada e tesoura entre elas. Cada faixa mostra lab, pedido, nº do tubo, tipo de tubo, amostra, pet/tutor/data e exames. Pedido cancelado ou sem exame não gera etiqueta. | `montarEtiquetas`, `htmlEtiquetasTubo`, `api/labs/pedidos/[id]/etiquetas` | 🆕 |
| 15.20 | A lista de pedidos mostra **para qual lab vai** cada pedido e filtra por lab. | `api/labs/pedidos` | 🆕 |
| 15.21 | **Cobrança pelo WhatsApp** (pedido na hora, pendente, não cancelado, valor > 0): gera um **link do Mercado Pago** (PIX ou cartão) e envia pela Evolution. Destinatário: tutor → telefone do tutor; clínica/vet → telefone da clínica, sem clínica o WhatsApp do vet. Reenviar reaproveita o mesmo link. Se o WhatsApp falhar, a tela mostra link e mensagem para mandar à mão. | `podeCobrar`, `destinatarioCobranca`, `api/labs/pedidos/[id]/cobranca` | 🆕 |
| 15.22 | Pagamento aprovado no link dá **baixa automática** pelo webhook (referência `biopet-pedidolab-<id>`), só se o pedido ainda estiver pendente, na hora, não cancelado e sem pagamento do MP — aviso repetido do MP não baixa duas vezes. Valor diferente do esperado gera notificação de **divergência**; pagamento em pedido cancelado ou já pago gera notificação para **conferir/estornar**. | `baixarPedidoLabPeloMp`, `api/pagamentos/webhook` | 🆕 |
| 15.23 | Marcar pago à mão ou cancelar o pedido **expira o link** do MP. Pagamento feito pelo MP **não pode ser desfeito** no sistema: o estorno é pelo painel do Mercado Pago. | `expirarLinkDoPedido`, `podeDesfazerPagamento` | 🆕 |
| 15.24 | A tela **Pagar labs** mostra quais exames entram em cada pagamento, agrupados por nome (quantidade e custo), também no modal e no histórico, com detalhe por pedido. | `resumirExames`, `api/labs/pagamentos-lab` | 🆕 |

**⚠️ Pontos para validar**
- Vários exames existem nos dois labs (T4, cortisol, SDMA…); a escolha do lab é manual no pedido.
- "Coleta agendada" é só um status: o pedido **não** cria horário na Agenda (criar agendamento com valor duplicaria receita no dashboard). Se quiser na agenda, falta decidir como lançar um agendamento sem valor.
- Pagamento ao lab pode cobrir **parte** de um grupo (ex.: o lab cobrou só alguns exames) e aceita valor 0; "Desfazer" apaga o registro sem guardar quem desfez.
- O documento de cobrança ainda não tem CNPJ / chave PIX da BioPet.
- Labocani: 167 exames com tubo da tabela oficial (rodar `seed_labs_tubos_labocani.sql` também em PRD). Hormonalle não informa tubo: segue a regra (bateu 313 de 331 com o que a Tecsa informava); conferir os marcados "Conferir" com a Andreza e corrigir no catálogo.
- Colunas de tubo e cobrança precisam da `migration_v60.sql`; sem ela o sistema funciona com a sugestão automática e a cobrança fica indisponível.

---

## Testes automatizados — situação

**Já existiam:** 30 arquivos e 233 testes (`npm test`), focados em autenticação, comissões/pagamentos de comissão, revisão e travas do agente. Também há a bateria comportamental do agente com o modelo de verdade (`npm run test:agent`).

**Criados agora** (marcados 🆕 acima): preço, feriados e horário especial, horas úteis, faixa etária, estoque (precisa repor), cálculo de preço no backend (`precificarExames`), total do agendamento, conflito de horário, reconciliação do link de pagamento, laudo duplicado, marcar falta e confirmação manual de pagamento.

**Próximos candidatos** (⬜ acima, por prioridade): criação de agendamento pela equipe, clínica e IA (status, origem, permissão de exame da clínica); webhook do Mercado Pago; criação de revisão pelo painel; cancelar/remarcar pelo agente; reserva de estoque. A função SQL de PEPS só dá para testar contra um banco de verdade (o de dev).

## Etapa 16 — Financeiro das clínicas (aluguel, repasse, comissões e comprovantes)

Cada clínica tem contas separadas, **sem encontro de contas entre elas** (decisão da clínica, 14/12/2026). Telas em `admin/financeiro-clinicas`; regras puras em `src/lib/financeiro-clinicas/regras.ts`; migration `v61`.

| # | Regra | Onde | Teste |
|---|-------|------|-------|
| 16.1 | Três contas por clínica: **repasse** (clínica → BioPet: exames que a clínica cobrou do tutor), **comissões** (BioPet → clínica: comissão quando a BioPet recebeu direto) e **aluguel** (BioPet → clínica; só para clínica com contrato cadastrado). Um pagamento abate só a sua conta. | `SENTIDO_CONTA`, `saldoDaConta` | 🆕 |
| 16.2 | Todo pagamento exige comprovante. **PIX**: o comprovante vai junto, senão não salva. **Dinheiro**: nasce "aguardando assinatura", fica **fora do saldo** e só conta quando a foto do recibo assinado (com o nome de quem assinou pela clínica) é anexada. | `validarNovoLancamento`, `statusInicial`, `contaNoSaldo`, `validarReciboAssinado` | 🆕 |
| 16.3 | Valor > 0 e ≤ R$ 100.000, data válida e não futura. **Pagamento anterior ao sistema** e **saldo inicial** exigem observação e dispensam comprovante. | `validarNovoLancamento` | 🆕 |
| 16.4 | O mesmo comprovante não entra duas vezes: mesmo arquivo (hash) ou mesmo ID de transação PIX em lançamento não cancelado → recusado. | `api/admin/financeiro-clinicas/lancamentos`, índices únicos da v61 | 🆕 |
| 16.5 | Pagamento abate as cobranças **mais antigas primeiro** (saldo inicial sempre antes de tudo; no mesmo dia, o exame de número menor primeiro); o que passar do devido vira crédito. **Saldo inicial só existe no aluguel**: em repasse e comissão os exames pendentes já entram sozinhos, e um saldo inicial contaria em dobro. | `alocarPagamentos` | 🆕 |
| 16.6 | Repasse/comissão: exame totalmente quitado pelo extrato ganha baixa automática (`repasse_confirmado`/`comissao_clinica_confirmada` + `*_via_extrato`). Cancelar o pagamento desfaz só as baixas que o extrato fez. Exame confirmado fora do extrato (antes da v61) já foi acertado e não entra na conta. A baixa também é refeita ao abrir o financeiro da clínica (exame novo, cancelado ou comissão que passou a ser devida mudam a fila sem lançamento). | `diferencaBaixas`, `exameEntraNaConta`, `sincronizarBaixas` | 🆕 |
| 16.7 | Entra na conta de repasse o exame em que a clínica é a pagadora, não cancelado/faltou, com status `a_receber` ou `pago_clinica` e valor > 0, na **data do exame**. Comissão segue a 9.6/9.8 (só depois que a BioPet recebeu, nunca gratuito). | `dados.ts` | 🆕 |
| 16.8 | Aluguel: cobrado mês a mês do início do contrato até o mês atual, com o valor do contrato vigente (reajuste = contrato novo a partir de um mês). Vence no dia escolhido ou no último dia do mês. Pagamentos semanais parciais abatem o mês mais antigo em aberto; mostra quanto foi pago na semana (segunda a domingo). | `competenciasAluguel`, `situacaoAluguel` | 🆕 |
| 16.9 | Cancelar lançamento exige motivo e só acontece uma vez; o lançamento cancelado (inclusive saldo inicial) continua no extrato, riscado, sem mexer no saldo. | `validarCancelamento` | 🆕 |
| 16.10 | A leitura automática do comprovante (Gemini) só **sugere** valor, data e ID (nunca sobrescreve o que a admin digitou); avisa quando o valor/data não batem com o digitado ou quando pagador/recebedor não correspondem ao sentido da conta. Não bloqueia: quem confirma é a admin. | `avaliarLeitura`, `comprovantes/ler` | 🆕 |
| 16.11 | Só admin lança, cancela, anexa e vê comprovantes de todas as clínicas. A clínica vê só o próprio extrato e comprovantes no portal. | rotas `admin/financeiro-clinicas/*`, `clinica/financeiro` | 🆕 |
| 16.12 | A confirmação antiga exame por exame (`admin/clinicas/[id]/repasse` e `/comissao`, e confirmar pagamento de exame pago pela clínica) foi desligada: o pagamento entra pelo financeiro da clínica, com comprovante. | rotas antigas | 🆕 |
| 16.13 | Avisos no Dashboard: dinheiro aguardando recibo assinado há 2 dias ou mais; mês de aluguel com valor em aberto que já venceu ou vence em até 5 dias; a partir do dia 5, fechamento do mês anterior sem assinatura para clínica que teve movimento. Falha nesses avisos não derruba os outros alertas. | `alertasFinanceiroClinicas` | 🆕 |
| 16.14 | Exportação em planilha (CSV para Excel): separador `;`, vírgula decimal, datas dd/mm/aaaa, inclui cancelados e aguardando; célula que começa com `= + - @` é neutralizada (proteção contra fórmula). | `csv.ts`, `exportar` | 🆕 |
| 16.15 | No portal, a clínica não vê leitura da IA, ID da transação, nomes de quem lançou, observações nem motivo de cancelamento (vê só "Cancelado"); comprovante de outra clínica responde 404. | `financeiroParaPortal`, `clinica/financeiro` | 🆕 |

**⚠️ Pontos para validar**
- O exame entra no repasse na data do exame. A clínica pediu "no mês do pagamento", mas o sistema não sabe quando o tutor pagou à clínica. Se o tutor costuma pagar depois, é preciso registrar essa data.
- Exames parceiros (labs) ainda não entram no quadro da clínica: aguardam as melhorias de Labs Parceiros.
