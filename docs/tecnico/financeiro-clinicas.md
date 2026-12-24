# Financeiro das clínicas

Controle do dinheiro entre a BioPet e cada clínica parceira: repasse dos exames, comissões,
aluguel do espaço (quando houver contrato) e os comprovantes de cada pagamento.
Regras numeradas na Etapa 16 de [`REGRAS_DE_NEGOCIO.md`](../REGRAS_DE_NEGOCIO.md).

## Por que existe

Até a v61, repasse e comissão eram uma marcação por exame ("repassado sim/não"), sem valor pago,
data, forma ou comprovante, e o aluguel não existia no sistema. Para saber quanto a BioPet devia a
uma clínica era preciso cruzar exames, WhatsApp e extrato do banco.

## Modelo

Três **contas** por clínica, separadas, que **nunca se compensam** (decisão da clínica):

| Conta | Sentido | Cobranças (o que é devido) |
|---|---|---|
| `repasse` | clínica → BioPet | exames em que a clínica cobrou do tutor (`pagamento_responsavel = 'clinica'`, `a_receber`/`pago_clinica`, valor > 0, data do exame ≤ hoje) |
| `comissao` | BioPet → clínica | comissão de clínica quando a BioPet recebeu direto (`comissaoClinicaDevida`, valor de `valorComissaoClinicaAgendamento`) |
| `aluguel` | BioPet → clínica | um mês por competência, do início do contrato até o mês atual (`clinica_aluguel`) |

- **Lançamentos** (`clinica_lancamentos`): `pagamento` (PIX ou dinheiro, sempre com comprovante),
  `pagamento_anterior` e `saldo_inicial` (carga do que aconteceu antes do sistema; observação obrigatória).
- **PIX dividido** (v62, `pix-dividido.ts`): um PIX que paga aluguel e comissões juntos e/ou teve descontos.
  É gravado num insert só como um grupo (`grupo_id`, `grupo_total` = valor do PIX): um `pagamento` por conta e
  um `desconto` por abatimento (motivo em `observacao`, visível para a clínica). Todas as linhas apontam para o
  mesmo arquivo, mas só a primeira guarda `comprovante_sha256` e `pix_id_transacao`, para os índices únicos
  continuarem valendo. Cancelar qualquer linha cancela o grupo.
- **Anexos extras** (v63, `anexos.ts`): lista JSON em `clinica_lancamentos.anexos`, repetida em todas as linhas de um
  PIX dividido. Internos por padrão; `para_clinica` inclui no fechamento com comprovantes. Remover só marca `removido_em`.
- **Dinheiro** nasce `aguardando_assinatura` e fica fora do saldo; o sistema gera o recibo para
  imprimir (`generate-recibo-dinheiro-pdf.ts`) e, quando a foto do recibo assinado é anexada, vira `confirmado`.
- **Fila**: pagamentos abatem as cobranças mais antigas primeiro (`alocarPagamentos`); saldo inicial
  vem antes de tudo no mesmo dia; excesso vira crédito.
- **Baixa dos exames** (`sincronizarBaixas`): roda depois de todo lançamento/cancelamento em repasse ou
  comissão. Exame quitado ganha `repasse_confirmado`/`comissao_clinica_confirmada` + `*_via_extrato = true`.
  Cancelar desfaz só o que tem `*_via_extrato = true`. Exame confirmado antes da v61 (via_extrato falso)
  já foi acertado e fica fora das contas.
- **Duplicidade**: índice único parcial em `comprovante_sha256` e `pix_id_transacao` (ignora cancelados).
- **Leitura por IA** (`leitura-comprovante.ts`, Gemini, modelo `COMPROVANTE_GEMINI_MODELO`, padrão
  `gemini-2.5-flash`): sugere valor, data, ID e partes; `avaliar-leitura.ts` gera avisos. Nunca bloqueia.
- **Fechamento mensal**: PDF por clínica e mês (`generate-fechamento-clinica-pdf.ts`); a versão assinada
  fica em `clinica_fechamentos` (um por mês). Os pagamentos saem numerados (`pagamentos-numerados.ts`) e os
  cancelados ficam de fora. Com `?comprovantes=1`, os comprovantes vão no mesmo arquivo
  (`fechamento-comprovantes.ts`): foto entra no HTML (reduzida para 1600 px no navegador) e PDF é desenhado
  com pdf-lib na folha em branco dele. As folhas são sempre as últimas páginas e cada uma ocupa exatamente
  uma página; os links internos são âncoras do HTML, que o Chrome grava no PDF.

## Onde está

- Regras puras: `src/lib/financeiro-clinicas/regras.ts`, `avaliar-leitura.ts`, `alertas.ts`, `csv.ts`.
- Servidor: `dados.ts` (carrega e monta contas/extrato/resumo, `sincronizarBaixas`),
  `arquivos.ts` (disco), `leitura-comprovante.ts` (Gemini).
- Rotas admin: `src/app/api/admin/financeiro-clinicas/*` (`resumo`, `clinica/[id]`, `clinica/[id]/aluguel`,
  `clinica/[id]/fechamento`, `lancamentos`, `lancamentos/dividido`, `lancamentos/[id]/{cancelar,recibo,recibo-assinado,comprovante,anexos}`,
  `comprovantes`, `comprovantes/ler`, `fechamentos/[id]/arquivo`, `exportar`).
- Portal da clínica (só leitura): `src/app/clinica/financeiro`, `src/app/api/clinica/financeiro/*`.
- Telas admin: `src/app/admin/financeiro-clinicas` (lista) e `[id]` (abas Repasse, Comissões, Aluguéis,
  Comprovantes, Fechamentos). Menu FINANCEIRO, só admin.
- Alertas do Dashboard: campo `financeiro_clinicas` de `api/admin/dashboard/alertas`.
- Rotas antigas desligadas: `api/admin/clinicas/[id]/repasse` e `/comissao` → 410;
  `confirmar-pagamento` de exame pago pela clínica → 409.

## Arquivos em disco

Comprovantes, recibos assinados e fechamentos assinados ficam em `COMPROVANTES_STORAGE_DIR` (padrão
`<app>/storage/comprovantes`), com nome `uuid.ext`. Na VPS cada ambiente tem a sua pasta fora do
diretório do código, configurada no `.env.local`:

| Ambiente | `COMPROVANTES_STORAGE_DIR` |
|---|---|
| PRD | `/var/lib/biopet/comprovantes` |
| DEV | `/var/lib/biopet-dev/comprovantes` |

Dono `root` (é o usuário do PM2), `chmod 750`. **Ainda não há backup off-site na VPS** (nem dos
laudos, que seguem em `/var/www/biopet/storage/laudos`): o plano de `docs/BACKUP_E_RECUPERACAO.md`
não foi aplicado. Enquanto isso, o comprovante é a única prova do pagamento e não tem cópia: quando o
backup for montado, incluir `/var/lib/biopet/comprovantes`.

## Fora por enquanto

- Exames parceiros (labs) no quadro da clínica: aguardam as melhorias de Labs Parceiros.
- Envio de comprovante pelo Telegram: o bot atual só atende o chat do desenvolvedor e só texto.
