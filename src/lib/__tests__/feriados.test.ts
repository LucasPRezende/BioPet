import { describe, it, expect } from 'vitest'
import {
  calcularPascoa,
  gerarFeriadosPorAno,
  isHorarioEspecial,
  motivoHorarioEspecial,
  horasUteisDesde,
} from '@/lib/feriados'

// Regras 3.2–3.6 de docs/REGRAS_DE_NEGOCIO.md
// Calendário de referência: 2026-10-19 é segunda, 2026-10-17 sábado, 2026-10-18 domingo.

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('calcularPascoa', () => {
  it.each([
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2049, '2049-04-18'], // exceção do algoritmo de Gauss (d=28, e=6)
  ])('Páscoa de %i é %s', (ano, esperado) => {
    expect(iso(calcularPascoa(ano))).toBe(esperado)
  })
})

describe('gerarFeriadosPorAno', () => {
  const f2026 = gerarFeriadosPorAno(2026)
  const datas = f2026.map(f => f.data)

  it('inclui os móveis calculados pela Páscoa', () => {
    expect(datas).toContain('2026-02-16') // segunda de Carnaval
    expect(datas).toContain('2026-02-17') // terça de Carnaval
    expect(datas).toContain('2026-04-03') // Sexta-feira Santa
    expect(datas).toContain('2026-06-04') // Corpus Christi
  })

  it('inclui os feriados de Volta Redonda e do RJ', () => {
    expect(datas).toContain('2026-04-23') // São Jorge
    expect(datas).toContain('2026-06-13') // Santo Antônio
    expect(datas).toContain('2026-07-17') // aniversário da cidade
  })

  it('inclui os nacionais fixos, inclusive Consciência Negra', () => {
    for (const d of ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']) {
      expect(datas).toContain(`2026-${d}`)
    }
  })

  it('não repete datas', () => {
    expect(new Set(datas).size).toBe(datas.length)
  })
})

describe('isHorarioEspecial', () => {
  const seg = '2026-10-19'

  it('dentro do comercial em dia útil não é especial', () => {
    expect(isHorarioEspecial('09:00', 30, seg, [])).toBe(false)
  })

  it('começar antes da abertura é especial', () => {
    expect(isHorarioEspecial('07:30', 30, seg, [])).toBe(true)
  })

  it('terminar depois do fechamento é especial (conta a duração)', () => {
    expect(isHorarioEspecial('16:30', 30, seg, [])).toBe(false) // termina 17:00 em ponto
    expect(isHorarioEspecial('16:30', 45, seg, [])).toBe(true)  // termina 17:15
  })

  it('sábado, domingo e feriado são especiais o dia inteiro', () => {
    expect(isHorarioEspecial('10:00', 30, '2026-10-17', [])).toBe(true)
    expect(isHorarioEspecial('10:00', 30, '2026-10-18', [])).toBe(true)
    expect(isHorarioEspecial('10:00', 30, seg, [seg])).toBe(true)
  })

  it('encaixe sem hora: só o dia decide', () => {
    expect(isHorarioEspecial('', 30, seg, [])).toBe(false)
    expect(isHorarioEspecial('', 30, '2026-10-17', [])).toBe(true)
  })

  it('respeita o horário comercial configurado', () => {
    expect(isHorarioEspecial('07:30', 30, seg, [], '18:00', '07:00')).toBe(false)
    expect(isHorarioEspecial('17:30', 30, seg, [], '18:00', '07:00')).toBe(false)
    expect(isHorarioEspecial('17:45', 30, seg, [], '18:00', '07:00')).toBe(true)
  })
})

describe('motivoHorarioEspecial', () => {
  it('diz por que o horário é especial, com feriado tendo prioridade', () => {
    expect(motivoHorarioEspecial('10:00', 30, '2026-10-17', ['2026-10-17'])).toBe('feriado')
    expect(motivoHorarioEspecial('10:00', 30, '2026-10-17', [])).toBe('fimdesemana')
    expect(motivoHorarioEspecial('07:00', 30, '2026-10-19', [])).toBe('antes')
    expect(motivoHorarioEspecial('16:50', 30, '2026-10-19', [])).toBe('depois')
    expect(motivoHorarioEspecial('10:00', 30, '2026-10-19', [])).toBeNull()
  })
})

describe('horasUteisDesde', () => {
  it('conta 24h por dia útil', () => {
    const inicio = new Date(2026, 9, 19, 12, 0).toISOString() // seg 12h
    expect(horasUteisDesde(inicio, new Date(2026, 9, 21, 12, 0), [])).toBe(48)
  })

  it('pausa no fim de semana', () => {
    const inicio = new Date(2026, 9, 16, 12, 0).toISOString() // sex 12h
    expect(horasUteisDesde(inicio, new Date(2026, 9, 19, 12, 0), [])).toBe(24) // 12h de sex + 12h de seg
  })

  it('pausa no feriado', () => {
    const inicio = new Date(2026, 9, 16, 12, 0).toISOString()
    expect(horasUteisDesde(inicio, new Date(2026, 9, 19, 12, 0), ['2026-10-19'])).toBe(12)
  })

  it('agora antes do início dá 0', () => {
    const inicio = new Date(2026, 9, 19, 12, 0).toISOString()
    expect(horasUteisDesde(inicio, new Date(2026, 9, 19, 11, 0), [])).toBe(0)
  })
})
