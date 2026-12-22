import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Globe,
  Linkedin,
  Loader2,
  Mail,
  MapPin,
  MessageSquareReply,
  Pencil,
  Phone,
  RefreshCw,
  Save,
  Send,
  User,
  X,
} from 'lucide-react';
import { api } from '../lib/api.js';

const STEP_LABELS = {
  INITIAL: 'Initial outreach',
  FU_3D: '3-day follow-up',
  FU_7D: '7-day follow-up',
  FU_14D: '14-day follow-up',
  FU_21D: '21-day follow-up',
  REPLY: 'Reply',
  CUSTOM: 'Custom',
};

const STATUS_LABELS = {
  DRAFT: 'Draft',
  QUEUED: 'Queued',
  SENDING: 'Sending',
  SENT: 'Sent',
  OPENED: 'Opened',
  REPLIED: 'Replied',
  FAILED: 'Failed',
  SKIPPED_MISSING_DATA: 'Skipped',
};

const TABS = [
  { id: 'details', label: 'Details', icon: User },
  { id: 'sent', label: 'Emails', icon: Send },
  { id: 'replies', label: 'Replies', icon: MessageSquareReply },
  { id: 'followups', label: 'Follow-ups', icon: CalendarClock },
];

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function EmptyState({ icon: Icon, title, body }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-700 bg-zinc-800/30 px-6 py-16 text-center">
      <Icon className="mb-3 h-7 w-7 text-zinc-500" strokeWidth={1.5} />
      <div className="text-sm font-medium text-zinc-200">{title}</div>
      <div className="mt-1 max-w-sm text-xs text-zinc-500">{body}</div>
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-white/5 bg-zinc-800/40 px-3 py-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" strokeWidth={1.6} />
      <div className="min-w-0">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">{label}</div>
        <div className="mt-0.5 break-words text-xs text-zinc-200">{value || '—'}</div>
      </div>
    </div>
  );
}

function timingLabel(message) {
  if (message.status === 'DRAFT') {
    return message.scheduled_send_at
      ? `Scheduled for ${formatDate(message.scheduled_send_at)} · content generated on the day`
      : 'Draft — not scheduled';
  }
  if (message.status === 'QUEUED' || message.status === 'SENDING') {
    return message.scheduled_send_at
      ? `Scheduled for ${formatDate(message.scheduled_send_at)}`
      : 'Queued';
  }
  if (['SENT', 'OPENED', 'REPLIED'].includes(message.status)) {
    return `Sent ${formatDate(message.sent_at || message.created_at)}`;
  }
  if (message.status === 'FAILED') return 'Failed to send';
  return formatDate(message.created_at);
}

