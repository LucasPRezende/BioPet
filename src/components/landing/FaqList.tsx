import type { BiopetFaqItem } from '@/lib/biopet-info'

export function FaqList({
  items,
  dark = false,
}: {
  items: BiopetFaqItem[]
  dark?: boolean
}) {
  return (
    <div className="space-y-3">
      {items.map((item, idx) => (
        <details
          key={item.question}
          open={idx === 0}
          className={`group rounded-2xl border overflow-hidden transition ${
            dark
              ? 'bg-white/5 border-white/15 text-white'
              : 'bg-white border-slate-200 text-[#19202d] shadow-sm'
          }`}
        >
          <summary className="list-none cursor-pointer px-5 py-4 flex items-center justify-between gap-4 select-none">
            <span className="text-sm sm:text-base font-bold leading-snug">{item.question}</span>
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-sm font-bold bg-[#c4a35a]/15 text-[#8a6e36] group-open:bg-[#c4a35a] group-open:text-[#19202d] transition"
            >
              <span className="group-open:hidden">+</span>
              <span className="hidden group-open:inline">−</span>
            </span>
          </summary>
          <div
            className={`px-5 pb-4 text-sm leading-relaxed ${
              dark ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            {item.answer}
          </div>
        </details>
      ))}
    </div>
  )
}
