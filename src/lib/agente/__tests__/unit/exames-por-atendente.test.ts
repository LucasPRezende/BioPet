import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { montarFamilia, montarExamesPorAtendente } from '@/lib/agente/exames-por-atendente'

// 11/11/2026: a IA disse que o PCR de Babesia "não consta na nossa tabela" — a
// BioPet faz (R$360), mas a rota de preços tirava o PCR da resposta. Teste
// rápido (30/10) já tinha dado o mesmo problema. Agora teste rápido, PCR e
// bioquímica saem no mesmo formato e valem a mesma regra.

describe('montarFamilia — formato comum de teste rápido, PCR e bioquímica', () => {
  it('exame com valor: pix e cartao_total', () => {
    expect(montarFamilia([{ nome: 'Babesia spp.', preco_pix: 360, preco_cartao: 380 }])).toEqual([
      { nome: 'Babesia spp.', valor_definido: true, pix: 360, cartao_total: 380 },
    ])
  })

  it('valor 0 ou vazio não vira "R$ 0": valor_definido=false (a equipe informa)', () => {
    expect(montarFamilia([{ nome: 'Leptospirose', preco_pix: 0, preco_cartao: 0 }])).toEqual([
      { nome: 'Leptospirose', valor_definido: false },
    ])
    expect(montarFamilia([{ nome: 'X', preco_pix: null, preco_cartao: null }])[0].valor_definido).toBe(false)
  })

  it('mantém o código quando existe (bioquímica)', () => {
    const [e] = montarFamilia([{ nome: 'Ureia', codigo: 'UR', preco_pix: 30, preco_cartao: 35 }])
    expect(e).toMatchObject({ nome: 'Ureia', codigo: 'UR', pix: 30, cartao_total: 35 })
  })

  it('sem preço no cartão, usa o do PIX', () => {
    expect(montarFamilia([{ nome: 'Y', preco_pix: 100, preco_cartao: null }])[0]).toMatchObject({ cartao_total: 100 })
  })
})

describe('montarExamesPorAtendente — os três blocos do consultar_precos', () => {
  const linhas = {
    testesRapidos: [{ nome: 'Combo FIV / FeLV', preco_pix: 160, preco_cartao: 170 }],
    pcr: [{ nome: 'Babesia spp.', preco_pix: 360, preco_cartao: 380 }],
    bioquimica: [{ nome: 'Ureia', codigo: 'UR', preco_pix: 30, preco_cartao: 35 }],
  }

  it('traz as três famílias, cada uma com a lista de exames', () => {
    const r = montarExamesPorAtendente(linhas)
    expect(r.testes_rapidos.exames[0].nome).toBe('Combo FIV / FeLV')
    expect(r.pcr.exames[0]).toMatchObject({ nome: 'Babesia spp.', pix: 360, cartao_total: 380 })
    expect(r.bioquimica.exames[0].nome).toBe('Ureia')
  })

  it('as três descrições dizem a mesma coisa: o atendente marca, a IA não agenda nem inventa prazo', () => {
    const r = montarExamesPorAtendente(linhas)
    for (const bloco of [r.testes_rapidos, r.pcr, r.bioquimica]) {
      expect(bloco.descricao).toMatch(/atendente/)
      expect(bloco.descricao).toMatch(/NÃO agenda/)
      expect(bloco.descricao).toMatch(/transferir_humano/)
      expect(bloco.descricao).toMatch(/não invente/)
    }
  })

  // Lista vazia por ERRO de consulta não pode virar "a BioPet não faz PCR".
  it('consulta que falhou NÃO vira lista vazia silenciosa: avisa a IA para não negar o exame', () => {
    const r = montarExamesPorAtendente({ ...linhas, pcr: [] }, { pcr: true })
    expect(r.pcr.consulta_falhou).toBe(true)
    expect(r.pcr.exames).toEqual([])
    expect(r.pcr.descricao).toMatch(/FALHOU/)
    expect(r.pcr.descricao).toMatch(/NÃO diga que a BioPet não faz/)
    // as outras famílias seguem normais
    expect(r.testes_rapidos.exames).toHaveLength(1)
    expect(r.bioquimica.exames).toHaveLength(1)
    expect((r.testes_rapidos as { consulta_falhou?: boolean }).consulta_falhou).toBeUndefined()
  })
})

// ---- A rota de verdade (banco falso) ---------------------------------------

type Erros = Record<string, boolean>
const estado: { erros: Erros } = { erros: {} }

