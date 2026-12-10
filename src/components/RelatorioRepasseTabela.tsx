// Peças de layout do relatório de repasse às clínicas (tela e "Imprimir / Salvar PDF").
//
// Ficam fora da página para o teste (src/lib/__tests__/relatorio-repasse-pdf.test.ts)
// conseguir renderizar e conferir a regra que importa no PDF: o valor nunca pode
// ser empurrado para fora da folha A4. Antes, todas as células eram nowrap; um
// exame com nome comprido alargava a tabela além da folha e o contêiner com
// overflow-hidden cortava as colunas Valor/Status.

// Texto livre (pet, tutor, exame) quebra linha, até dentro de palavra comprida,
// e assim nunca alarga a tabela além da folha.
export const CELULA_TEXTO = 'whitespace-normal [overflow-wrap:anywhere]'
// Data, valor e status ficam inteiros na mesma linha: valor partido no meio
// ("R$ 1.2" / "34,56") é tão ruim quanto valor cortado.
export const CELULA_FIXA = 'whitespace-nowrap'

export interface LinhaRelatorio {
  id:      number
  data:    string
  pet:     string
  tutor:   string
  exame:   string
  valor:   string
  status:  string
  // Classes de cor do selo de status.
  statusClasse: string
}

export function TabelaRelatorio({ colunaValor, linhas }: { colunaValor: string; linhas: LinhaRelatorio[] }) {
  return (
    <div className="overflow-x-auto print:overflow-visible border border-t-0 rounded-b-lg">
      <table className="w-full text-sm print:text-xs">
        <thead>
          <tr className="border-b bg-gray-50 text-xs text-gray-400 uppercase">
            <th className={`text-left py-2 px-2 font-bold ${CELULA_FIXA}`}>Data</th>
            <th className="text-left py-2 px-2 font-bold">Pet</th>
            <th className="text-left py-2 px-2 font-bold">Tutor</th>
            <th className="text-left py-2 px-2 font-bold">Exame</th>
            <th className={`text-right py-2 px-2 font-bold ${CELULA_FIXA}`}>{colunaValor}</th>
            <th className={`text-right py-2 px-2 font-bold ${CELULA_FIXA}`}>Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {linhas.map(l => (
            <tr key={l.id} className="break-inside-avoid">
              <td data-col="data" className={`py-2 px-2 text-gray-500 align-top ${CELULA_FIXA}`}>{l.data}</td>
              <td data-col="pet" className={`py-2 px-2 font-semibold text-[#19202d] align-top ${CELULA_TEXTO}`}>{l.pet}</td>
              <td data-col="tutor" className={`py-2 px-2 text-gray-600 align-top ${CELULA_TEXTO}`}>{l.tutor}</td>
              <td data-col="exame" className={`py-2 px-2 text-gray-600 align-top ${CELULA_TEXTO}`}>{l.exame}</td>
              <td data-col="valor" className={`py-2 px-2 text-right text-gray-700 tabular-nums align-top ${CELULA_FIXA}`}>{l.valor}</td>
              <td data-col="status" className={`py-2 px-2 text-right align-top ${CELULA_FIXA}`}>
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${CELULA_FIXA} ${l.statusClasse}`}>
                  {l.status}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const TONS = {
  gray:   { caixa: 'bg-gray-50 border',                      rotulo: 'text-gray-400',   valor: 'text-[#19202d]' },
  green:  { caixa: 'bg-green-50 border border-green-200',    rotulo: 'text-green-600',  valor: 'text-green-700' },
  indigo: { caixa: 'bg-indigo-50 border border-indigo-200',  rotulo: 'text-indigo-600', valor: 'text-indigo-700' },
  amber:  { caixa: 'bg-amber-50 border border-amber-200',    rotulo: 'text-amber-600',  valor: 'text-amber-700' },
} as const

// Card de total. Na folha A4 cada um dos 4 cards tem ~150px; um valor como
// "R$ 12.345,67" em text-xl não cabia e vazava/era cortado. A fonte é menor na
// impressão e, em último caso, o valor quebra em vez de sair do card.
export function CardTotal({ rotulo, valor, tom }: { rotulo: string; valor: string; tom: keyof typeof TONS }) {
  const t = TONS[tom]
  return (
    <div className={`min-w-0 rounded-lg p-3 ${t.caixa}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wide mb-1 ${t.rotulo}`}>{rotulo}</p>
      <p data-valor className={`text-lg print:text-base font-bold tabular-nums leading-tight [overflow-wrap:anywhere] ${t.valor}`}>{valor}</p>
    </div>
  )
}
