import React, { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, Cpu, Gauge, Mail, MessageSquare, Save, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { SlackSettingsPanel } from './SlackSettingsPanel.jsx';

const inputClass =
  'w-full rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100 focus:border-emerald-500/60 focus:outline-none';

const DEFAULT_EMAIL_TEMPLATE = `Subject: {{Company}} — are LSA leads slipping through?
Hi {{FirstName | "there"}},

A Google Local Services Ads lead is usually deciding who to hire in the first few minutes. If the call is missed or answered late, that lead is already calling the next company.

As {{RoleTitle}} at {{Company}} in {{City}}, you're likely the one who hears about it. The usual leaks are an after-hours call nobody answers, a lead that never gets a first response, and follow-up that depends on someone remembering.

If you already run LSA Pro, you've probably seen those same patterns. We've fixed exactly those for multiple contractors, and a short call is usually enough to show you what changed.

Would 15 minutes next week be worth it to compare notes?

Best,
{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`;

const CONTEXT_FIELD_OPTIONS = [
  { id: 'company_name', label: 'Company Name' },
  { id: 'arabic_name', label: 'Arabic Name' },
  { id: 'website', label: 'Website' },
  { id: 'sector', label: 'Sector / Sub-Sector' },
  { id: 'region_bucket', label: 'Region & Location' },
  { id: 'tier', label: 'Tier' },
  { id: 'signal_or_why', label: 'Signal / Why Now' },
  { id: 'angle', label: 'Outreach Angle' },
  { id: 'custom_context', label: 'Custom Tracker Context' },
  { id: 'prior_history', label: 'Prior Outreach History' },
  { id: 'contact_name', label: 'Contact Name' },
  { id: 'role_title', label: 'Role Title' },
  { id: 'persona_guidance', label: 'Persona Guidance' },
];

const STEP_TEMPLATE_FIELDS = [
  { key: 'ai_template_initial', label: 'First email (INITIAL)' },
  { key: 'ai_template_fu_3d', label: 'Follow-up 1 — day 3 (FU_3D)' },
  { key: 'ai_template_fu_7d', label: 'Follow-up 2 — day 7 (FU_7D)' },
  { key: 'ai_template_fu_14d', label: 'Follow-up 3 — day 14 (FU_14D)' },
  { key: 'ai_template_fu_21d', label: 'Follow-up 4 — day 21 (FU_21D)' },
];

const TABS = [
  { id: 'prompt', label: 'Prompt & AI', icon: Cpu },
  { id: 'schedule', label: 'Sending Schedule', icon: CalendarClock },
  { id: 'smtp', label: 'SMTP / IMAP', icon: Mail },
  { id: 'slack', label: 'Slack', icon: MessageSquare },
];

const WEEKDAYS = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '2', label: 'Tuesday' },
  { value: '3', label: 'Wednesday' },
  { value: '4', label: 'Thursday' },
  { value: '5', label: 'Friday' },
  { value: '6', label: 'Saturday' },
];

function to12Hour(hour24) {
  const hour = ((Number(hour24) || 0) % 24 + 24) % 24;
  return {
    hour12: hour % 12 === 0 ? 12 : hour % 12,
    meridiem: hour >= 12 ? 'PM' : 'AM',
  };
}

function to24Hour(hour12, meridiem) {
  const base = Number(hour12) % 12;
  return meridiem === 'PM' ? base + 12 : base;
}

