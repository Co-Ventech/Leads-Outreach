import React from 'react';
import { Mail, Linkedin, Smartphone, ExternalLink } from 'lucide-react';
import { STAGE_DEFS } from './PipelineBoard.jsx';

export function PipelineTable({ companies, onSelectCompany, onStageChange }) {
  return (
    <div className="px-6 py-6">
      <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-800 bg-zinc-900 text-xs font-medium text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-medium">Company</th>
              <th className="px-4 py-3 font-medium">Contacts</th>
              <th className="px-4 py-3 font-medium">Channels</th>
              <th className="px-4 py-3 font-medium">Stage</th>
              <th className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {companies.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-zinc-500">
                  No accounts match your current filters. Import a tracker or add a lead to get started.
                </td>
              </tr>
            ) : (
              companies.map((company) => {
                const contacts = company.contacts || [];
                const p1 = contacts.find((contact) => Number(contact.persona_slot) === 1);
                const p2 = contacts.find((contact) => Number(contact.persona_slot) === 2);
                const hasEmail = contacts.some((contact) => contact.has_email);
                const hasLinkedIn = contacts.some((contact) => contact.has_linkedin);
                const hasPhone = contacts.some((contact) => contact.has_personal_phone);
                const qualification = contacts.some((c) => c.qualification_status === 'Qualified')
                  ? 'Qualified'
                  : contacts.some((c) => c.qualification_status === 'Not Qualified')
                    ? 'Not Qualified'
                    : null;

                return (
                  <tr
                    key={company.id}
                    onClick={() => onSelectCompany(company.id)}
                    className="cursor-pointer transition hover:bg-zinc-800/70"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-zinc-100">{company.company_name}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {company.location_raw || company.region_bucket || '—'}
                      </div>
                      {qualification && (
                        <span
                          className={`mt-1 inline-flex rounded-full border px-1.5 py-0.5 text-[10px] ${
                            qualification === 'Qualified'
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                          }`}
                        >
                          {qualification}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="space-y-0.5 text-[11px] text-zinc-300">
                        <div>
                          <span className="mr-1 font-mono text-zinc-500">P1</span>
                          {p1?.full_name || '—'}
                        </div>
                        <div>
                          <span className="mr-1 font-mono text-zinc-500">P2</span>
                          {p2?.full_name || '—'}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Mail className={`h-3.5 w-3.5 ${hasEmail ? 'text-teal-400' : 'text-zinc-700'}`} strokeWidth={1.5} />
                        <Linkedin className={`h-3.5 w-3.5 ${hasLinkedIn ? 'text-cyan-400' : 'text-zinc-700'}`} strokeWidth={1.5} />
                        <Smartphone className={`h-3.5 w-3.5 ${hasPhone ? 'text-indigo-400' : 'text-zinc-700'}`} strokeWidth={1.5} />
                      </div>
                    </td>
                    <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                      <select
                        value={company.pipeline_stage}
                        onChange={(event) => onStageChange(company, event.target.value)}
                        className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none"
                      >
                        {STAGE_DEFS.map((stage) => (
                          <option key={stage.id} value={stage.id}>
                            {stage.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectCompany(company.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800"
                      >
                        Open <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
