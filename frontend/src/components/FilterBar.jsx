import React from 'react';
import { Search, X, Kanban, Table2, RefreshCw } from 'lucide-react';

const REGIONS = [
  { id: 'ALL', label: 'All Regions' },
  { id: 'UAE', label: 'UAE' },
  { id: 'KSA', label: 'KSA' },
  { id: 'MENA_OTHER', label: 'MENA Other' },
  { id: 'US', label: 'US' },
  { id: 'PAKISTAN', label: 'Pakistan' },
  { id: 'UNCLASSIFIED', label: 'Unclassified' },
];

const STAGES = [
  { id: 'ALL', label: 'All stages' },
  { id: 'PIP_MISSING', label: 'PIP · Missing data' },
  { id: 'PIP_GENERAL', label: 'PIP · General reach' },
  { id: 'PIP', label: 'All PIP' },
  { id: 'NEW_LEADS', label: 'New leads' },
  { id: 'TARGETED', label: 'Targeted' },
  { id: 'FOLLOW_UP', label: 'Follow-up' },
  { id: 'CLOSED', label: 'Closed' },
];

const selectClass =
  'rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none';

export function FilterBar({
  filters,
  setFilters,
  sectors,
  viewMode,
  setViewMode,
  onRefresh,
  loading,
}) {
  const hasActiveFilter =
    filters.region !== 'ALL' ||
    filters.stage !== 'ALL' ||
    filters.sector !== 'ALL' ||
    Boolean(filters.q);

  const clearFilters = () => {
    setFilters({ region: 'ALL', sector: 'ALL', stage: 'ALL', q: '' });
  };

  return (
    <div className="border-b border-zinc-800 bg-zinc-950 px-6 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-zinc-500" strokeWidth={1.5} />
          <input
            type="text"
            value={filters.q}
            onChange={(event) =>
              setFilters((current) => ({ ...current, q: event.target.value }))
            }
            placeholder="Search"
            className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1.5 pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
          />
        </div>

        <select
          value={filters.region}
          onChange={(event) =>
            setFilters((current) => ({ ...current, region: event.target.value }))
          }
          className={selectClass}
        >
          {REGIONS.map((region) => (
            <option key={region.id} value={region.id}>
              {region.label}
            </option>
          ))}
        </select>

        <select
          value={filters.stage || 'ALL'}
          onChange={(event) =>
            setFilters((current) => ({ ...current, stage: event.target.value }))
          }
          className={selectClass}
        >
          {STAGES.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.label}
            </option>
          ))}
        </select>

        <select
          value={filters.sector}
          onChange={(event) =>
            setFilters((current) => ({ ...current, sector: event.target.value }))
          }
          className={selectClass}
        >
          <option value="ALL">All Sectors</option>
          {sectors.map((sector) => (
            <option key={sector} value={sector}>
              {sector}
            </option>
          ))}
        </select>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={clearFilters}
            className="flex items-center gap-1 rounded-xl border border-white/5 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
          >
            <X className="h-3.5 w-3.5" />
            Clear
          </button>
        )}

        <button
          type="button"
          onClick={onRefresh}
          className="flex items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-300 transition hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
          title="Refresh pipeline"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
        </button>

        <div className="flex rounded-md border border-zinc-700 bg-zinc-900 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('kanban')}
            className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
              viewMode === 'kanban'
                ? 'bg-zinc-800 text-zinc-100 border border-zinc-700'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Kanban className="h-3.5 w-3.5" strokeWidth={1.5} />
            Board
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
              viewMode === 'table'
                ? 'bg-zinc-800 text-zinc-100 border border-zinc-700'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            Table
          </button>
        </div>
      </div>
    </div>
  );
}
