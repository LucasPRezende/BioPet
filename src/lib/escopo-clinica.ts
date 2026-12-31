/**
 * De qual clínica é um atendimento (agendamento ou laudo) no portal.
 *
 * Quem manda é a clínica do agendamento. O veterinário vinculado só decide
 * quando o atendimento não é de clínica nenhuma (o tutor veio direto à BioPet,
 * ou é laudo sem agendamento). Antes o vínculo do vet valia sempre: um vet que
 * atende em duas clínicas mostrava a uma os laudos e pacientes da outra.
 */
interface ClinicasDoAtendimento {
  clinica_id?:          number | null
  comissao_clinica_id?: number | null
}

interface LaudoComVinculo {
  veterinario_id?: number | null
  agendamentos?:   ClinicasDoAtendimento | ClinicasDoAtendimento[] | null
}

/** Colunas do laudo que `laudoEDaClinica` precisa. */
export const VINCULO_LAUDO = 'veterinario_id, agendamentos(clinica_id, comissao_clinica_id)'

export function laudoEDaClinica(laudo: LaudoComVinculo, clinicaId: number, vetIds: number[]): boolean {
  const ag = (Array.isArray(laudo.agendamentos) ? laudo.agendamentos[0] : laudo.agendamentos) ?? null
  const donas = [ag?.clinica_id, ag?.comissao_clinica_id].filter(id => id != null).map(Number)
  if (donas.length > 0) return donas.includes(clinicaId)
  return laudo.veterinario_id != null && vetIds.includes(Number(laudo.veterinario_id))
}

/** A mesma regra como filtro `.or()` da tabela agendamentos. */
export function filtroAgendamentosDaClinica(clinicaId: number, vetIds: number[]): string {
  const partes = [`clinica_id.eq.${clinicaId}`, `comissao_clinica_id.eq.${clinicaId}`]
  if (vetIds.length > 0) {
    partes.push(`and(clinica_id.is.null,comissao_clinica_id.is.null,veterinario_id.in.(${vetIds.join(',')}))`)
  }
  return partes.join(',')
}
