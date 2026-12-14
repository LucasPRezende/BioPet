/**
 * Pedido de HOJE que chega ao atendente com um horário que já passou.
 *
 * Caso 10/11/2026 (Raiane/Chloe): a IA consultou a agenda às 15h26, a cliente
 * levou uma hora para fechar e às 16h36 a IA escalou "hoje às 16h30" — horário
 * que já tinha passado. A cliente foi à clínica e não havia nada marcado.
 * A regra de prompt "confira a hora atual" não bastou, então o resultado de
 * transferir_humano avisa o modelo quando o resumo cita um horário de hoje que
 * já ficou para trás.
 */

/** Hora e minuto de agora no fuso de Brasília. */
function horaBrasilia(agora: Date): { h: number; m: number; dia: string } {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(agora)
  const pega = (t: string) => partes.find((p) => p.type === t)?.value ?? '00'
  return { h: Number(pega('hour')), m: Number(pega('minute')), dia: `${pega('day')}/${pega('month')}` }
}

export interface HorarioPassado {
  /** Horário citado no resumo, como "16h30". */
  horario: string
  /** Hora de agora, como "16:36". */
  agora: string
}

/**
 * Se o texto fala de HOJE ("hoje" ou a data de hoje) e cita um horário (16h30,
 * 16:30, 9h) que já começou, devolve esse horário. Senão, null.
 */
export function horarioDeHojeJaPassou(texto: unknown, agora: Date): HorarioPassado | null {
  if (typeof texto !== 'string' || !texto.trim()) return null
  const { h, m, dia } = horaBrasilia(agora)
  const t = texto.toLowerCase()
  if (!t.includes('hoje') && !t.includes(dia)) return null

  const agoraMin = h * 60 + m
  const padrao = /\b([01]?\d|2[0-3])\s*(?:h|:)\s*([0-5]\d)?(?!\d)/g
  let achado: RegExpExecArray | null
  while ((achado = padrao.exec(t)) !== null) {
    const hh = Number(achado[1])
    const mm = achado[2] ? Number(achado[2]) : 0
    if (hh * 60 + mm < agoraMin) {
      return {
        horario: `${hh}h${achado[2] ?? ''}`,
        agora: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      }
    }
  }
  return null
}

export function avisoHorarioPassado(p: HorarioPassado): string {
  return (
    `ATENÇÃO: o resumo cita o horário de hoje ${p.horario}, mas agora são ${p.agora} — esse horário JÁ PASSOU. ` +
    `Se era o horário que o cliente pediu, NÃO diga a ele que o pedido é para ${p.horario}: avise que esse horário passou, ` +
    `chame horarios_livres de hoje para ver o que ainda está livre e diga que a equipe vai confirmar o próximo horário disponível. ` +
    `Peça que ele AGUARDE a confirmação da equipe antes de sair de casa.`
  )
}
