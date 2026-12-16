import { useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  Activity,
  BookOpenCheck,
  Bot,
  Gauge,
  Map as MapIcon,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
} from 'lucide-react'
import { cn } from '../lib/format'
import { useSystemStatus } from '../hooks/queries'
import { useTheme } from '../hooks/useTheme'
import { Button } from './ui/button'
import { Dot } from './ui/primitives'

export const NAV = [
  { to: '/', label: 'Command Center', icon: Gauge },
  { to: '/fleet', label: 'Fleet Intelligence', icon: MapIcon },
  { to: '/copilot', label: 'AI Copilot', icon: Bot },
  { to: '/incidents', label: 'Risk & Incidents', icon: ShieldAlert },
  { to: '/compliance', label: 'Compliance Intelligence', icon: BookOpenCheck },
  { to: '/activity', label: 'Agent Activity', icon: Activity },
  { to: '/settings', label: 'Settings & System Health', icon: SlidersHorizontal },
] as const

function ConnectionStrip() {
  const { data, isError, isLoading } = useSystemStatus()
  const items = [
    { key: 'sql_server', label: 'SQL' },
    { key: 'pinecone', label: 'Pinecone' },
    { key: 'llm', label: data?.llm_provider ? data.llm_provider.charAt(0) + data.llm_provider.slice(1).toLowerCase() : 'LLM' },
  ]
  if (isError) {
    return (
      <NavLink to="/settings" className="flex items-center gap-1.5 text-xs text-crit">
        <Dot tone="crit" /> API unreachable
      </NavLink>
    )
  }
  return (
    <NavLink to="/settings" className="flex items-center gap-3 text-xs text-ink-2 hover:text-ink" aria-label="Connection status">
      {items.map((it) => {
        const c = data?.components.find((x) => x.name === it.key)
        const tone = isLoading || !c ? 'muted' : c.status === 'ok' ? 'ok' : c.status === 'not_configured' ? 'warn' : 'crit'
        return (
          <span key={it.key} className="flex items-center gap-1.5" title={c?.detail ?? undefined}>
            <Dot tone={tone} />
            {it.label}
          </span>
        )
      })}
    </NavLink>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem('ccl-rail')
    return saved ? saved === 'collapsed' : window.innerWidth < 1024
  })
  const { theme, toggle } = useTheme()
  const location = useLocation()
  const current = NAV.find((n) => (n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to)))

  const setRail = (v: boolean) => {
    setCollapsed(v)
    localStorage.setItem('ccl-rail', v ? 'collapsed' : 'open')
  }

  return (
    <div className="flex h-full min-h-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-ink">
        Skip to content
      </a>
      <nav
        aria-label="Primary"
        className={cn(
          'flex shrink-0 flex-col border-r border-seam bg-panel transition-[width] duration-200 ease-out',
          collapsed ? 'w-14' : 'w-[232px]',
        )}
      >
        <div className={cn('flex h-12 items-center gap-2.5 border-b border-seam', collapsed ? 'justify-center' : 'px-3.5')}>
          <svg viewBox="0 0 32 32" className="size-6 shrink-0" aria-hidden>
            <rect x="4" y="8" width="24" height="16" fill="none" stroke="var(--c-accent)" strokeWidth="2" />
            <path d="M9 8v16M14 8v16M19 8v16M24 8v16" stroke="var(--c-text)" strokeWidth="1" />
          </svg>
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[0.8125rem] font-semibold tracking-wide">Cold-Chain Logistics</div>
              <div className="truncate text-2xs text-ink-3">Dispatch command center</div>
            </div>
          )}
        </div>
        <ul className="flex-1 space-y-px py-2">
          {NAV.map(({ to, label, icon: Icon }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={to === '/'}
                title={collapsed ? label : undefined}
                className={({ isActive }) =>
                  cn(
                    'relative flex h-9 items-center gap-3 text-[0.8125rem] transition-colors duration-150',
                    collapsed ? 'justify-center' : 'px-3.5',
                    isActive ? 'bg-accent-soft text-ink font-medium' : 'text-ink-2 hover:bg-hover hover:text-ink',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
                    <Icon className={cn('size-4 shrink-0', isActive && 'text-accent')} />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className={cn('flex border-t border-seam p-2', collapsed ? 'flex-col items-center gap-1' : 'items-center gap-1')}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggle}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          >
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={collapsed ? '' : 'ml-auto'}
            onClick={() => setRail(!collapsed)}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-4 border-b border-seam bg-panel px-4">
          <h1 className="min-w-0 truncate text-[0.95rem] font-semibold">{current?.label ?? 'Cold-Chain Logistics'}</h1>
          <div className="ml-auto shrink-0">
            <ConnectionStrip />
          </div>
        </header>
        <main id="main" className="min-h-0 flex-1 overflow-auto">
          {children}
        </main>
      </div>
    </div>
  )
}
