import { NextRequest, NextResponse } from 'next/server'
import { exigirAdmin } from '../_auth'
import { carregarResumoClinicas, hojeBrasilia } from '@/lib/financeiro-clinicas/dados'

export const dynamic = 'force-dynamic'

// GET — saldo de cada conta por clínica (só clínicas com algum valor,
// lançamento ou contrato de aluguel).
export async function GET(request: NextRequest) {
  const auth = await exigirAdmin(request)
  if (!auth.ok) return auth.resposta

  const hoje = hojeBrasilia()
  try {
    const clinicas = await carregarResumoClinicas(hoje)
    return NextResponse.json({ hoje, clinicas })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro ao carregar.' }, { status: 500 })
  }
}
