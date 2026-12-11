import React, { useState } from 'react';
import { Info } from 'lucide-react';

export const STATUS_DEFINITIONS = [
  {
    label: 'New',
    tone: 'text-zinc-400',
    text: 'No outreach has been generated for this lead yet.',
  },
  {
    label: 'In queue',
    tone: 'text-sky-300',
    text: 'The email is generated and scheduled. It waits for its local send time and the account cap.',
  },
  {
    label: 'Contacted',
    tone: 'text-emerald-300',
    text: 'At least one email was sent. It also includes leads that later opened or replied.',
  },
  {
    label: 'Replied',
    tone: 'text-violet-300',
    text: 'An inbound reply was received. Replies are matched by Message-ID or the lead’s email address.',
  },
  {
    label: 'Parked',
    tone: 'text-amber-300',
    text: 'Could not be prepared or sent: missing email, AI/API failure, or held because its sender account is paused or at its daily cap.',
  },
  {
    label: 'Excluded',
    tone: 'text-rose-300',
    text: 'Skipped because a channel is missing or the lead opted out (“stop”).',
  },
  {
    label: 'Qualified',
    tone: 'text-emerald-300',
    text: 'Manually marked as a qualified opportunity. Not Qualified and Pending are the other qualification values.',
  },
];

export function StatusGuide({ className = '' }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`rounded-xl border border-white/5 bg-zinc-900 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs font-medium text-zinc-300 hover:text-zinc-100"
      >
        <Info className="h-3.5 w-3.5 text-zinc-500" />
        What do these statuses mean?
        <span className="ml-auto text-[11px] text-zinc-500">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div className="grid grid-cols-1 gap-2 border-t border-white/5 px-4 py-3 text-[11px] sm:grid-cols-2 lg:grid-cols-3">
          {STATUS_DEFINITIONS.map((item) => (
            <div key={item.label} className="rounded-lg border border-white/5 bg-zinc-800/40 p-2.5">
              <div className={`font-semibold ${item.tone}`}>{item.label}</div>
              <div className="mt-0.5 text-zinc-500">{item.text}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
