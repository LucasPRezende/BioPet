// Mensagens e regras do cancelamento feito pela clínica no portal.

const DIAS_PT = ['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado']

/** "segunda-feira, 19/10 às 10h:30". Encaixe (gravado como 00:00) sai só com o dia. */
export function formatDataHoraMsg(isoStr: string): string {
  const [datePart, timePart = '00:00'] = isoStr.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute]     = timePart.split(':').map(Number)
  const d   = new Date(year, month - 1, day)
  const dia = `${DIAS_PT[d.getDay()]}, ${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`
  if (hour === 0 && minute === 0) return dia
  return `${dia} às ${String(hour).padStart(2, '0')}h${minute > 0 ? `:${String(minute).padStart(2, '0')}` : ''}`
}

/**
 * Pago vira estorno pendente (alguém precisa devolver o dinheiro); o resto vira
 * cancelado. Gratuito é gravado como "pago" sem cobrança: não gera estorno.
 */
export function statusPagamentoAoCancelar(statusPagamento: string | null, formaPagamento: string | null) {
  return statusPagamento === 'pago' && formaPagamento !== 'gratuito' ? 'estorno_pendente' : 'cancelado'
}

/** Agora em Brasília, no mesmo formato sem fuso de `agendamentos.data_hora`. */
export function agoraBrasilia(agora = new Date()): string {
  return agora.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace(' ', 'T')
}

/**
 * O tutor só é avisado se já tinha recebido a confirmação e o exame ainda não
 * passou. Em pedido pendente ele nunca recebeu mensagem nossa. Encaixe não tem
 * hora: vale até o fim do dia.
 */
export function deveAvisarTutor(status: string, dataHora: string, agora = new Date()): boolean {
  if (status !== 'agendado') return false
  const hoje = agoraBrasilia(agora)
  const encaixe = (dataHora.split('T')[1] ?? '00:00').startsWith('00:00')
  return encaixe ? dataHora.slice(0, 10) >= hoje.slice(0, 10) : dataHora.slice(0, 16) >= hoje.slice(0, 16)
}

interface DadosCancelamento {
  clinica:      string
  pet:          string
  exames:       string
  dataHora:     string
  estorno:      boolean
}

export function mensagemCancelamentoEquipe(
  d: DadosCancelamento & { tutorNome: string | null; tutorTelefone: string | null; statusAnterior: string; tutorAvisado: boolean },
): string {
  return [
    `❌ Agendamento cancelado pela clínica`,
    `Clínica: ${d.clinica}`,
    `Pet: ${d.pet}`,
    `Resp. Legal: ${d.tutorNome ?? 'Desconhecido'}${d.tutorTelefone ? ` — ${d.tutorTelefone}` : ''}`,
    `Exame(s): ${d.exames}`,
    `Data/Hora: ${formatDataHoraMsg(d.dataHora)}`,
    `Situação antes: ${d.statusAnterior === 'agendado' ? 'confirmado' : 'pendente'}`,
    d.estorno ? `⚠️ Já estava pago: há estorno pendente para o tutor.` : null,
    d.tutorAvisado ? `Enviamos o aviso de cancelamento ao tutor.` : `O tutor não foi avisado pelo sistema.`,
  ].filter(Boolean).join('\n')
}

export function mensagemCancelamentoTutor(d: DadosCancelamento): string {
  return [
    `❌ *Agendamento cancelado*`,
    ``,
    `A clínica ${d.clinica} cancelou este agendamento:`,
    `🐾 Pet: ${d.pet}`,
    `  💉 ${d.exames}`,
    `📅 ${formatDataHoraMsg(d.dataHora)}`,
    ...(d.estorno ? [``, `Sobre o pagamento já feito, nossa equipe vai falar com você.`] : []),
    ``,
    `Para reagendar ou tirar dúvidas, é só responder esta mensagem. 🐾`,
  ].join('\n')
}
