import React, { useState } from 'react';
import {
  Activity,
  Users,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Megaphone,
  FlaskConical,
} from 'lucide-react';
import { Logo } from './Logo.jsx';

const NAV_ITEMS = [
  { id: 'lsa', label: 'LSA leads', icon: Megaphone },
  { id: 'all', label: 'All leads', icon: Users },
  { id: 'experiments', label: 'A/B/C Tests', icon: FlaskConical },
  { id: 'health', label: 'Health', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function SidebarNav({ activeItem = 'pipeline', onNavigate, pipCount = 0 }) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 transition-all duration-200 md:flex ${
        collapsed ? 'w-20' : 'w-60'
      }`}
    >
      <div className={`flex items-center border-b border-zinc-800 py-4 ${collapsed ? 'justify-center px-2' : 'gap-3 px-4'}`}>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 p-1.5">
          <Logo className="h-7 w-7" />
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-sm font-medium tracking-tight text-zinc-100">Co-Ventech</div>
            <div className="truncate text-[11px] text-zinc-500">Outreach</div>
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4 text-xs">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeItem === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              title={collapsed ? item.label : undefined}
              className={`relative flex w-full items-center rounded-md border py-2 text-left text-xs font-medium transition ${
                collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
              } ${
                active
                  ? 'border-zinc-700 border-l-2 border-l-teal-400 bg-zinc-900 text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:border-zinc-800 hover:bg-zinc-900/70 hover:text-zinc-200'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-zinc-100' : 'text-zinc-500'}`} strokeWidth={1.5} />
              {!collapsed && <span className="flex-1">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className={`border-t border-white/5 p-3 ${collapsed ? 'flex justify-center' : ''}`}>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={`flex items-center rounded-lg py-2 text-[11px] text-slate-500 transition hover:bg-slate-900 hover:text-slate-300 ${
            collapsed ? 'justify-center px-2' : 'w-full gap-2 px-3'
          }`}
        >
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          {!collapsed && <span>Collapse sidebar</span>}
        </button>
       
      </div>
    </aside>
  );
}