function MessageCard({ message, accountLabel }) {
  const inbound = message.direction === 'INBOUND';
  return (
    <div className={`rounded-xl border p-4 ${inbound ? 'border-violet-500/30 bg-violet-500/5' : 'border-white/5 bg-zinc-800/40'}`}>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-semibold text-zinc-200">
          {message.is_bounce ? 'Bounce notice' : STEP_LABELS[message.step] || message.step}
        </span>
        {message.is_bounce ? (
          <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-rose-300">
            Not a reply
          </span>
        ) : null}
        <span className="rounded-full border border-white/10 bg-zinc-900 px-2 py-0.5 text-zinc-400">
          {STATUS_LABELS[message.status] || message.status}
        </span>
        {message.channel && (
          <span className="rounded-full border border-white/10 bg-zinc-900 px-2 py-0.5 text-zinc-400">
            {message.channel}
          </span>
        )}
        {message.variant_name && (
          <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-sky-300">
            Version {message.variant_name}
          </span>
        )}
        {accountLabel && (
          <span className="rounded-full border border-white/10 bg-zinc-900 px-2 py-0.5 text-zinc-400">
            {accountLabel}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1 text-zinc-500">
          <Clock3 className="h-3 w-3" /> {timingLabel(message)}
        </span>
      </div>
      {message.subject && (
        <div className="mt-2 text-xs font-medium text-zinc-200">Subject: {message.subject}</div>
      )}
      <p className="mt-2 whitespace-pre-wrap text-xs text-zinc-300">{message.clean_body || message.body}</p>
      {message.open_count > 0 && (
        <div className="mt-2 flex items-center gap-1 text-[11px] text-emerald-400">
          <CheckCircle2 className="h-3 w-3" /> {message.open_count} human open(s)
        </div>
      )}
    </div>
  );
}

function EditField({ label, value, onChange, type = 'text' }) {
  return (
    <label className="block space-y-1">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">{label}</span>
      <input
        type={type}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
      />
    </label>
  );
}

export function LeadDetailModal({ companyId, contactId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('details');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPrompt, setRegenPrompt] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [accounts, setAccounts] = useState([]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getCompany(companyId);
      setData(res);
      return res;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getCompany(companyId)
      .then((res) => {
        if (!cancelled) setData(res);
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
  }, [companyId]);

  useEffect(() => {
    api.listSenderAccounts().then((res) => setAccounts(res.accounts || [])).catch(() => {});
  }, []);

  const contact = useMemo(
    () => (data?.contacts || []).find((c) => c.id === contactId) || data?.contacts?.[0] || null,
    [data, contactId]
  );
  const messages = data?.messages || [];
  const emails = messages.filter(
    (m) => m.direction === 'OUTBOUND' && m.channel === 'EMAIL' && m.step === 'INITIAL'
  );
  const replies = messages.filter((m) => m.direction === 'INBOUND');
  const followUps = messages.filter(
    (m) => m.direction === 'OUTBOUND' && m.channel === 'EMAIL' && m.step !== 'INITIAL'
  );
  const company = data?.company;
  const accountLabelFor = (message) =>
    accounts.find((account) => account.id === (message.sender_account_id || 'gmail'))?.label ||
    message.sender_account_id ||
    null;
  const hasActiveSequence = messages.some(
    (m) =>
      m.direction === 'OUTBOUND' &&
      m.channel === 'EMAIL' &&
      ['QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED'].includes(m.status)
  );

  const startEdit = () => {
    setForm({
      full_name: contact?.full_name || '',
      role_title: contact?.role_title || '',
      email: contact?.email || '',
      linkedin_url: contact?.linkedin_url || '',
      company_name: company?.company_name || '',
      website: company?.website || '',
      sector: company?.sector || '',
      location_raw: company?.location_raw || '',
      city: company?.city || '',
      state: company?.state || '',
      country: company?.country || '',
      timezone: company?.timezone || '',
      send_hour_local: company?.send_hour_local ?? '',
      send_minute_local: company?.send_minute_local ?? '',
    });
    setNotice('');
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      await api.updateContact(contact.id, {
        full_name: form.full_name,
        role_title: form.role_title,
        email: form.email,
        linkedin_url: form.linkedin_url,
      });
      await api.updateCompany(company.id, {
        company_name: form.company_name,
        website: form.website,
        sector: form.sector,
        location_raw: form.location_raw,
        city: form.city,
        state: form.state,
        country: form.country,
        timezone: form.timezone || null,
        send_hour_local: form.send_hour_local === '' ? null : Number(form.send_hour_local),
        send_minute_local: form.send_minute_local === '' ? null : Number(form.send_minute_local),
      });
      setEditing(false);
      setNotice('Lead details saved.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenBusy(true);
    setError('');
    setNotice('');
    try {
      await api.generateSequence(contact.id, { custom_prompt: regenPrompt || undefined });
      setRegenOpen(false);
      setRegenPrompt('');
      setNotice('Drafts regenerated from the saved template.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setRegenBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-white/5 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold text-zinc-100">
                {contact?.full_name || company?.company_name || 'Lead details'}
              </h2>
              {contact?.qualification_status && (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    contact.qualification_status === 'Qualified'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : contact.qualification_status === 'Not Qualified'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        : 'border-white/10 bg-zinc-800/60 text-zinc-400'
                  }`}
                >
                  {contact.qualification_status}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-zinc-500">
              {contact?.role_title || 'Lead'} · {company?.company_name || ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!editing ? (
              <button
                type="button"
                onClick={startEdit}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <Pencil className="h-3 w-3" /> Edit
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  disabled={saving}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                  Save
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setRegenOpen((value) => !value)}
              disabled={hasActiveSequence}
              title={
                hasActiveSequence
                  ? 'Sequence already queued or sent. Regenerate is available for draft-only leads.'
                  : 'Regenerate all email drafts'
              }
              className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RefreshCw className="h-3 w-3" /> Regenerate
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {notice && (
          <div className="border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-2 text-[11px] text-emerald-300">
            {notice}
          </div>
        )}

        {regenOpen && (
          <div className="border-b border-white/5 bg-zinc-900/60 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                value={regenPrompt}
                onChange={(event) => setRegenPrompt(event.target.value)}
                placeholder="Optional: shorter, mention missed calls, ..."
                className="min-w-[14rem] flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
              />
              <button
                type="button"
                onClick={handleRegenerate}
                disabled={regenBusy}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {regenBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {regenBusy ? 'Regenerating...' : 'Regenerate drafts'}
              </button>
              <button
                type="button"
                onClick={() => setRegenOpen(false)}
                disabled={regenBusy}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
            {hasActiveSequence && (
              <p className="mt-2 text-[11px] text-amber-300">
                This lead already has queued or sent emails. Regenerate is disabled to avoid
                duplicate sends.
              </p>
            )}
          </div>
        )}

        <div className="flex gap-1 border-b border-white/5 px-4 py-2">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const count =
              item.id === 'sent'
                ? emails.length
                : item.id === 'replies'
                  ? replies.length
                  : item.id === 'followups'
                    ? followUps.length
                    : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />
                {item.label}
                {count !== null && (
                  <span className="rounded-full bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading lead details...
            </div>
          ) : error ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          ) : tab === 'details' ? (
            editing ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <User className="h-3.5 w-3.5" /> Lead details
                  </h3>
                  <EditField label="Full name" value={form.full_name} onChange={(v) => setForm({ ...form, full_name: v })} />
                  <EditField label="Job title" value={form.role_title} onChange={(v) => setForm({ ...form, role_title: v })} />
                  <EditField label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
                  <EditField label="LinkedIn URL" value={form.linkedin_url} onChange={(v) => setForm({ ...form, linkedin_url: v })} />
                  <div className="rounded-lg border border-white/5 bg-zinc-800/40 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Qualification</div>
                    <div className="mt-0.5 text-xs text-zinc-200">{contact?.qualification_status || 'Pending'}</div>
                  </div>
                </section>

                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <Building2 className="h-3.5 w-3.5" /> Company details
                  </h3>
                  <EditField label="Company" value={form.company_name} onChange={(v) => setForm({ ...form, company_name: v })} />
                  <EditField label="Website" value={form.website} onChange={(v) => setForm({ ...form, website: v })} />
                  <EditField label="Sector" value={form.sector} onChange={(v) => setForm({ ...form, sector: v })} />
                  <EditField label="Location" value={form.location_raw} onChange={(v) => setForm({ ...form, location_raw: v })} />
                  <div className="grid grid-cols-3 gap-1.5">
                    <EditField label="City" value={form.city} onChange={(v) => setForm({ ...form, city: v })} />
                    <EditField label="State" value={form.state} onChange={(v) => setForm({ ...form, state: v })} />
                    <EditField label="Country" value={form.country} onChange={(v) => setForm({ ...form, country: v })} />
                  </div>
                  <EditField label="Timezone" value={form.timezone} onChange={(v) => setForm({ ...form, timezone: v })} />
                  <div className="grid grid-cols-2 gap-1.5">
                    <EditField label="Send hour (0–23)" type="number" value={form.send_hour_local} onChange={(v) => setForm({ ...form, send_hour_local: v })} />
                    <EditField label="Send minute" type="number" value={form.send_minute_local} onChange={(v) => setForm({ ...form, send_minute_local: v })} />
                  </div>
                </section>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <User className="h-3.5 w-3.5" /> Lead details
                  </h3>
                  <InfoRow icon={User} label="Name" value={contact?.full_name} />
                  <InfoRow icon={User} label="Job title" value={contact?.role_title} />
                  <InfoRow icon={Mail} label="Email" value={contact?.email} />
                  <InfoRow icon={Phone} label="Company phone" value={company?.company_phone} />
                  <InfoRow icon={Linkedin} label="LinkedIn" value={contact?.linkedin_url || 'Not provided'} />
                  <InfoRow
                    icon={MapPin}
                    label="Location"
                    value={[company?.city, company?.state, company?.country].filter(Boolean).join(', ') || company?.location_raw}
                  />
                  <InfoRow icon={Clock3} label="Timezone" value={company?.timezone} />
                </section>

                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <Building2 className="h-3.5 w-3.5" /> Company details
                  </h3>
                  <InfoRow icon={Building2} label="Company" value={company?.company_name} />
                  <InfoRow icon={Globe} label="Website" value={company?.website || 'Not provided'} />
                  <InfoRow icon={User} label="Sector" value={company?.sector} />
                  <InfoRow icon={MapPin} label="Location" value={company?.location_raw} />
                  <InfoRow icon={Mail} label="Source" value={company?.lead_source} />
                  <InfoRow
                    icon={CalendarClock}
                    label="Send window"
                    value={
                      company?.send_hour_local !== null && company?.send_hour_local !== undefined
                        ? `${String(company.send_hour_local).padStart(2, '0')}:${String(
                            company.send_minute_local ?? 0
                          ).padStart(2, '0')} local`
                        : 'Uses global send window'
                    }
                  />
                  <InfoRow icon={User} label="Qualification" value={contact?.qualification_status || 'Pending'} />
                </section>
              </div>
            )
          ) : tab === 'sent' ? (
            emails.length === 0 ? (
              <EmptyState
                icon={Send}
                title="No emails generated yet"
                body="Once this lead is prepared, the initial email will appear here with its draft or scheduled send time."
              />
            ) : (
              <div className="space-y-3">
                {emails.map((message) => (
                  <MessageCard key={message.id} message={message} accountLabel={accountLabelFor(message)} />
                ))}
              </div>
            )
          ) : tab === 'replies' ? (
            replies.length === 0 ? (
              <EmptyState
                icon={MessageSquareReply}
                title="No replies yet"
                body="Inbound replies from this lead will appear here. There is nothing to show right now."
              />
            ) : (
              <div className="space-y-3">
                {replies.map((message) => (
                  <MessageCard key={message.id} message={message} accountLabel={accountLabelFor(message)} />
                ))}
              </div>
            )
          ) : followUps.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No follow-ups yet"
              body="Follow-up emails for this lead will appear here once the initial sequence is prepared."
            />
          ) : (
            <div className="space-y-3">
              {followUps.map((message) => (
                <MessageCard key={message.id} message={message} accountLabel={accountLabelFor(message)} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