export function SettingsPage({ onBack }) {
  const [form, setForm] = useState({
    ai_provider: 'auto',
    ai_deepseek_model: 'deepseek-flash',
    ai_gemini_model: 'gemini-flash-lite-latest',
    ai_system_instructions: '',
    ai_email_template: DEFAULT_EMAIL_TEMPLATE,
    calendly_link: '',
    ai_template_initial: '',
    ai_template_fu_3d: '',
    ai_template_fu_7d: '',
    ai_template_fu_14d: '',
    ai_template_fu_21d: '',
    ab_variant_a_subject: '',
    ab_variant_a_body: '',
    ab_variant_b_subject: 'Your 2:00 am LSA Messages',
    ab_variant_b_body:
      'Hi [First Name],\n\nWhen a customer messages [Company] through Google Local Services Ads at 10 p.m., how long until they get a reply?\n\nIf the answer is "tomorrow morning," that customer has probably already hired someone else.\n\nLSA Pro answers every LSA message within seconds, day or night, and books qualified jobs on your calendar.\n\nYour ads keep working after hours, and now your replies can too.\n\nOpen to a quick demo this week?\n\n[Your Name]\n\nReply "stop" if not relevant.',
    ab_variant_c_subject: 'You paid for that lead',
    ab_variant_c_body:
      'Hi [First Name],\n\nSaw [Company] is running Google Local Services Ads.\n\nYou pay Google for every lead, whether you answer it or not.\n\nSo every message that sits unanswered while you\'re on a job is money spent for nothing.\n\nMiss a few a month, and your competitor is getting jobs you paid for.\n\nLSA Pro answers every LSA message within seconds, day or night, and books qualified jobs on your calendar.\n\nMind if I share a short video?\n\n[Your Name]\n\nReply "stop" if not relevant.',
    ab_daily_per_variant: '10',
    email_sender_name: '',
    ai_persona_slot1: '',
    ai_persona_slot2: '',
    ai_persona_slot_other: '',
    ai_email_constraints: '',
    ai_linkedin_constraints: '',
    ai_sms_constraints: '',
    ai_injected_context_fields: JSON.stringify(CONTEXT_FIELD_OPTIONS.map((f) => f.id)),
    daily_send_cap: '30',
    dry_run: true,
    lsa_live_batch_approved: 'false',
    lsa_start_date: '2026-12-14',
    send_hour_local: '11',
    send_minute_local: '0',
    send_frequency: 'daily',
    send_weekday: '1',
    send_day_of_month: '1',
    send_window_minutes: '10',
    send_region_timezones: '',
    min_delay_sec: '60',
    max_delay_sec: '120',
    smtp_host: '',
    smtp_port: '587',
    smtp_secure: 'false',
    smtp_user: '',
    smtp_pass: '',
    smtp_from_name: 'Co-Ventech Outreach',
    smtp_from_email: 'outreach@coventech.example',
    imap_host: '',
    imap_port: '993',
    imap_secure: 'true',
    imap_user: '',
    imap_pass: '',
  });
  const [initialForm, setInitialForm] = useState(null);
  const [deepseekConfigured, setDeepseekConfigured] = useState(false);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [smtpPassConfigured, setSmtpPassConfigured] = useState(false);
  const [imapPassConfigured, setImapPassConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('prompt');
  const [senderAccounts, setSenderAccounts] = useState([]);
  const [accountBusy, setAccountBusy] = useState('');

  const time12 = to12Hour(form.send_hour_local);
  const minuteLocal = String(Math.min(59, Math.max(0, Number(form.send_minute_local) || 0))).padStart(2, '0');
  const frequency = form.send_frequency || 'daily';

  const setTime = (nextHour12, nextMeridiem, nextMinute) => {
    setForm({
      ...form,
      send_hour_local: String(to24Hour(nextHour12, nextMeridiem)),
      send_minute_local: String(nextMinute),
    });
  };

  useEffect(() => {
    api
      .getSettings()
      .then((data) => {
        setDeepseekConfigured(Boolean(data.deepseek_api_key_configured));
        setGeminiConfigured(Boolean(data.gemini_api_key_configured));
        setSmtpPassConfigured(Boolean(data.smtp_pass_configured));
        setImapPassConfigured(Boolean(data.imap_pass_configured));
        const merged = { ...form, ...data };
        setForm(merged);
        setInitialForm(merged);
      })
      .catch((err) => setError(err.message));
    api
      .listSenderAccounts()
      .then((res) => setSenderAccounts(res.accounts || []))
      .catch(() => {});
  }, []);

  const handleSave = async (event) => {
    event.preventDefault();
    setSaving(true);
    setSavedMsg('');
    setError('');
    try {
      const updates = {};
      if (initialForm) {
        for (const [key, value] of Object.entries(form)) {
          if (String(value) !== String(initialForm[key])) updates[key] = value;
        }
      } else {
        Object.assign(updates, form);
      }
      const res = await api.updateSettings(updates);
      setDeepseekConfigured(Boolean(res.settings?.deepseek_api_key_configured));
      setGeminiConfigured(Boolean(res.settings?.gemini_api_key_configured));
      setSmtpPassConfigured(Boolean(res.settings?.smtp_pass_configured));
      setImapPassConfigured(Boolean(res.settings?.imap_pass_configured));
      if (res.settings) {
        const merged = { ...form, ...res.settings };
        setForm(merged);
        setInitialForm(merged);
      }
      setSavedMsg('Settings saved to D1.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAccountUpdate = async (id, payload) => {
    setAccountBusy(id);
    setError('');
    try {
      const res = await api.updateSenderAccount(id, payload);
      setSenderAccounts(res.accounts || []);
      setSavedMsg('Sending account updated.');
    } catch (err) {
      setError(err.message);
    } finally {
      setAccountBusy('');
    }
  };

  const handleAccountTest = async (id) => {
    setAccountBusy(id);
    setError('');
    try {
      await api.testSenderAccount(id);
      setSavedMsg('Verification requested. The daemon will report the result.');
    } catch (err) {
      setError(err.message);
    } finally {
      setAccountBusy('');
    }
  };

  return (
    <div className="min-h-full bg-slate-900 px-6 py-6 text-slate-100">
      <form onSubmit={handleSave} className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
                <p className="text-xs text-slate-500">
                  AI prompting, send scheduling, and mail account configuration
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex items-center gap-1.5 rounded-xl border border-white/5 bg-slate-800/60 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-700"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to LSA leads
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        {savedMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
            {savedMsg}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex w-fit flex-wrap gap-1 rounded-xl border border-white/5 bg-slate-800/40 p-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'text-slate-400 hover:bg-slate-700/40 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <section
          className={`rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs ${
            activeTab === 'prompt' ? '' : 'hidden'
          }`}
        >
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300">
              <Cpu className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">AI Configuration & System Instructions</h2>
              <p className="text-[11px] text-slate-500">
                DeepSeek and Gemini with automatic fallback
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,18rem)_1fr]">
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-slate-400">Provider mode</span>
                <select
                  value={form.ai_provider}
                  onChange={(event) => setForm({ ...form, ai_provider: event.target.value })}
                  className={inputClass}
                >
                  <option value="auto">Auto — DeepSeek, then Gemini</option>
                  <option value="deepseek">DeepSeek only</option>
                  <option value="gemini">Gemini only</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">DeepSeek model</span>
                <select
                  value={form.ai_deepseek_model}
                  onChange={(event) => setForm({ ...form, ai_deepseek_model: event.target.value })}
                  className={inputClass}
                >
                  <option value="deepseek-flash">deepseek-flash (V4.1 Flash, default)</option>
                  <option value="deepseek-v4-pro">deepseek-v4-pro (deeper reasoning)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">Gemini model (fallback)</span>
                <select
                  value={form.ai_gemini_model}
                  onChange={(event) => setForm({ ...form, ai_gemini_model: event.target.value })}
                  className={inputClass}
                >
                  <option value="gemini-flash-lite-latest">gemini-flash-lite-latest</option>
                  <option value="gemini-flash-latest">gemini-flash-latest</option>
                  <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview</option>
                </select>
              </label>

              <div
                className={`rounded-xl border px-3 py-2.5 ${
                  deepseekConfigured || geminiConfigured
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      deepseekConfigured || geminiConfigured ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                  {deepseekConfigured || geminiConfigured ? 'AI: Active via Backend Env' : 'AI: Not Configured'}
                </div>
                <p className="mt-1 text-[11px] opacity-80">
                  DeepSeek: {deepseekConfigured ? 'configured' : 'missing'} · Gemini:{' '}
                  {geminiConfigured ? 'configured' : 'missing'}. Keys stay on the backend.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-slate-400">System instructions</span>
                <textarea
                  value={form.ai_system_instructions || ''}
                  onChange={(event) =>
                    setForm({ ...form, ai_system_instructions: event.target.value })
                  }
                  rows={5}
                  placeholder="Global tone, positioning, guardrails, and writing instructions for every generated sequence..."
                  className={`${inputClass} min-h-[8rem] resize-y`}
                />
              </label>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Email templates per step</span>
                  <span className="text-[10px] text-slate-500">
                    Placeholders: {'{{FirstName}}'} {'{{Company}}'} {'{{SenderName}}'} {'{{NextFollowUpDate}}'} {'{{CalendlyLink}}'}
                  </span>
                </div>
                {STEP_TEMPLATE_FIELDS.map((field, index) => (
                  <details
                    key={field.key}
                    className="rounded-lg border border-slate-700/50 bg-slate-900/50 px-3 py-2"
                    open={index === 0}
                  >
                    <summary className="cursor-pointer text-[11px] font-medium text-slate-300">
                      {field.label}
                    </summary>
                    <textarea
                      value={form[field.key] || ''}
                      onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}
                      rows={8}
                      placeholder="Leave empty to use the built-in default."
                      className={`${inputClass} mt-2 min-h-[10rem] resize-y font-mono text-[11px]`}
                    />
                  </details>
                ))}
                <span className="text-[11px] text-slate-500">
                  Each step uses its own template. The opt-out line is always appended if missing.
                </span>
              </div>

              <div className="space-y-3 border-t border-white/5 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-300">LSA A/B/C initial email versions</span>
                  <span className="text-[10px] text-slate-500">
                    Placeholders: [First Name] [Company] [Your Name] · saved changes update draft/active experiments
                  </span>
                </div>
                <label className="block space-y-1">
                  <span className="text-slate-400">Leads per version per day</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={form.ab_daily_per_variant ?? '10'}
                    onChange={(event) => setForm({ ...form, ab_daily_per_variant: event.target.value })}
                    className={inputClass}
                  />
                  <span className="block text-[11px] text-slate-500">
                    Daily LSA batch sends up to this many leads for each of A, B, and C.
                  </span>
                </label>
                {[
                  { name: 'A', label: 'Version A — Existing (subject left blank keeps AI subject)' },
                  { name: 'B', label: 'Version B — After-hours angle' },
                  { name: 'C', label: 'Version C — Cost-of-missed-leads angle' },
                ].map((v) => {
                  const lower = v.name.toLowerCase();
                  return (
                    <details
                      key={v.name}
                      className="rounded-lg border border-slate-700/50 bg-slate-900/50 px-3 py-2"
                      open={v.name === 'B'}
                    >
                      <summary className="cursor-pointer text-[11px] font-medium text-slate-300">
                        {v.label}
                      </summary>
                      <div className="mt-2 space-y-2">
                        <input
                          value={form[`ab_variant_${lower}_subject`] || ''}
                          onChange={(event) =>
                            setForm({ ...form, [`ab_variant_${lower}_subject`]: event.target.value })
                          }
                          placeholder={v.name === 'A' ? 'Blank = AI-written subject' : 'Subject line'}
                          className={inputClass}
                        />
                        <textarea
                          value={form[`ab_variant_${lower}_body`] || ''}
                          onChange={(event) =>
                            setForm({ ...form, [`ab_variant_${lower}_body`]: event.target.value })
                          }
                          rows={10}
                          placeholder="Leave empty to use the built-in default."
                          className={`${inputClass} min-h-[12rem] resize-y font-mono text-[11px]`}
                        />
                      </div>
                    </details>
                  );
                })}
              </div>

              <label className="block space-y-1">
                <span className="text-slate-400">Calendly link (used by {'{{CalendlyLink}}'})</span>
                <input
                  value={form.calendly_link || ''}
                  onChange={(event) => setForm({ ...form, calendly_link: event.target.value })}
                  placeholder="https://calendly.com/..."
                  className={inputClass}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-400">Sender name (email sign-off)</span>
                <input
                  value={form.email_sender_name || ''}
                  onChange={(event) => setForm({ ...form, email_sender_name: event.target.value })}
                  placeholder="Defaults to the SMTP from name"
                  className={inputClass}
                />
              </label>

              <div className="space-y-2 pt-2 border-t border-white/5">
                <span className="block text-slate-300 font-medium">Injected Context Fields</span>
                <p className="text-[11px] text-slate-500">
                  Select which account and contact fields are injected into the AI prompt.
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(() => {
                    let selectedFields = CONTEXT_FIELD_OPTIONS.map((f) => f.id);
                    try {
                      const parsed = JSON.parse(form.ai_injected_context_fields || '[]');
                      if (Array.isArray(parsed)) selectedFields = parsed;
                    } catch {
                      // fallback to all
                    }
                    return CONTEXT_FIELD_OPTIONS.map((field) => {
                      const checked = selectedFields.includes(field.id);
                      return (
                        <label
                          key={field.id}
                          className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700/50 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-slate-600"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? selectedFields.filter((id) => id !== field.id)
                                : [...selectedFields, field.id];
                              setForm({
                                ...form,
                                ai_injected_context_fields: JSON.stringify(next),
                              });
                            }}
                            className="accent-emerald-500"
                          />
                          <span>{field.label}</span>
                        </label>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-white/5">
                <span className="block text-slate-300 font-medium">Persona Guidance</span>
                <label className="block space-y-1">
                  <span className="text-slate-400">Slot 1 (Pain Owner)</span>
                  <textarea
                    rows={2}
                    value={form.ai_persona_slot1 || ''}
                    onChange={(event) => setForm({ ...form, ai_persona_slot1: event.target.value })}
                    className={`${inputClass} resize-y`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400">Slot 2 (Economic Buyer / Decision Maker)</span>
                  <textarea
                    rows={2}
                    value={form.ai_persona_slot2 || ''}
                    onChange={(event) => setForm({ ...form, ai_persona_slot2: event.target.value })}
                    className={`${inputClass} resize-y`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400">
                    Slot 3+ (Additional Contacts — supports {'{{slot}}'}, {'{{persona_label}}'}, {'{{role_title}}'})
                  </span>
                  <textarea
                    rows={2}
                    value={form.ai_persona_slot_other || ''}
                    onChange={(event) => setForm({ ...form, ai_persona_slot_other: event.target.value })}
                    className={`${inputClass} resize-y`}
                  />
                </label>
              </div>

              <div className="space-y-3 pt-2 border-t border-white/5">
                <span className="block text-slate-300 font-medium">Channel Constraints</span>
                <label className="block space-y-1">
                  <span className="text-slate-400">EMAIL Constraints</span>
                  <input
                    value={form.ai_email_constraints || ''}
                    onChange={(event) => setForm({ ...form, ai_email_constraints: event.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400">LINKEDIN Constraints</span>
                  <input
                    value={form.ai_linkedin_constraints || ''}
                    onChange={(event) => setForm({ ...form, ai_linkedin_constraints: event.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400">SMS / WhatsApp Constraints</span>
                  <input
                    value={form.ai_sms_constraints || ''}
                    onChange={(event) => setForm({ ...form, ai_sms_constraints: event.target.value })}
                    className={inputClass}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-3 border-t border-white/5 pt-4">
            <div>
              <span className="block text-slate-300 font-medium">Sending accounts</span>
              <p className="text-[11px] text-slate-500">
                Per-account daily caps, sender identity, and verification status. Credentials stay in
                Cloudflare secrets.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {senderAccounts.map((account) => (
                <div
                  key={account.id}
                  className={`rounded-xl border p-3 ${
                    account.last_error
                      ? 'border-rose-500/40 bg-rose-500/10'
                      : 'border-white/5 bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">{account.label}</div>
                      <div className="text-[11px] text-slate-500">
                        {account.from_email} · {account.provider === 'HOSTINGER_API' ? 'Hostinger API' : 'SMTP'}
                      </div>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] ${
                        account.active
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {account.active ? 'Active' : 'Paused'}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[10px] uppercase tracking-wide text-slate-500">From name</span>
                      <input
                        value={account.from_name || ''}
                        onChange={(event) =>
                          setSenderAccounts((prev) =>
                            prev.map((item) =>
                              item.id === account.id ? { ...item, from_name: event.target.value } : item
                            )
                          )
                        }
                        onBlur={(event) => handleAccountUpdate(account.id, { from_name: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] uppercase tracking-wide text-slate-500">Daily cap</span>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={account.daily_cap}
                        onChange={(event) =>
                          setSenderAccounts((prev) =>
                            prev.map((item) =>
                              item.id === account.id
                                ? { ...item, daily_cap: Number(event.target.value) }
                                : item
                            )
                          )
                        }
                        onBlur={(event) =>
                          handleAccountUpdate(account.id, { daily_cap: Number(event.target.value) })
                        }
                        className={inputClass}
                      />
                    </label>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span>
                      {account.sent_today || 0}/{account.daily_cap} sent today · {account.sent_total || 0} total
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAccountUpdate(account.id, { active: !account.active })}
                      disabled={accountBusy === account.id}
                      className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {account.active ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAccountTest(account.id)}
                      disabled={accountBusy === account.id}
                      className="rounded border border-emerald-500/40 px-2 py-0.5 text-[10px] text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
                    >
                      Test connection
                    </button>
                  </div>
                  {account.last_error && (
                    <p className="mt-2 text-[11px] text-rose-300">{account.last_error}</p>
                  )}
                  {account.last_verified_at && !account.last_error && (
                    <p className="mt-2 text-[10px] text-slate-500">
                      Verified {new Date(account.last_verified_at).toLocaleString()}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          className={`rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs ${
            activeTab === 'schedule' ? '' : 'hidden'
          }`}
        >
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/10 text-amber-300">
              <Gauge className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Sending Schedule</h2>
              <p className="text-[11px] text-slate-500">
                Controls when INITIAL emails enter the queue. Follow-ups still go out at +7/+14/+21 days from the sent INITIAL.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-slate-400">Frequency</span>
              <select
                value={frequency}
                onChange={(event) => setForm({ ...form, send_frequency: event.target.value })}
                className={inputClass}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>

            {frequency === 'weekly' && (
              <label className="block space-y-1">
                <span className="text-slate-400">Send on</span>
                <select
                  value={form.send_weekday ?? '1'}
                  onChange={(event) => setForm({ ...form, send_weekday: event.target.value })}
                  className={inputClass}
                >
                  {WEEKDAYS.map((day) => (
                    <option key={day.value} value={day.value}>
                      {day.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {frequency === 'monthly' && (
              <label className="block space-y-1">
                <span className="text-slate-400">Day of month</span>
                <select
                  value={form.send_day_of_month ?? '1'}
                  onChange={(event) => setForm({ ...form, send_day_of_month: event.target.value })}
                  className={inputClass}
                >
                  {Array.from({ length: 31 }, (_, index) => String(index + 1)).map((day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-slate-500">
                  Day 29–31 falls back to the last day of shorter months.
                </span>
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-slate-400">Daily Cap (emails/day)</span>
              <input
                type="number"
                value={form.daily_send_cap}
                onChange={(event) => setForm({ ...form, daily_send_cap: event.target.value })}
                className={inputClass}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-slate-400">LSA start date</span>
              <input
                type="date"
                value={form.lsa_start_date || ''}
                onChange={(event) => setForm({ ...form, lsa_start_date: event.target.value })}
                className={inputClass}
              />
              <span className="text-[11px] text-slate-500">
                The 04:00/06:00 UTC cron will not prepare new LSA leads before this date.
              </span>
            </label>
          </div>

          <div className="mt-4 rounded-xl border border-white/5 bg-slate-800/40 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(form.dry_run)}
                  onChange={(event) => setForm({ ...form, dry_run: event.target.checked })}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900"
                />
                DRY RUN — LSA sends go to the SMTP test inbox (max 3)
              </label>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] ${
                  String(form.lsa_live_batch_approved) === 'true'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                {String(form.lsa_live_batch_approved) === 'true'
                  ? 'Live batch approved'
                  : 'Live batch not approved'}
              </span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Daily LSA batch: 30 emails including follow-ups. Approve the first live batch from
              the LSA leads page.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/5 pt-4 sm:grid-cols-4">
            <label className="block space-y-1">
              <span className="text-slate-400">Send hour</span>
              <select
                value={time12.hour12}
                onChange={(event) =>
                  setTime(Number(event.target.value), time12.meridiem, Number(minuteLocal))
                }
                className={inputClass}
              >
                {Array.from({ length: 12 }, (_, index) => String(index + 1)).map((hour) => (
                  <option key={hour} value={hour}>
                    {hour}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">Minute</span>
              <select
                value={minuteLocal}
                onChange={(event) =>
                  setTime(time12.hour12, time12.meridiem, Number(event.target.value))
                }
                className={inputClass}
              >
                {Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0')).map((minute) => (
                  <option key={minute} value={minute}>
                    {minute}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">AM / PM</span>
              <select
                value={time12.meridiem}
                onChange={(event) =>
                  setTime(time12.hour12, event.target.value, Number(minuteLocal))
                }
                className={inputClass}
              >
                <option value="AM">AM</option>
                <option value="PM">PM</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">Jitter window (min)</span>
              <input
                type="number"
                min="0"
                max="60"
                value={form.send_window_minutes}
                onChange={(event) => setForm({ ...form, send_window_minutes: event.target.value })}
                className={inputClass}
              />
            </label>
            <p className="col-span-2 text-[11px] text-slate-500 sm:col-span-4">
              Sends at {time12.hour12}:{minuteLocal} {time12.meridiem} in each lead's local timezone,
              with up to {Number(form.send_window_minutes) || 0} min of random jitter. Stored as 24h{' '}
              {String(form.send_hour_local).padStart(2, '0')}:{minuteLocal}.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/5 pt-4 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-slate-400">Min Delay (sec)</span>
              <input
                type="number"
                value={form.min_delay_sec}
                onChange={(event) => setForm({ ...form, min_delay_sec: event.target.value })}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">Max Delay (sec)</span>
              <input
                type="number"
                value={form.max_delay_sec}
                onChange={(event) => setForm({ ...form, max_delay_sec: event.target.value })}
                className={inputClass}
              />
            </label>
          </div>
        </section>

        <section
          className={`rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs ${
            activeTab === 'smtp' ? '' : 'hidden'
          }`}
        >
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300">
              <Mail className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">SMTP / IMAP Mail Configuration</h2>
              <p className="text-[11px] text-slate-500">
                Used by the mail daemon. Queued email stays untouched until SMTP is configured.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-slate-400">SMTP Host</span>
              <input value={form.smtp_host} onChange={(event) => setForm({ ...form, smtp_host: event.target.value })} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">SMTP Port</span>
              <input value={form.smtp_port} onChange={(event) => setForm({ ...form, smtp_port: event.target.value })} className={inputClass} />
            </label>
            <label className="flex items-end gap-2 pb-2 text-slate-300">
              <input
                type="checkbox"
                checked={form.smtp_secure === true || form.smtp_secure === 'true'}
                onChange={(event) => setForm({ ...form, smtp_secure: event.target.checked })}
                className="accent-emerald-500"
              />
              SMTP Secure (TLS)
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">SMTP User</span>
              <input value={form.smtp_user} onChange={(event) => setForm({ ...form, smtp_user: event.target.value })} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">SMTP Password {smtpPassConfigured ? '(Configured)' : ''}</span>
              <input
                type="password"
                value={form.smtp_pass}
                onChange={(event) => setForm({ ...form, smtp_pass: event.target.value })}
                onFocus={(event) => event.target.select()}
                placeholder={smtpPassConfigured ? 'Leave masked value unchanged' : 'App password'}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">SMTP From Name</span>
              <input value={form.smtp_from_name} onChange={(event) => setForm({ ...form, smtp_from_name: event.target.value })} className={inputClass} />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-slate-400">SMTP From Email</span>
              <input type="email" value={form.smtp_from_email} onChange={(event) => setForm({ ...form, smtp_from_email: event.target.value })} className={inputClass} />
            </label>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/5 pt-4 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-slate-400">IMAP Host</span>
              <input value={form.imap_host} onChange={(event) => setForm({ ...form, imap_host: event.target.value })} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">IMAP Port</span>
              <input value={form.imap_port} onChange={(event) => setForm({ ...form, imap_port: event.target.value })} className={inputClass} />
            </label>
            <label className="flex items-end gap-2 pb-2 text-slate-300">
              <input
                type="checkbox"
                checked={form.imap_secure === true || form.imap_secure === 'true'}
                onChange={(event) => setForm({ ...form, imap_secure: event.target.checked })}
                className="accent-emerald-500"
              />
              IMAP Secure (TLS)
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">IMAP User</span>
              <input value={form.imap_user} onChange={(event) => setForm({ ...form, imap_user: event.target.value })} className={inputClass} />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-slate-400">IMAP Password {imapPassConfigured ? '(Configured)' : ''}</span>
              <input
                type="password"
                value={form.imap_pass}
                onChange={(event) => setForm({ ...form, imap_pass: event.target.value })}
                onFocus={(event) => event.target.select()}
                placeholder={imapPassConfigured ? 'Leave masked value unchanged' : 'App password'}
                className={inputClass}
              />
            </label>
          </div>
        </section>

        {activeTab === 'slack' ? <SlackSettingsPanel /> : null}
      </form>
    </div>
  );
}