vi.mock('@/lib/agent-auth', () => ({ verifyAgentOrSystemSession: async () => true }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (t: string) => {
      const dados: Record<string, unknown[]> = {
        comissoes_exame: [
          { tipo_exame: 'Ultrassom Abdominal Total', preco_pix_comercial: 180, preco_cartao_comercial: 200, preco_pix_fora_horario: 240, preco_cartao_fora_horario: 260, varia_por_horario: true, duracao_minutos: 30, observacao: null },
          { tipo_exame: 'PCR', preco_pix_comercial: 0, preco_cartao_comercial: null, preco_pix_fora_horario: null, preco_cartao_fora_horario: null, varia_por_horario: false, duracao_minutos: 15, observacao: 'configurar em Preços › PCR' },
        ],
        bioquimica_exames: [{ nome: 'Ureia', codigo: 'UR', preco_pix: 30, preco_cartao: 35 }],
        testes_rapidos: [{ nome: 'Combo FIV / FeLV', preco_pix: 160, preco_cartao: 170 }],
        exames_pcr: [
          { nome: 'Babesia spp.', codigo: 'PC07-0', preco_pix: 360, preco_cartao: 380 },
          { nome: 'Painel Novo', codigo: null, preco_pix: 0, preco_cartao: 0 },
        ],
      }
      const b: Record<string, unknown> = {}
      const excluir: [string, unknown][] = []
      for (const m of ['select', 'eq', 'order']) b[m] = () => b
      // neq de verdade: é ele que tira o agrupador "PCR" da lista de exames agendáveis.
      b.neq = (col: string, val: unknown) => { excluir.push([col, val]); return b }
      b.then = (res: (v: unknown) => void) => {
        const linhas = (dados[t] ?? []).filter(l => !excluir.some(([c, v]) => (l as Record<string, unknown>)[c] === v))
        res(estado.erros[t] ? { data: null, error: { message: 'falhou' } } : { data: linhas, error: null })
      }
      return b
    },
  },
}))

describe('GET /api/agente/precos — PCR e as outras famílias na mesma resposta', () => {
  beforeEach(() => { estado.erros = {} })

  const consultar = async () => {
    const { GET } = await import('@/app/api/agente/precos/route')
    return (await GET(new NextRequest('http://localhost/api/agente/precos'))).json()
  }

  it('PCR aparece com o valor do catálogo (Babesia R$360 pix / R$380 cartão)', async () => {
    const json = await consultar()
    const babesia = json.pcr.exames.find((e: { nome: string }) => e.nome === 'Babesia spp.')
    expect(babesia).toMatchObject({ valor_definido: true, pix: 360, cartao_total: 380, codigo: 'PC07-0' })
  })

  it('PCR sem valor cadastrado sai como valor_definido=false, não "R$ 0"', async () => {
    const json = await consultar()
    expect(json.pcr.exames.find((e: { nome: string }) => e.nome === 'Painel Novo')).toMatchObject({ valor_definido: false })
  })

  it('o agrupador "PCR" (comissoes_exame) continua fora da lista de exames agendáveis', async () => {
    const json = await consultar()
    const tipos = json.exames.map((e: { tipo: string }) => e.tipo)
    expect(tipos).toContain('Ultrassom Abdominal Total')
    expect(tipos).not.toContain('PCR')
  })

  it('teste rápido e bioquímica continuam na resposta', async () => {
    const json = await consultar()
    expect(json.testes_rapidos.exames[0].nome).toBe('Combo FIV / FeLV')
    expect(json.bioquimica.exames[0]).toMatchObject({ nome: 'Ureia', codigo: 'UR', pix: 30, cartao_total: 35 })
  })

  it('falha ao consultar o catálogo de PCR avisa a IA em vez de devolver lista vazia', async () => {
    estado.erros = { exames_pcr: true }
    const json = await consultar()
    expect(json.pcr.consulta_falhou).toBe(true)
    expect(json.pcr.exames).toEqual([])
    expect(json.testes_rapidos.exames).toHaveLength(1)
  })
})

describe('aviso de mais de um painel de carrapato', () => {
  const base = { testesRapidos: [], bioquimica: [] }
  const painel = (nome: string, preco_pix: number) => ({ nome, codigo: null, preco_pix, preco_cartao: preco_pix })

  it('com dois painéis, avisa para informar todos, com nome e valor', () => {
    const r = montarExamesPorAtendente({
      ...base,
      pcr: [painel('Babesia spp.', 360), painel('Doenças do Carrapato (4 agentes)', 420), painel('Painel Hemoparasitas Biopet', 500)],
    })
    const aviso = (r.pcr as { atencao?: string }).atencao!
    expect(aviso).toContain('Doenças do Carrapato (4 agentes) (R$ 420 no PIX)')
    expect(aviso).toContain('Painel Hemoparasitas Biopet (R$ 500 no PIX)')
    expect(aviso).not.toContain('Babesia spp.')
  })

  it('com um só painel (ou consulta que falhou) não há aviso', () => {
    const um = montarExamesPorAtendente({ ...base, pcr: [painel('Doenças do Carrapato (4 agentes)', 420)] })
    expect((um.pcr as { atencao?: string }).atencao).toBeUndefined()
    const falhou = montarExamesPorAtendente({ ...base, pcr: [] }, { pcr: true })
    expect((falhou.pcr as { atencao?: string }).atencao).toBeUndefined()
  })
})
