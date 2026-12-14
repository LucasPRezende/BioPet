import { NextRequest, NextResponse } from 'next/server'
import { parseSystemSession, SESSION_COOKIE_NAME } from '@/lib/system-auth'

// Desativada (migration v61): a baixa por seleção de exames foi substituída
// pelo Financeiro da clínica, onde cada pagamento tem comprovante e dá baixa
// automática nos exames mais antigos (/api/admin/financeiro-clinicas/lancamentos).
export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!cookie) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const session = await parseSystemSession(cookie)
  if (!session || session.role !== 'admin') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })

  return NextResponse.json(
    { error: 'Agora o pagamento é registrado no Financeiro da clínica, com comprovante.' },
    { status: 410 },
  )
}
