/**
 * Texto que acompanha o PDF do laudo enviado ao CLIENTE (tutor).
 * A BioPet só realiza o exame e emite o laudo: quem interpreta é a clínica e o
 * veterinário responsável. O veterinário recebe outro texto, sem essa orientação.
 */
export function mensagemLaudoCliente(nomePet?: string | null): string {
  const pet = nomePet?.trim()

  return [
    `Olá! Segue em anexo o laudo do exame ${pet ? `do *${pet}* ` : ''}realizado pela BioPet.`,
    'Ressaltamos que atuamos exclusivamente na realização de exames e emissão de laudos.',
    'Para interpretação dos resultados e esclarecimento de dúvidas, orientamos que entre em contato com a clínica e o médico-veterinário responsável pelo paciente.',
    'Agradecemos a compreensão!',
    'Equipe BioPet – Laboratório Veterinário',
  ].join('\n\n')
}
