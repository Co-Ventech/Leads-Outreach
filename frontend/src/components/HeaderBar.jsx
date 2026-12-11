import React from 'react';
import {
  Bell,
  Upload,
  Plus,
  LogOut,
  Sun,
  Moon,
  Download,
} from 'lucide-react';

export function HeaderBar({
  companiesCount,
  unreadNotifications = 0,
  onOpenNotifications,
  onOpenImport,
  onExport,
  onOpenNewCompany,
  onLogout,
  theme = 'dark',
  onToggleTheme,
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-medium tracking-tight text-zinc-100">
              Co-Ventech lead intelligence & outreach
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            Human-in-the-loop pipeline drafting · automatic LSA cadence · personal SMS guard
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 p-2 text-zinc-300 transition hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
            title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          >
            {theme === 'light' ? (
              <Moon className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <Sun className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenNewCompany}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            Add lead
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            className="flex items-center gap-1.5 rounded-md border border-zinc-300 bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
            Import leads
          </button>

          <button
            type="button"
            onClick={onExport}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            Export CSV
          </button>

          <button
            type="button"
            onClick={onOpenNotifications}
            className="relative flex items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 p-2 text-zinc-300 transition hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
            title="Reply notifications"
          >
            <Bell className="h-4 w-4" strokeWidth={1.5} />
            {unreadNotifications > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-teal-400 px-1 text-[10px] font-semibold text-zinc-950">
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </button>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center gap-1.5 rounded-xl border border-white/5 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-700"
              title="Log out"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
