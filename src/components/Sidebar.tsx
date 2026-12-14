'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'

interface User { nome: string; role: string }

interface Props {
  isOpen:  boolean
  onClose: () => void
}

interface NavItem {
  icon:       string
  label:      string
  href:       string
  badge?:     boolean
  adminOnly?: boolean
  /** Só fica ativo na rota exata (não nas filhas). */
  exato?:     boolean
}

/** Item que abre e fecha uma lista de subitens (ex.: Referências). */
interface NavSubmenu {
  icon:     string
  label:    string
  /** Chave do estado aberto/fechado guardado no navegador. */
  chave:    string
  children: NavItem[]
}

interface NavGroup {
  title:      string
  adminOnly?: boolean
  items:      (NavItem | NavSubmenu)[]
}

const ehSubmenu = (i: NavItem | NavSubmenu): i is NavSubmenu => 'children' in i

const NAV: NavGroup[] = [
  {
    title: 'ATENDIMENTO',
    items: [
      { icon: '📅', label: 'Agenda',    href: '/admin/agenda'    },
      { icon: '🔄', label: 'Revisões',  href: '/admin/revisoes'  },
      { icon: '🧾', label: 'Orçamento', href: '/admin/orcamento' },
      { icon: '🐾', label: 'Resp. Legais', href: '/admin/tutores' },
    ],
  },
  {
    title: 'LAUDOS',
    items: [
      { icon: '📋', label: 'Laudos',       href: '/admin/laudos'                   },
      { icon: '🧪', label: 'Bioquímica',  href: '/admin/novo-bioquimica'          },
      { icon: '🩸', label: 'Hemograma',   href: '/admin/novo-hemograma'           },
      { icon: '💉', label: 'Teste Rápido', href: '/admin/novo-teste-rapido'       },
      { icon: '🧬', label: 'PCR',          href: '/admin/novo-pcr'                 },
      { icon: '🧫', label: 'Urinálise',    href: '/admin/novo-urinalise'           },
      {
        icon: '📊', label: 'Referências', chave: 'referencias',
        children: [
          { icon: '🧪', label: 'Bioquímica', href: '/admin/bioquimica/referencias' },
          { icon: '🩸', label: 'Hemograma',  href: '/admin/hemograma/referencias'  },
          { icon: '🧫', label: 'Urinálise',  href: '/admin/urinalise/referencias'  },
        ],
      },
    ],
  },
  {
    title: 'FINANCEIRO',
    items: [
      { icon: '📊', label: 'Dashboard',  href: '/admin/dashboard', adminOnly: true },
      { icon: '💰', label: 'Preços',     href: '/admin/comissoes', adminOnly: true },
      { icon: '📦', label: 'Estoque',    href: '/admin/estoque',   adminOnly: true },
      { icon: '🩸', label: 'Extrações',  href: '/admin/extracoes'  },
      { icon: '💸', label: 'Pagamentos', href: '/admin/pagamentos-comissao', adminOnly: true },
      { icon: '💼', label: 'Financeiro das clínicas', href: '/admin/financeiro-clinicas', adminOnly: true },
      {
        icon: '🏛️', label: 'Labs Parceiros', chave: 'labs',
        children: [
          { icon: '📚', label: 'Catálogo',   href: '/admin/labs',            adminOnly: true, exato: true },
          { icon: '📨', label: 'Pedidos',    href: '/admin/labs/pedidos',    adminOnly: true },
          { icon: '🧾', label: 'Faturas',    href: '/admin/labs/faturas',    adminOnly: true },
          { icon: '🏦', label: 'Pagar labs', href: '/admin/labs/pagar',      adminOnly: true },
          { icon: '📈', label: 'Lucro',      href: '/admin/labs/financeiro', adminOnly: true },
        ],
      },
    ],
  },
  {
    title: 'CONFIGURAÇÕES',
    adminOnly: true,
    items: [
      { icon: '👥', label: 'Usuários',      href: '/admin/usuarios',               adminOnly: true },
      { icon: '🔔', label: 'Notificações',  href: '/admin/notificacoes',           badge: true     },
      { icon: '🤖', label: 'Agente',        href: '/admin/configuracoes/agente',   adminOnly: true },
      { icon: '📅', label: 'Feriados',      href: '/admin/configuracoes/feriados', adminOnly: true },
      { icon: '🩺', label: 'Veterinários',  href: '/admin/veterinarios',           adminOnly: true },
      { icon: '🏥', label: 'Clínicas',      href: '/admin/clinicas',               adminOnly: true },
    ],
  },
]

