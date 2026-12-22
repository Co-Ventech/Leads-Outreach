import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock3,
  Loader2,
  Mail,
  Megaphone,
  MessageSquareReply,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { LeadDetailModal } from './LeadDetailModal.jsx';
import { StatusGuide } from './StatusGuide.jsx';

const TABS = ['All', 'In queue', 'Contacted', 'Replied', 'Parked', 'Excluded'];
const QUALIFICATIONS = ['Pending', 'Qualified', 'Not Qualified'];

function MetricCard({ icon: Icon, label, value, hint, tone = 'zinc' }) {
  const toneClass = {
    emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    sky: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    violet: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
    amber: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    zinc: 'border-white/5 bg-zinc-800/40 text-zinc-300',
  }[tone];
  return (
    <div className="rounded-xl border border-white/5 bg-zinc-900 p-4">
      <div className={`mb-3 flex h-8 w-8 items-center justify-center rounded-lg border ${toneClass}`}>
        <Icon className="h-4 w-4" strokeWidth={1.6} />
      </div>
      <div className="text-xs text-zinc-400">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight text-zinc-100">{value}</div>
      {hint && <div className="mt-1 text-[11px] text-zinc-500">{hint}</div>}
    </div>
  );
}

function StatusPill({ status }) {
  const map = {
    Replied: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
    Contacted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    'In queue': 'border-sky-500/40 bg-sky-500/10 text-sky-300',
    Parked: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    Excluded: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    New: 'border-white/10 bg-zinc-800/60 text-zinc-400',
  };
  return (
    <span className={`inline-flex w-max whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${map[status] || map.New}`}>
      {status}
    </span>
  );
}

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function LsaLeadsPage({ onOpenCompany, onCountsChanged }) {
  const [data, setData] = useState({ leads: [], metrics: {}, countries: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('All');
  const [q, setQ] = useState('');
  const [country, setCountry] = useState('');
  const [qualification, setQualification] = useState('');
  const [variant, setVariant] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedLead, setSelectedLead] = useState(null);
  const [nextOpen, setNextOpen] = useState(false);
  const [nextRun, setNextRun] = useState(null);
  const [nextLoading, setNextLoading] = useState(false);
  const deepLinkHandled = useRef(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.lsaLeads({ tab, q, country, qualification, variant });
      setData(res);
      if (!deepLinkHandled.current) {
        deepLinkHandled.current = true;
        const leadParam = new URLSearchParams(window.location.search).get('lead');
        const found = leadParam ? (res.leads || []).find((lead) => lead.contact_id === leadParam) : null;
        if (found) setSelectedLead(found);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, q, country, qualification, variant]);

  const metrics = data.metrics || {};
  const total = Number(metrics.total || 0);
  const contacted = Number(metrics.contacted || 0);
  const coverage = total ? Math.round((contacted / total) * 100) : 0;

  const tabs = useMemo(
    () =>
      TABS.map((name) => ({
        name,
        count:
          name === 'All'
            ? total
            : name === 'In queue'
              ? metrics.in_queue || 0
              : name === 'Contacted'
                ? metrics.contacted || 0
                : name === 'Replied'
                  ? metrics.replied || 0
                  : name === 'Parked'
                    ? metrics.parked || 0
                    : metrics.excluded || 0,
      })),
    [metrics, total]
  );

  const setQualificationFor = async (event, lead) => {
    event.stopPropagation();
    const value = event.target.value;
    setData((prev) => ({
      ...prev,
      leads: prev.leads.map((row) =>
        row.contact_id === lead.contact_id ? { ...row, qualification_status: value } : row
      ),
    }));
    try {
      await api.updateContact(lead.contact_id, { qualification_status: value });
      onCountsChanged?.();
    } catch (err) {
      setError(err.message);
      load();
    }
  };

  const openNextRun = async () => {
    setNextOpen(true);
    setNextLoading(true);
    setError('');
    try {
      setNextRun(await api.nextLsaRun());
    } catch (err) {
      setError(err.message);
    } finally {
      setNextLoading(false);
    }
  };

  const handlePrepare = async () => {
    setBusy('prepare');
    setError('');
    setNotice('');
    try {
      const res = await api.prepareLsaToday();
      setNotice(
        `Prepared ${res.prepared_count || 0} lead(s)${res.dry_run ? ' in dry-run mode' : ''}. ${
          res.parked_count ? `${res.parked_count} parked.` : ''
        }`
      );
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleApprove = async () => {
    setBusy('approve');
    setError('');
    try {
      await api.approveLsaLive();
      setNotice('Live sending approved. Turn off DRY_RUN only when you are ready.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleTogglePause = async () => {
    setBusy('pause');
    setError('');
    setNotice('');
    try {
      if (data.paused) {
        await api.resumeLsa();
        setNotice('LSA resumed. Queued emails continue from their scheduled time.');
      } else {
        await api.pauseLsa();
        setNotice('LSA paused. New generation and all queued LSA sends are held.');
      }
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <main className="space-y-5 px-6 py-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <Megaphone className="h-4 w-4" strokeWidth={1.6} />
            </span>
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">LSA leads</h2>
              <p className="text-xs text-zinc-500">
                One lead per person · daily cadence · 11:00 local time
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.paused && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300">
              <TriangleAlert className="h-3.5 w-3.5" /> Paused
            </span>
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            type="button"
            onClick={handleTogglePause}
            disabled={Boolean(busy)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
              data.paused
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
            }`}
          >
            {busy === 'pause' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : data.paused ? (
              <PlayCircle className="h-3.5 w-3.5" />
            ) : (
              <PauseCircle className="h-3.5 w-3.5" />
            )}
            {data.paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={openNextRun}
            disabled={Boolean(busy)}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <CalendarClock className="h-3.5 w-3.5" /> Next run
          </button>
          <button
            type="button"
            onClick={handlePrepare}
            disabled={Boolean(busy)}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy === 'prepare' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlayCircle className="h-3.5 w-3.5" />
            )}
            Prepare next run
          </button>
        </div>
      </div>

      <StatusGuide />

      {data.campaign && (
        <div className="rounded-xl border border-white/5 bg-zinc-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-medium text-zinc-200">
              {data.campaign.phase === 'complete'
                ? 'Campaign complete'
                : data.campaign.phase === 'initial'
                  ? 'Phase 1 — initial outreach'
                  : 'Phase 2 — follow-ups'}
            </div>
            <div className="text-zinc-500">
              {data.campaign.phase === 'complete'
                ? `All ${data.campaign.initial_total} initial emails and ${data.campaign.followup_total} follow-ups sent`
                : data.campaign.phase === 'initial'
                  ? `${data.campaign.initial_sent} / ${data.campaign.initial_total} initial emails sent`
                  : `${data.campaign.followup_sent} / ${data.campaign.followup_total} follow-ups sent`}
            </div>
          </div>
          {data.campaign.phase !== 'complete' ? (
            <>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{
                    width: `${
                      data.campaign.phase === 'initial'
                        ? data.campaign.initial_total
                          ? Math.round((data.campaign.initial_sent / data.campaign.initial_total) * 100)
                          : 0
                        : data.campaign.followup_total
                          ? Math.round((data.campaign.followup_sent / data.campaign.followup_total) * 100)
                          : 0
                    }%`,
                  }}
                />
              </div>
              <div className="mt-1.5 text-[11px] text-zinc-500">
                {data.campaign.phase === 'initial'
                  ? `${data.campaign.initial_remaining} initial emails remaining. Follow-ups begin only after every initial email is sent.`
                  : `${data.campaign.followup_remaining} follow-ups remaining, sent in step order at the daily cap.`}
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[11px] text-emerald-300">
              {data.campaign.completed_at
                ? `Completed ${new Date(data.campaign.completed_at).toLocaleString()}`
                : 'All sends completed.'}
            </div>
          )}
        </div>
      )}

      {!data.live_approved && (        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <div>
            <strong>Dry run is on.</strong> The daily batch sends only the first 3 messages to your
            SMTP test inbox. Approve once to enable live sending.
          </div>
          <button
            type="button"
            onClick={handleApprove}
            disabled={Boolean(busy)}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {busy === 'approve' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            Approve first live batch
          </button>
        </div>
      )}

      {data.paused && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <strong>LSA is paused.</strong> Daily generation is stopped and queued emails will not
          send until you resume. Nothing is lost.
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-white/5 bg-zinc-900 p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium uppercase tracking-wider text-zinc-400">Outreach coverage</span>
          <span className="text-zinc-300">
            {contacted} of {total} leads contacted
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${coverage}%` }} />
        </div>
        <div className="mt-1.5 text-[11px] text-zinc-500">{coverage}% coverage</div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MetricCard icon={Mail} label="Contacted" value={contacted} hint="click a row to view" tone="emerald" />
        <MetricCard icon={Clock3} label="In queue" value={metrics.in_queue || 0} tone="sky" />
        <MetricCard
          icon={MessageSquareReply}
          label="Replied"
          value={metrics.replied || 0}
          hint={total ? `${((metrics.replied || 0) / total * 100).toFixed(1)}% reply rate` : ''}
          tone="violet"
        />
        <MetricCard icon={TriangleAlert} label="Parked" value={metrics.parked || 0} tone="amber" />
        <MetricCard icon={CheckCircle2} label="Qualified" value={metrics.qualified || 0} tone="zinc" />
      </div>

      {(data.accounts || []).length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {data.accounts.map((account) => {
            const pct = account.daily_cap ? Math.min(100, Math.round(((account.sent_today || 0) / account.daily_cap) * 100)) : 0;
            const hasError = Boolean(account.last_error);
            return (
              <div
                key={account.id}
                className={`rounded-xl border p-4 ${
                  hasError
                    ? 'border-rose-500/40 bg-rose-500/10'
                    : account.active
                      ? 'border-white/5 bg-zinc-900'
                      : 'border-amber-500/30 bg-amber-500/5'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">{account.label}</div>
                    <div className="text-[11px] text-zinc-500">
                      {account.from_email} · {account.provider === 'HOSTINGER_API' ? 'Hostinger API' : 'SMTP'}
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      !account.active
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        : hasError
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {!account.active ? 'Paused' : hasError ? 'Error' : 'Active'}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>
                    {account.sent_today || 0}/{account.daily_cap} sent today · {account.sent_total || 0} total
                  </span>
                  {account.held > 0 && <span className="text-amber-300">{account.held} held</span>}
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div className={`h-full rounded-full ${pct >= 100 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                </div>
                {hasError && (
                  <p className="mt-2 line-clamp-2 text-[11px] text-rose-300">{account.last_error}</p>
                )}
                {account.last_verified_at && !hasError && (
                  <p className="mt-2 text-[10px] text-zinc-500">
                    Verified {new Date(account.last_verified_at).toLocaleString()}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {data.start_date && new Date(data.start_date) > new Date(new Date().toDateString()) && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-300">
          New LSA batches start on <strong>{data.start_date}</strong>. The cron will skip new generation
          before that date.
        </div>
      )}

      <div className="rounded-xl border border-white/5 bg-zinc-900">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/5 p-3">
          {tabs.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => setTab(item.name)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
                tab === item.name
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
            >
              {item.name}
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${tab === item.name ? 'bg-zinc-300 text-zinc-900' : 'bg-zinc-800 text-zinc-400'}`}>
                {item.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-white/5 p-3">
          <label className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, company, email..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </label>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All countries</option>
            {(data.countries || []).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            value={qualification}
            onChange={(e) => setQualification(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All qualifications</option>
            {QUALIFICATIONS.map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
          <select
            value={variant}
            onChange={(e) => setVariant(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All versions</option>
            <option value="A">Version A — Existing</option>
            <option value="B">Version B — After-hours</option>
            <option value="C">Version C — Cost of missed leads</option>
          </select>
          <span className="ml-auto text-[11px] text-zinc-500">{data.leads.length} leads</span>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading LSA leads...
            </div>
          ) : data.leads.length === 0 ? (
            <div className="py-16 text-center text-xs text-zinc-500">
              No LSA leads match these filters. Import the LSA contacts file to begin.
            </div>
          ) : (
            <table className="w-full min-w-[70rem] text-left text-xs">
              <thead className="border-b border-white/5 text-[10px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Name</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Company</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Job title</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Country</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">City</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Status</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Version</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Date sent</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Follow-up</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Qualification</th>
                </tr>
              </thead>
              <tbody>
                {data.leads.map((lead) => (
                  <tr
                    key={lead.contact_id || lead.company_id}
                    onClick={() => setSelectedLead(lead)}
                    className="cursor-pointer border-b border-white/5 last:border-0"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-zinc-200">{lead.name}</div>
                      <div className="text-[11px] text-zinc-500">{lead.email}</div>
                      {lead.reply_preview && (
                        <div className="mt-1 line-clamp-2 max-w-[18rem] text-[11px] text-violet-300">
                          {lead.reply_preview}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-300">{lead.company_name}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{lead.job_title || '—'}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{lead.country || '—'}</td>
                    <td className="px-4 py-2.5 text-zinc-400">
                      {[lead.city, lead.state].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusPill status={lead.status} />
                        {lead.park_reason === 'BOUNCED' && (
                          <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-300">
                            Bounced
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {lead.variant_name ? (
                        <span className="inline-flex w-max rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                          {lead.variant_name}
                        </span>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-400">{formatDate(lead.date_sent)}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{formatDate(lead.follow_up)}</td>
                    <td className="px-4 py-2.5">
                      <select
                        value={lead.qualification_status}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setQualificationFor(event, lead)}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          lead.qualification_status === 'Qualified'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : lead.qualification_status === 'Not Qualified'
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {QUALIFICATIONS.map((value) => (
                          <option key={value} value={value}>{value}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {nextOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget) setNextOpen(false);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/5 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-100">Next scheduled run</h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Daily cron at 04:00 UTC · 30 emails/day including follow-ups
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNextOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {nextLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin" /> Calculating next run...
                </div>
              ) : nextRun ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-white/5 bg-zinc-800/40 p-3">
                      <div className="text-[10px] uppercase tracking-wide text-zinc-500">Runs at</div>
                      <div className="mt-1 font-medium text-zinc-100">
                        {new Date(nextRun.run_at_utc).toLocaleString()}
                      </div>
                      <div className="text-[11px] text-zinc-500">04:00 UTC</div>
                    </div>
                    <div className="rounded-xl border border-white/5 bg-zinc-800/40 p-3">
                      <div className="text-[10px] uppercase tracking-wide text-zinc-500">New leads in batch</div>
                      <div className="mt-1 font-medium text-zinc-100">{nextRun.leads.length}</div>
                      <div className="text-[11px] text-zinc-500">
                        {nextRun.dry_run ? 'Dry run: max 3' : `${nextRun.batch_size}/day cap`}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/5 bg-zinc-800/40 p-3">
                      <div className="text-[10px] uppercase tracking-wide text-zinc-500">Queued / scheduled</div>
                      <div className="mt-1 font-medium text-zinc-100">
                        {nextRun.queued.length + (nextRun.scheduled_follow_ups?.length || 0)}
                      </div>
                      <div className="text-[11px] text-zinc-500">{nextRun.paused ? 'Held — paused' : 'Will send when due'}</div>
                    </div>
                  </div>

                  {nextRun.paused && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">
                      LSA is paused. This batch will not run until you resume.
                    </div>
                  )}

                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                      Generated emails for new leads ({nextRun.leads.length})
                    </h3>
                    {nextRun.leads.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-700 px-3 py-6 text-center text-zinc-500">
                        No new leads will be generated in the next run.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {nextRun.leads.map((lead) => (
                          <details
                            key={lead.contact_id || lead.company_id}
                            className="rounded-lg border border-white/5 bg-zinc-800/40 p-3"
                          >
                            <summary className="cursor-pointer list-none">
                              <span className="font-medium text-zinc-200">{lead.name}</span>
                              <span className="text-zinc-500"> · {lead.company_name}</span>
                              <span className="ml-2 text-[11px] text-zinc-500">{lead.email}</span>
                              <div className="mt-1 text-[11px] text-zinc-400">
                                Subject: {lead.preview_subject}
                              </div>
                            </summary>
                            <pre className="mt-2 whitespace-pre-wrap font-sans text-[11px] text-zinc-300">
                              {lead.preview_body}
                            </pre>
                          </details>
                        ))}
                      </div>
                    )}
                  </section>

                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                      Scheduled follow-ups ({nextRun.scheduled_follow_ups?.length || 0})
                    </h3>
                    {(!nextRun.scheduled_follow_ups || nextRun.scheduled_follow_ups.length === 0) ? (
                      <div className="rounded-lg border border-dashed border-zinc-700 px-3 py-6 text-center text-zinc-500">
                        No deferred follow-ups in the next 24 hours.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {nextRun.scheduled_follow_ups.map((message) => (
                          <div
                            key={message.id}
                            className="flex flex-wrap items-center gap-2 rounded-lg border border-white/5 bg-zinc-800/40 p-3"
                          >
                            <span className="font-medium text-zinc-200">{message.name}</span>
                            <span className="text-zinc-500">· {message.company_name}</span>
                            <span className="rounded-full border border-white/10 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400">
                              {message.step}
                            </span>
                            <span className="ml-auto text-[11px] text-zinc-400">
                              {new Date(message.scheduled_send_at).toLocaleString()}
                            </span>
                            <span className="w-full text-[11px] text-zinc-500">
                              Content will be generated in this run, then sent at the scheduled time.
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                      Queued emails in the next 24h ({nextRun.queued.length})
                    </h3>
                    {nextRun.queued.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-700 px-3 py-6 text-center text-zinc-500">
                        Nothing queued for the next 24 hours.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {nextRun.queued.map((message) => (
                          <details
                            key={message.id}
                            className="rounded-lg border border-white/5 bg-zinc-800/40 p-3"
                          >
                            <summary className="cursor-pointer list-none">
                              <span className="font-medium text-zinc-200">{message.name}</span>
                              <span className="text-zinc-500"> · {message.company_name}</span>
                              <span className="ml-2 rounded-full border border-white/10 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400">
                                {message.step}
                              </span>
                              <span className="float-right text-[11px] text-zinc-500">
                                {new Date(message.scheduled_send_at).toLocaleString()}
                              </span>
                              <div className="mt-1 text-[11px] text-zinc-400">
                                Subject: {message.subject}
                              </div>
                            </summary>
                            <pre className="mt-2 whitespace-pre-wrap font-sans text-[11px] text-zinc-300">
                              {message.body}
                            </pre>
                          </details>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <div className="py-10 text-center text-zinc-500">Could not load the next run.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {selectedLead && (
        <LeadDetailModal
          companyId={selectedLead.company_id}
          contactId={selectedLead.contact_id}
          onClose={() => setSelectedLead(null)}
        />
      )}
    </main>
  );
}
