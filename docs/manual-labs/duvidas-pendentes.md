# Labs Parceiros: dúvidas de regra para validar

Levantadas no teste em dev (08/12/2026). Cada item diz como o sistema funciona **hoje** e o que precisa ser decidido.

## Coleta

1. **Valor para o vet que coletou.** Hoje o sistema não gera valor nem comissão para quem coleta. Se for parecido com a hemogasometria: qual o valor, quem recebe e se entra no preço do pedido.
2. **Coleta na Agenda.** Hoje o pedido não aparece na Agenda; "coleta agendada" é só uma situação do pedido. Se for para aparecer, seria um horário sem valor (para a receita não contar duas vezes). O banco já tem espaço para ligar o pedido a um horário, mas a tela ainda não usa.

## Resultado do exame

3. **Vet responsável.** Hoje o pedido não tem "vet responsável". Só guarda um vet quando é ele quem paga (pedido lançado como vet). Pedido de tutor ou de clínica não tem vet. Precisa ter? Quem: o vet que pediu, o que coletou ou o da BioPet que assina?
4. **Formato do resultado.** Hoje o sistema não guarda nem envia o resultado: "Resultado recebido" é só um botão que muda a situação. Decidir se o resultado vai como o laboratório manda (o PDF dele) ou se é convertido para o padrão de laudo da BioPet.
5. **Como os labs mandam o resultado.** Confirmar com a Andreza: por e-mail, por portal com login, por WhatsApp? Em PDF? Cada laboratório pode ser diferente.
6. **Automatizar?** Depende das respostas 4 e 5. O mínimo seria anexar o PDF no pedido e mandar ao tutor/clínica pelo WhatsApp. Converter para o padrão BioPet é bem mais trabalho (ler o PDF de cada laboratório, como já é feito no PCR).

## Preço e cobrança

7. **Margem de 50% e cartão.** Hoje os 50% valem para qualquer forma de pagamento. O link aceita PIX ou cartão pelo mesmo preço, e a taxa do Mercado Pago no cartão sai do lucro sem ser contabilizada. Cobra a mais no cartão ou os 50% são só para PIX?
8. **Vet que atende numa clínica.** Pedido lançado como vet é cobrado do vet, não da clínica. É isso mesmo?
9. **Resposta à cobrança.** A mensagem sai pelo mesmo WhatsApp da assistente virtual; se o cliente responder, quem responde é a IA.
10. **Documento da fatura** sai sem o CNPJ e o PIX da BioPet.

## Pedido

11. **Exames não mudam depois de criado o pedido.** Para trocar, é cancelar e lançar de novo.
12. **Exame que os dois laboratórios fazem:** quem lança escolhe o laboratório; o sistema não decide pelo mais barato.

## Tubos

13. **Hormonalle:** nenhum tubo confirmado. Todos aparecem como "Conferir" até validar com o laboratório.
14. **Tabela da Labocani:** 5 exames têm a cor do tubo diferente do material escrito; o D-dímero aparece como soro (o comum é citrato, tubo azul).
15. **Tubos e potes compartilhados:** o PCR do painel diarreia divide o pote de fezes com o coprológico; na supressão, o tubo basal é separado do soro do perfil. O laboratório aceita assim?
16. **Corrigir o tubo no catálogo muda também os pedidos em aberto**, não só os novos.

## Pagamento ao laboratório e cadastro

17. **Pagamento ao lab** aceita pagar só parte, ou valor zero; o "Desfazer" não guarda quem desfez.
18. **Tecsa** ainda aparece no cadastro, como inativa.
19. **Prazo da Labocani:** a tabela não traz o prazo dos exames, então o campo fica vazio.