export default function Sidebar({ isOpen, onClose }: Props) {
  const pathname = usePathname()
  const router   = useRouter()
  const [user,   setUser]   = useState<User | null>(null)
  const [unread, setUnread] = useState(0)
  const [abertos, setAbertos] = useState<Record<string, boolean>>({})

  // Submenus abertos ficam lembrados neste navegador
  useEffect(() => {
    try { setAbertos(JSON.parse(localStorage.getItem('sidebar_submenus') ?? '{}')) } catch {}
  }, [])

  function alternar(chave: string, aberto: boolean) {
    setAbertos(prev => {
      const next = { ...prev, [chave]: !aberto }
      try { localStorage.setItem('sidebar_submenus', JSON.stringify(next)) } catch {}
      return next
    })
  }

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setUser(d) })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (user?.role !== 'admin') return
    let active = true
    function loadUnread() {
      fetch('/api/admin/notificacoes')
        .then(r => r.ok ? r.json() : { nao_visualizadas: 0, agendamentos_novos: 0 })
        .then(d => { if (active) setUnread((d.nao_visualizadas ?? 0) + (d.agendamentos_novos ?? 0)) })
        .catch(() => {})
    }
    loadUnread()
    const interval = setInterval(loadUnread, 20_000)
    return () => { active = false; clearInterval(interval) }
  }, [pathname, user?.role])

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    router.push('/login')
  }

  function isActive(href: string, exato = false) {
    return pathname === href || (!exato && pathname.startsWith(href + '/'))
  }

  const isAdmin = user?.role === 'admin'

  const link = (item: NavItem) => {
    const active = isActive(item.href, item.exato)
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onClose}
        className={[
          'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150',
          active
            ? 'bg-white/15 text-white border-l-2 border-[#c4a35a] pl-[10px]'
            : 'text-white/65 hover:bg-white/10 hover:text-white',
        ].join(' ')}
      >
        <span className="text-[15px] w-5 text-center shrink-0">{item.icon}</span>
        <span className="flex-1 truncate">{item.label}</span>
        {item.badge && unread > 0 && (
          <span className="bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-1 shrink-0">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Link>
    )
  }


  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar panel */}
      <aside
        className={[
          'fixed inset-y-0 left-0 z-40 w-60 flex flex-col bg-[#19202d] overflow-hidden',
          'transition-transform duration-300 ease-in-out',
          'lg:relative lg:z-auto lg:translate-x-0 lg:shrink-0',
          isOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        {/* Gold stripe */}
        <div className="h-1 bg-gold-stripe shrink-0" />

        {/* Logo */}
        <Link
          href={isAdmin ? '/admin/dashboard' : '/admin/laudos'}
          onClick={onClose}
          className="flex items-center gap-3 px-4 py-3 border-b border-white/10 hover:bg-white/5 transition shrink-0"
        >
          <div className="relative w-9 h-9 shrink-0">
            <Image src="/logo.png" alt="BioPet" fill className="object-contain" />
          </div>
          <div>
            <p className="text-white font-bold text-base leading-tight">BioPet</p>
            <p className="text-[#c4a35a] text-[10px] uppercase tracking-wide leading-tight">
              Medicina Veterinária
            </p>
          </div>
        </Link>

        {/* User info */}
        {user && (
          <div className="px-3 pt-2.5 pb-1 shrink-0">
            <div className="bg-white/8 rounded-lg px-3 py-2 border border-white/10">
              <p className="text-white text-sm font-semibold truncate leading-tight">{user.nome}</p>
              <p className="text-[#c4a35a] text-[11px] mt-0.5">
                {user.role === 'admin' ? 'Administrador' : user.role === 'vet' ? 'Veterinário' : 'Usuário'}
              </p>
            </div>
          </div>
        )}

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto py-1.5 px-2 space-y-0.5 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/20 hover:[&::-webkit-scrollbar-thumb]:bg-[#c4a35a]/60 [scrollbar-width:thin] [scrollbar-color:rgba(196,163,90,0.3)_transparent]">
          {NAV.map(group => {
            if (group.adminOnly && !isAdmin) return null
            const items = group.items.filter(i => ehSubmenu(i) || !i.adminOnly || isAdmin)
            if (!items.length) return null

            return (
              <div key={group.title} className="mb-1">
                <p className="text-[10px] font-bold text-white/30 uppercase tracking-widest px-3 py-1.5">
                  {group.title}
                </p>
                {items.map(item => {
                  if (ehSubmenu(item)) {
                    const filhos = item.children.filter(c => !c.adminOnly || isAdmin)
                    if (!filhos.length) return null
                    const dentro = filhos.some(c => isActive(c.href, c.exato))
                    // Aberto se a pessoa abriu, ou se está numa das telas dele
                    const aberto = abertos[item.chave] ?? dentro
                    return (
                      <div key={item.chave}>
                        <button
                          type="button"
                          onClick={() => alternar(item.chave, aberto)}
                          aria-expanded={aberto}
                          className={[
                            'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 text-left',
                            dentro && !aberto ? 'bg-white/15 text-white' : 'text-white/65 hover:bg-white/10 hover:text-white',
                          ].join(' ')}
                        >
                          <span className="text-[15px] w-5 text-center shrink-0">{item.icon}</span>
                          <span className="flex-1 truncate">{item.label}</span>
                          <span className={`text-[10px] text-white/40 transition-transform duration-150 ${aberto ? 'rotate-90' : ''}`}>▶</span>
                        </button>
                        {aberto && (
                          <div className="ml-5 pl-2 border-l border-white/10 space-y-0.5 mt-0.5">
                            {filhos.map(link)}
                          </div>
                        )}
                      </div>
                    )
                  }
                  return link(item)
                })}
              </div>
            )
          })}
        </nav>

        {/* CTA Novo Laudo */}
        <div className="px-3 py-2 shrink-0">
          <Link
            href="/admin/novo"
            onClick={onClose}
            className="flex items-center justify-center gap-2 w-full bg-[#c4a35a] hover:bg-[#a88a47] text-white font-bold py-2 rounded-lg text-sm transition"
          >
            + Novo Laudo
          </Link>
        </div>

        {/* Logout */}
        <div className="px-3 py-2.5 border-t border-white/10 shrink-0">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-white/50 hover:text-white hover:bg-white/10 text-sm transition text-left"
          >
            <span className="text-base">→</span>
            <span>Sair</span>
          </button>
        </div>
      </aside>
    </>
  )
}
