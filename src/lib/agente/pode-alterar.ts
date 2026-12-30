/**
 * Até quando a IA pode cancelar ou remarcar um agendamento. Depois que o exame
 * começou, cancelar apagava a cobrança (ou abria estorno) de um serviço já
 * prestado. Desses casos quem cuida é um atendente.
 */

/** Encaixe é gravado como 00:00: não tem hora, então vale até o fim do dia. */
function horarioPassou(dataHora: string, agoraLocalISO: string): boolean {
  const d = dataHora.replace(' ', 'T')
  const encaixe = (d.split('T')[1] ?? '00:00').startsWith('00:00')
  return encaixe
    ? d.slice(0, 10) < agoraLocalISO.slice(0, 10)
    : d.slice(0, 16) <= agoraLocalISO.slice(0, 16)
}

/** Status em que o cancelamento pela IA é permitido (o horário também não pode ter passado). */
export const STATUS_CANCELAVEIS = ['pendente', 'agendado']

export function podeCancelar(status: string, dataHora: string, agoraLocalISO: string): boolean {
  return STATUS_CANCELAVEIS.includes(status) && !horarioPassou(dataHora, agoraLocalISO)
}

/**
 * Trocar a data é mais permissivo que cancelar: quem se atrasou ou perdeu a hora
 * ainda remarca (a cobrança continua). E "concluído" com data futura é o exame já
 * pago que a equipe marca antes da hora (Rihanna, 26/10/2026).
 */
export function podeTrocarData(status: string, dataHora: string, agoraLocalISO: string): boolean {
  if (status === 'concluído') return !horarioPassou(dataHora, agoraLocalISO)
  return STATUS_CANCELAVEIS.includes(status)
}
