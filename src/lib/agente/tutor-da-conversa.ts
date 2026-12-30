/**
 * Quem é o tutor desta conversa, decidido pelo TELEFONE (injetado pelo servidor)
 * e nunca pelo tutor_id que a IA mandou. Antes, cadastrar_pet e agendar confiavam
 * no id do modelo: um id errado (chutado ou induzido pelo cliente) gravava pet e
 * agendamento no cadastro de outra pessoa.
 */
import { supabase } from '@/lib/supabase'
import { normalizeTelefone } from '@/lib/telefone'

export type TutorDaConversa =
  | { ok: true; tutorId: number }
  | { ok: false; status: number; corpo: Record<string, unknown> }

export async function resolverTutorDaConversa(telefone: unknown): Promise<TutorDaConversa> {
  const digits = String(telefone ?? '').replace(/\D/g, '')
  if (!digits) {
    return { ok: false, status: 400, corpo: { error: '"telefone" é obrigatório.' } }
  }
  const telNorm = normalizeTelefone(digits)

  // Mesma busca de identificar_tutor (/api/agente/contexto), para os dois
  // enxergarem sempre o mesmo cadastro.
  const { data, error } = await supabase
    .from('tutores')
    .select('id')
    .or(`telefone.eq.${telNorm},telefone.eq.${digits}`)
    .maybeSingle()

  if (error) {
    return {
      ok: false, status: 500,
      corpo: { erro: true, mensagem: 'Falha ao consultar tutor. Tente novamente em instantes.' },
    }
  }
  if (!data) {
    return {
      ok: false, status: 422,
      corpo: { error: 'Este cliente ainda não tem cadastro. Chame cadastrar_tutor, espere o resultado e tente de novo.' },
    }
  }
  return { ok: true, tutorId: Number(data.id) }
}
