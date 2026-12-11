import React, { useState } from 'react';
import { ArrowDown, MapPin, Send } from 'lucide-react';

export const STAGE_DEFS = [
  { id: 'PIP_MISSING', label: 'PIP · Missing data', dot: 'bg-rose-400', badge: 'bg-rose-500/15 text-rose-300' },
  { id: 'PIP_GENERAL', label: 'PIP · General reach', dot: 'bg-orange-400', badge: 'bg-orange-500/15 text-orange-300' },
  { id: 'NEW_LEADS', label: 'New leads', dot: 'bg-cyan-400', badge: 'bg-cyan-500/15 text-cyan-300' },
  { id: 'TARGETED', label: 'Targeted leads', dot: 'bg-indigo-400', badge: 'bg-indigo-500/15 text-indigo-300' },
  { id: 'FOLLOW_UP', label: 'Follow-up', dot: 'bg-yellow-400', badge: 'bg-yellow-500/15 text-yellow-200' },
  { id: 'CLOSED', label: 'Closed', dot: 'bg-teal-400', badge: 'bg-teal-500/15 text-teal-300' },
];

function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

const BOARD_COLUMN_LIMIT = 25;

export function PipelineBoard({ companies, onSelectCompany, onStageChange, onViewAllPip, onStageSendAll }) {
  const [draggingId, setDraggingId] = useState(null);
  const [dragOverStage, setDragOverStage] = useState(null);

  const grouped = STAGE_DEFS.reduce((acc, s) => {
    acc[s.id] = companies.filter((c) => {
      if (c.pipeline_stage === 'PIP') {
        const hasGeneral = Boolean(c.company_phone || (c.contacts || []).length > 0);
        return s.id === (hasGeneral ? 'PIP_GENERAL' : 'PIP_MISSING');
      }
      return c.pipeline_stage === s.id;
    });
    return acc;
  }, {});

  const handleDrop = (e, stageId) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDragOverStage(null);
    if (!id) return;
    const company = companies.find((c) => c.id === id);
    if (company && company.pipeline_stage !== stageId) {
      onStageChange(company, stageId);
    }
  };

  return (
    <div className="px-6 py-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-6">
        {STAGE_DEFS.map((stage) => {
          const list = grouped[stage.id] || [];
          const visibleList = list.slice(0, BOARD_COLUMN_LIMIT);
          const isOver = dragOverStage === stage.id;
          const isPipStage = stage.id === 'PIP_MISSING' || stage.id === 'PIP_GENERAL';
          return (
            <div
              key={stage.id}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverStage(stage.id);
              }}
              onDragLeave={() => setDragOverStage(null)}
              onDrop={(e) => handleDrop(e, stage.id)}
              className={`flex min-h-[68vh] min-w-0 flex-col rounded-lg border border-zinc-800 bg-zinc-900/70 transition ${
                isOver ? 'ring-1 ring-zinc-400 border-zinc-500 bg-zinc-900' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-3.5 py-2.5">
                <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-zinc-100">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${stage.dot}`} />
                  <span className="truncate">{stage.label}</span>
                </span>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {onStageSendAll &&
                    ['NEW_LEADS', 'TARGETED', 'FOLLOW_UP'].includes(stage.id) &&
                    list.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onStageSendAll(stage)}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800"
                        title={`Queue all draft emails for ${stage.label}`}
                      >
                        <Send className="h-2.5 w-2.5" strokeWidth={1.5} />
                        Send All
                      </button>
                    )}
                  <span className={`rounded-md border border-white/10 px-2 py-0.5 text-[11px] font-medium ${stage.badge}`}>
                    {list.length}
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
                {list.length === 0 ? (
                  <div className="flex min-h-[16rem] flex-col items-center justify-center rounded-md border border-dashed border-zinc-700 bg-zinc-950/50 px-3 py-8 text-center text-xs text-zinc-500">
                    <ArrowDown className="mb-2 h-4 w-4 text-zinc-600" strokeWidth={1.5} />
                    Drag accounts here
                  </div>
                ) : (
                  <>
                    {visibleList.map((company) => {
                      const contacts = company.contacts || [];
                      const p1 = contacts.find((contact) => Number(contact.persona_slot) === 1);
                      const p2 = contacts.find((contact) => Number(contact.persona_slot) === 2);
                      const location = company.location_raw || company.region_bucket || '—';

                      return (
                        <div
                          key={company.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggingId(company.id);
                            e.dataTransfer.setData('text/plain', company.id);
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverStage(null);
                          }}
                          onClick={() => onSelectCompany(company.id)}
                          className="group cursor-pointer rounded-md border border-zinc-700/80 bg-zinc-950 p-3.5 transition hover:border-zinc-500 hover:bg-zinc-900"
                        >
                          <h3 className="break-words text-sm font-medium leading-snug text-zinc-100 group-hover:text-white">
                            {company.company_name}
                          </h3>
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" strokeWidth={1.5} />
                            <span className="break-words">{location}</span>
                          </div>
                          <div className="mt-3 space-y-1.5 border-t border-zinc-800 pt-2.5 text-xs text-zinc-300">
                            {[
                              ['P1', p1],
                              ['P2', p2],
                            ].map(([label, person]) => (
                              <div key={label} className="flex items-center gap-2">
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-zinc-700 bg-zinc-900 text-[9px] font-medium text-zinc-300">
                                  {initials(person?.full_name)}
                                </span>
                                <span className="text-[10px] font-mono text-zinc-500">{label}</span>
                                <span className="truncate">{person?.full_name || '—'}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {list.length > BOARD_COLUMN_LIMIT && (
                      <div className="rounded-md border border-zinc-700 bg-zinc-950/90 p-3 text-center text-[11px] text-zinc-400 space-y-2">
                        <div>
                          Showing {BOARD_COLUMN_LIMIT} of <strong>{list.length}</strong> leads.{' '}
                          {isPipStage
                            ? 'View all leads from the PIP leads option in the side navigation bar.'
                            : 'Use Table view to browse all leads.'}
                        </div>
                        {isPipStage && onViewAllPip && (
                          <button
                            type="button"
                            onClick={onViewAllPip}
                            className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800"
                          >
                            Open all in PIP leads
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
