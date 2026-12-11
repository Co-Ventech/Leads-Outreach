import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Loader2, Mail, Linkedin, Search, Smartphone } from 'lucide-react';
import { api } from '../lib/api.js';
import { StatusGuide } from './StatusGuide.jsx';

function generalStatus(company) {
  const stats = company.message_stats || {};
  if (stats.replied_count > 0) return 'Replied';
  if ((stats.sent_count || 0) + (stats.opened_count || 0) > 0) return 'Contacted';
  if (stats.queued_count > 0) return 'In queue';
  if (stats.draft_count > 0) return 'Draft';
  if (stats.skipped_count > 0) return 'Excluded';
  return 'New';
}

function aggregateQualification(contacts = []) {
  if (contacts.some((contact) => contact.qualification_status === 'Qualified')) return 'Qualified';
  if (contacts.some((contact) => contact.qualification_status === 'Not Qualified')) return 'Not Qualified';
  if (contacts.some((contact) => contact.qualification_status === 'Pending')) return 'Pending';
  return 'Pending';
}

const STATUS_STYLES = {
  Replied: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
  Contacted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  'In queue': 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  Parked: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  Excluded: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  Draft: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  New: 'border-white/10 bg-zinc-800/60 text-zinc-400',
};

function StatusPill({ status }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[status] || STATUS_STYLES.New}`}>
      {status}
    </span>
  );
}

function ChannelIcons({ channels }) {
  return (
    <div className="flex items-center gap-2">
      <Mail className={`h-3.5 w-3.5 ${channels.email ? 'text-emerald-400' : 'text-zinc-700'}`} />
      <Linkedin className={`h-3.5 w-3.5 ${channels.linkedin ? 'text-sky-400' : 'text-zinc-700'}`} />
      <Smartphone className={`h-3.5 w-3.5 ${channels.sms ? 'text-violet-400' : 'text-zinc-700'}`} />
    </div>
  );
}

export function AllLeadsPage({ onOpenCompany }) {
  const [lsaLeads, setLsaLeads] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [type, setType] = useState('All');
  const [status, setStatus] = useState('All');
  const [q, setQ] = useState('');
  const [onlyContactable, setOnlyContactable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([api.lsaLeads({}), api.listCompanies({})])
      .then(([lsa, list]) => {
        if (cancelled) return;
        setLsaLeads(lsa.leads || []);
        setCompanies(list.companies || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(() => {
    const lsaRows = lsaLeads.map((lead) => ({
      key: `lsa:${lead.contact_id}:${lead.company_id}`,
      leadType: 'LSA',
      companyId: lead.company_id,
      contactId: lead.contact_id,
      name: lead.name,
      companyName: lead.company_name,
      email: lead.email,
      jobTitle: lead.job_title,
      location: [lead.city, lead.state, lead.country].filter(Boolean).join(', '),
      status: lead.status === 'New' ? 'New' : lead.status,
      qualification: lead.qualification_status || 'Pending',
      channels: { email: Boolean(lead.email), linkedin: false, sms: false },
      contactable: Boolean(lead.email),
      stage: 'LSA',
    }));

    const generalRows = companies.map((company) => {
      const contacts = company.contacts || [];
      const primary = contacts.find((contact) => Number(contact.persona_slot) === 1) || contacts[0] || {};
      const channels = {
        email: contacts.some((contact) => contact.has_email),
        linkedin: contacts.some((contact) => contact.has_linkedin),
        sms: contacts.some((contact) => contact.has_personal_phone),
      };
      return {
        key: `general:${company.id}`,
        leadType: 'General',
        companyId: company.id,
        contactId: primary.id || null,
        name: primary.full_name || company.company_name,
        companyName: company.company_name,
        email: primary.email || '',
        jobTitle: primary.role_title || '',
        location: company.location_raw || company.region_bucket || '',
        status: generalStatus(company),
        qualification: aggregateQualification(contacts),
        channels,
        contactable: channels.email || channels.linkedin || channels.sms,
        stage: company.pipeline_stage || 'NEW_LEADS',
      };
    });

    return [...lsaRows, ...generalRows];
  }, [lsaLeads, companies]);

  const statuses = ['All', 'New', 'Draft', 'In queue', 'Contacted', 'Replied', 'Parked', 'Excluded'];
  const filtered = rows.filter((row) => {
    if (type !== 'All' && row.leadType !== type) return false;
    if (status !== 'All' && row.status !== status) return false;
    if (onlyContactable && !row.contactable) return false;
    if (q) {
      const haystack = [row.name, row.companyName, row.email, row.jobTitle, row.location]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const counts = {
    All: rows.length,
    LSA: rows.filter((row) => row.leadType === 'LSA').length,
    General: rows.filter((row) => row.leadType === 'General').length,
    contactable: rows.filter((row) => row.contactable).length,
    blocked: rows.filter((row) => !row.contactable).length,
  };

  return (
    <main className="space-y-5 px-6 py-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <Building2 className="h-4 w-4" strokeWidth={1.6} />
            </span>
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">All leads</h2>
              <p className="text-xs text-zinc-500">
                LSA person leads and general company leads in one view
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
          <span className="rounded-full border border-white/10 bg-zinc-900 px-2.5 py-1">
            {counts.All} total
          </span>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
            {counts.contactable} contactable
          </span>
          <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300">
            {counts.blocked} missing contact data
          </span>
        </div>
      </div>

      <StatusGuide />

      <div className="rounded-xl border border-white/5 bg-zinc-900">
        <div className="flex flex-wrap items-center gap-2 border-b border-white/5 p-3">
          {['All', 'LSA', 'General'].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setType(tab)}
              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
                type === tab
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
            >
              {tab} ({tab === 'All' ? counts.All : counts[tab]})
            </button>
          ))}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="relative min-w-[14rem]">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Search name, company, email..."
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
            </label>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
            >
              {statuses.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={onlyContactable}
                onChange={(event) => setOnlyContactable(event.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-500"
              />
              Contactable only
            </label>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading leads...
          </div>
        ) : error ? (
          <div className="px-4 py-10 text-center text-xs text-rose-300">{error}</div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-xs text-zinc-500">No leads match these filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[72rem] text-left text-xs">
              <thead className="border-b border-white/5 text-[10px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Name</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Company</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Type</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Channels</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Status</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Qualification</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Location</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Stage</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => onOpenCompany?.(row.companyId, row.contactId, row.leadType)}
                    className="cursor-pointer border-b border-white/5 last:border-0"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-zinc-200">{row.name}</div>
                      <div className="text-[11px] text-zinc-500">{row.email || 'No email'}</div>
                      {!row.contactable && (
                        <div className="mt-1 text-[10px] font-medium text-rose-300">Not contactable</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-300">{row.companyName}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          row.leadType === 'LSA'
                            ? 'border-teal-500/40 bg-teal-500/10 text-teal-300'
                            : 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                        }`}
                      >
                        {row.leadType}
                      </span>
                    </td>
                    <td className="px-4 py-2.5"><ChannelIcons channels={row.channels} /></td>
                    <td className="px-4 py-2.5"><StatusPill status={row.status} /></td>
                    <td className="px-4 py-2.5 text-zinc-400">{row.qualification}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{row.location || '—'}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{row.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  );
}
