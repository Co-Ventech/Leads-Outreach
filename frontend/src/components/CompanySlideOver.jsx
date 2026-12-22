import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Phone,
  Globe,
  Sparkles,
  RotateCw,
  UserPlus,
  Mail,
  Linkedin,
  Smartphone,
  Copy,
  Check,
  Send,
  AlertCircle,
  Eye,
  Clock,
  MessageSquareReply,
  RefreshCw,
  Pencil,
  Target,
  Database,
  Loader2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { formatPriority } from '../lib/format.js';
import { STAGE_DEFS } from './PipelineBoard.jsx';

const STEPS = [
  { id: 'INITIAL', label: '1. Initial Outreach' },
  { id: 'FU_3D', label: '2. 3-Day Follow-Up' },
  { id: 'FU_7D', label: '3. 7-Day Follow-Up' },
  { id: 'FU_14D', label: '4. 14-Day Follow-Up' },
  { id: 'FU_21D', label: '5. 21-Day Follow-Up' },
];

const STEP_LABELS = {
  INITIAL: 'Initial',
  FU_3D: '3-Day FU',
  FU_7D: '7-Day FU',
  FU_14D: '14-Day FU',
  FU_21D: '21-Day FU',
  CUSTOM: 'Custom',
  REPLY: 'Reply',
};

const STATUS_LABEL = {
  DRAFT: 'Ready',
  QUEUED: 'Queued',
  SENDING: 'Sending',
  SENT: 'Sent',
  OPENED: 'Opened',
  REPLIED: 'Replied',
  FAILED: 'Failed',
  SKIPPED_MISSING_DATA: 'Skipped',
};

const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const REGION_TIMEZONES = {
  UAE: 'Asia/Dubai',
  KSA: 'Asia/Riyadh',
  PAKISTAN: 'Asia/Karachi',
  US: 'America/New_York',
  MENA_OTHER: 'Asia/Dubai',
};

const LOCATION_TIMEZONES = [
  [/\b(qatar|doha)\b/i, 'Asia/Qatar'],
  [/\b(egypt|cairo)\b/i, 'Africa/Cairo'],
  [/\b(bahrain|manama)\b/i, 'Asia/Bahrain'],
  [/\b(kuwait)\b/i, 'Asia/Kuwait'],
  [/\b(oman|muscat)\b/i, 'Asia/Muscat'],
  [/\b(jordan|amman)\b/i, 'Asia/Amman'],
  [/\b(lebanon|beirut)\b/i, 'Asia/Beirut'],
  [/\b(morocco|casablanca)\b/i, 'Africa/Casablanca'],
  [/\b(tunisia|tunis)\b/i, 'Africa/Tunis'],
];

function resolveCompanyTimezone(company) {
  if (!company) return null;
  const bucket = String(company.region_bucket || '').toUpperCase();
  const location = String(company.location_raw || '');
  if (bucket === 'MENA_OTHER' || bucket === 'UNCLASSIFIED' || !bucket) {
    for (const [pattern, tz] of LOCATION_TIMEZONES) {
      if (pattern.test(location)) return tz;
    }
  }
  return REGION_TIMEZONES[bucket] || null;
}

function formatScheduleSummary(settings) {
  if (!settings) return 'the configured local window';
  const hour24 = Number(settings.send_hour_local ?? 11);
  const minute = String(Math.max(0, Math.min(59, Number(settings.send_minute_local) || 0))).padStart(2, '0');
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const meridiem = hour24 >= 12 ? 'PM' : 'AM';
  const frequency = settings.send_frequency || 'daily';
  if (frequency === 'weekly') {
    const day = WEEKDAY_LABELS[Number(settings.send_weekday) || 0] || 'Monday';
    return `weekly on ${day} at ${hour12}:${minute} ${meridiem} local`;
  }
  if (frequency === 'monthly') {
    return `monthly on day ${Number(settings.send_day_of_month) || 1} at ${hour12}:${minute} ${meridiem} local`;
  }
  return `daily at ${hour12}:${minute} ${meridiem} local`;
}

function formatInTimezone(iso, timezone) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, timezone ? { timeZone: timezone } : undefined);
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function CompanySlideOver({
  companyId,
  initialContactId = null,
  highlightedReplyId = null,
  onClose,
  onStageChange,
  onCompanyUpdated,
}) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeContactId, setActiveContactId] = useState(initialContactId);
  const [dismissedHighlight, setDismissedHighlight] = useState(false);
  const replyRefs = useRef(new Map());
  const [activeStep, setActiveStep] = useState('INITIAL');
  const [customPrompt, setCustomPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [retargeting, setRetargeting] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [addingContact, setAddingContact] = useState(false);
  const [newContact, setNewContact] = useState({
    full_name: '',
    role_title: '',
    email: '',
    linkedin_url: '',
    personal_phone: '',
  });
  const [editingMsgId, setEditingMsgId] = useState(null);
  const [editDraft, setEditDraft] = useState({ subject: '', body: '', secondary_body: '' });
  const [editingCompany, setEditingCompany] = useState(false);
  const [companyForm, setCompanyForm] = useState({ signal_or_why: '', angle: '', company_phone: '', tier: '' });
  const [editingContact, setEditingContact] = useState(false);
  const [contactForm, setContactForm] = useState({
    full_name: '',
    role_title: '',
    email: '',
    linkedin_url: '',
    personal_phone: '',
  });
  const [editingLead, setEditingLead] = useState(false);
  const [leadForm, setLeadForm] = useState(null);
  const [savingLead, setSavingLead] = useState(false);
  const [drawerTab, setDrawerTab] = useState('active');
  const [regenPromptOpen, setRegenPromptOpen] = useState(false);
  const [regenPrompt, setRegenPrompt] = useState('');
  const [regeneratingStep, setRegeneratingStep] = useState(false);
  const [resendingId, setResendingId] = useState(null);
  const [smtpConfigured, setSmtpConfigured] = useState(null);
  const [scheduleSettings, setScheduleSettings] = useState(null);
  const [sendModal, setSendModal] = useState(null);
  const [sendAllOpen, setSendAllOpen] = useState(false);
  const [sendAllSelected, setSendAllSelected] = useState([]);
  const [sendingAll, setSendingAll] = useState(false);
  const [historyPersonaId, setHistoryPersonaId] = useState(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(1);
  const [error, setError] = useState('');

  const loadDetail = async () => {
    setLoading(true);
    try {
      const data = await api.getCompany(companyId);
      setDetail(data);
      if (initialContactId && data.contacts?.some((c) => c.id === initialContactId)) {
        setActiveContactId(initialContactId);
      } else if (data.contacts?.length > 0 && !data.contacts.some((c) => c.id === activeContactId)) {
        setActiveContactId(data.contacts[0].id);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setDismissedHighlight(false);
    loadDetail();
  }, [companyId, initialContactId, highlightedReplyId]);

  useEffect(() => {
    if (!highlightedReplyId || !detail) return;
    const timer = setTimeout(() => {
      const el = replyRefs.current.get(highlightedReplyId);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [highlightedReplyId, detail, activeContactId]);

  useEffect(() => {
    api
      .getSettings()
      .then((settings) => {
        setScheduleSettings(settings);
        setSmtpConfigured(
          Boolean(settings.smtp_host && settings.smtp_user && settings.smtp_pass_configured)
        );
      })
      .catch(() => setSmtpConfigured(false));
  }, []);

  if (!detail && loading) {
    return (
      <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-xs">
        <div className="w-full max-w-4xl border-l border-slate-700/60 bg-slate-900 p-8 text-sm text-slate-400">
          Loading company intelligence...
        </div>
      </div>
    );
  }

  if (!detail) return null;

  const { company, contacts, messages } = detail;
  const companyTimezone = resolveCompanyTimezone(company);
  const activeContact = contacts.find((c) => c.id === activeContactId) || contacts[0] || null;
  const activeContactMessages = messages
    .filter(
      (message) =>
        message.contact_id === activeContact?.id &&
        message.direction === 'OUTBOUND' &&
        ['DRAFT', 'QUEUED', 'SENDING', 'SKIPPED_MISSING_DATA'].includes(message.status)
    )
    .sort(
      (a, b) =>
        new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
  const stepMessages = activeContactMessages.filter((message) => message.step === activeStep);
  const sentStepEmail =
    messages
      .filter(
        (message) =>
          message.contact_id === activeContact?.id &&
          message.direction === 'OUTBOUND' &&
          message.channel === 'EMAIL' &&
          message.step === activeStep &&
          ['SENT', 'OPENED', 'REPLIED', 'FAILED'].includes(message.status)
      )
      .sort(
        (a, b) =>
          new Date(b.sent_at || b.created_at || 0).getTime() -
          new Date(a.sent_at || a.created_at || 0).getTime()
      )[0] || null;
  const waDigits = String(activeContact?.personal_phone || '').replace(/[^0-9]/g, '');
  const inboundReplies = messages.filter((message) => message.direction === 'INBOUND');
  const activeContactInboundReplies = inboundReplies.filter(
    (message) => message.contact_id === activeContact?.id
  );
  const highlightedReply =
    !dismissedHighlight && highlightedReplyId
      ? inboundReplies.find((m) => m.id === highlightedReplyId) || null
      : null;
  const timeOf = (message) =>
    new Date(message?.sent_at || message?.replied_at || message?.created_at || 0).getTime();
  const latestMessage = (contactId, channel) =>
    messages
      .filter(
        (message) =>
          message.contact_id === contactId &&
          message.direction === 'OUTBOUND' &&
          message.channel === channel &&
          message.step === activeStep
      )
      .sort(
        (a, b) =>
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      )[0] || null;
  const historyPersona =
    contacts.find((contact) => contact.id === historyPersonaId) || activeContact || contacts[0] || null;

  const buildExchanges = (personaId) => {
    if (!personaId) return [];
    const outbound = messages
      .filter(
        (message) =>
          message.contact_id === personaId &&
          message.direction === 'OUTBOUND' &&
          ['SENT', 'OPENED', 'REPLIED', 'FAILED'].includes(message.status)
      )
      .sort((a, b) => timeOf(a) - timeOf(b));
    const inbound = messages
      .filter((message) => message.contact_id === personaId && message.direction === 'INBOUND')
      .sort((a, b) => timeOf(a) - timeOf(b));

    const usedReplies = new Set();
    const exchanges = [];
    for (const sent of [...outbound].reverse()) {
      const sentAt = timeOf(sent);
      const reply = inbound.find(
        (message) => !usedReplies.has(message.id) && timeOf(message) >= sentAt
      );
      if (reply) usedReplies.add(reply.id);
      exchanges.push({ sent, reply: reply || null });
    }
    for (const reply of inbound) {
      if (!usedReplies.has(reply.id)) exchanges.push({ sent: null, reply });
    }
    return exchanges.sort(
      (a, b) => timeOf(b.reply || b.sent) - timeOf(a.reply || a.sent)
    );
  };

  const personaExchanges = buildExchanges(historyPersona?.id);
  const historyPageCount = Math.max(1, Math.ceil(personaExchanges.length / historyPageSize));
  const safeHistoryPage = Math.min(historyPage, historyPageCount);
  const pageExchanges = personaExchanges.slice(
    (safeHistoryPage - 1) * historyPageSize,
    safeHistoryPage * historyPageSize
  );
  const stepLabel = STEPS.find((step) => step.id === activeStep)?.label || activeStep;
  const sendAllCandidates = contacts.map((contact) => ({
    contact,
    email: latestMessage(contact.id, 'EMAIL'),
    linkedin: latestMessage(contact.id, 'LINKEDIN'),
    sms: latestMessage(contact.id, 'SMS'),
  }));

  const stepCompletion = STEPS.map((step) =>
    messages.some(
      (message) =>
        message.contact_id === activeContact?.id &&
        message.step === step.id &&
        message.direction === 'OUTBOUND' &&
        ['SENT', 'OPENED', 'REPLIED'].includes(message.status)
    )
  );

  const handleGenerateSequence = async () => {
    if (!activeContact) return;
    setGenerating(true);
    setError('');
    try {
      await api.generateSequence(activeContact.id, {
        custom_prompt: customPrompt || undefined,
      });
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const openLeadEditor = () => {
    const p1 = contacts.find((contact) => Number(contact.persona_slot) === 1) || {};
    const p2 = contacts.find((contact) => Number(contact.persona_slot) === 2) || {};
    setLeadForm({
      company_name: company.company_name || '',
      website: company.website || '',
      sector: company.sector || '',
      sub_sector: company.sub_sector || '',
      location_raw: company.location_raw || '',
      company_phone: company.company_phone || '',
      signal_or_why: company.signal_or_why || '',
      angle: company.angle || '',
      persona1: {
        full_name: p1.full_name || '',
        role_title: p1.role_title || '',
        email: p1.email || '',
        linkedin_url: p1.linkedin_url || '',
        personal_phone: p1.personal_phone || '',
      },
      persona2: {
        full_name: p2.full_name || '',
        role_title: p2.role_title || '',
        email: p2.email || '',
        linkedin_url: p2.linkedin_url || '',
        personal_phone: p2.personal_phone || '',
      },
    });
    setEditingLead(true);
  };

  const updateLeadField = (field, value) => {
    setLeadForm((prev) => ({ ...prev, [field]: value }));
  };

  const updatePersonaField = (slot, field, value) => {
    setLeadForm((prev) => ({
      ...prev,
      [`persona${slot}`]: { ...prev[`persona${slot}`], [field]: value },
    }));
  };

  const handleSaveLead = async (event) => {
    event.preventDefault();
    if (!leadForm) return;
    setSavingLead(true);
    setError('');
    try {
      await api.updateCompany(company.id, {
        company_name: leadForm.company_name,
        website: leadForm.website,
        sector: leadForm.sector,
        sub_sector: leadForm.sub_sector,
        location_raw: leadForm.location_raw,
        company_phone: leadForm.company_phone,
        signal_or_why: leadForm.signal_or_why,
        angle: leadForm.angle,
      });
      for (const slot of [1, 2]) {
        const existing = contacts.find((contact) => Number(contact.persona_slot) === slot);
        const payload = leadForm[`persona${slot}`];
        if (existing) {
          await api.updateContact(existing.id, payload);
        } else if (Object.values(payload).some((value) => String(value || '').trim())) {
          await api.addContact(company.id, { persona_slot: slot, ...payload });
        }
      }
      setEditingLead(false);
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingLead(false);
    }
  };

  const handleRegenerateStep = async () => {
    if (!activeContact) return;
    setRegeneratingStep(true);
    setError('');
    try {
      await api.regenerateStep(activeContact.id, activeStep, regenPrompt);
      setRegenPromptOpen(false);
      setRegenPrompt('');
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setRegeneratingStep(false);
    }
  };

  const handleCopyMessage = (message) => {
    const text =
      message.channel === 'EMAIL'
        ? `Subject: ${message.subject || ''}\n\n${message.body || ''}`
        : message.body || '';
    copyText(text, `${message.id}-copy`);
  };

  const handleSend = (message) => {
    if (message.channel === 'EMAIL' && smtpConfigured !== false) {
      handleApproveEmail(message.id);
      return;
    }
    setSendModal(message);
  };

  const openSendAll = () => {
    const preselected =
      smtpConfigured === false
        ? []
        : sendAllCandidates
            .map(({ email }) => (email?.status === 'DRAFT' ? email.id : null))
            .filter(Boolean);
    setSendAllSelected(preselected);
    setSendAllOpen(true);
  };

  const toggleSendAllMessage = (id) => {
    setSendAllSelected((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]
    );
  };

  const handleConfirmSendAll = async () => {
    if (!sendAllSelected.length) return;
    setSendingAll(true);
    setError('');
    try {
      await api.sendAll(company.id, sendAllSelected);
      setSendAllOpen(false);
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSendingAll(false);
    }
  };

  const autoSizeTextarea = (element) => {
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.max(260, element.scrollHeight)}px`;
  };

  const handleRetarget = async () => {
    setRetargeting(true);
    setError('');
    try {
      await api.retargetCompany(company.id);
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setRetargeting(false);
    }
  };

  const handleAddContact = async (e) => {
    e.preventDefault();
    const res = await api.addContact(company.id, newContact);
    setAddingContact(false);
    setNewContact({ full_name: '', role_title: '', email: '', linkedin_url: '', personal_phone: '' });
    setActiveContactId(res.contact.id);
    await loadDetail();
    onCompanyUpdated();
  };

  const handleSaveMessageEdit = async (msgId) => {
    await api.updateMessage(msgId, editDraft);
    setEditingMsgId(null);
    await loadDetail();
  };

  const handleRegenerateMessage = async (msgId) => {
    await api.updateMessage(msgId, { regenerate: true, custom_prompt_used: customPrompt || undefined });
    await loadDetail();
  };

  const handleApproveEmail = async (msgId) => {
    await api.approveEmail(msgId);
    await loadDetail();
    onCompanyUpdated();
  };

  const handleResendEmail = async (message) => {
    setResendingId(message.id);
    setError('');
    try {
      await api.resendEmail(message.id);
      setActiveContactId(message.contact_id);
      setActiveStep(message.step);
      setDrawerTab('active');
      await loadDetail();
      onCompanyUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setResendingId(null);
    }
  };

  const handleSaveCompanyEdit = async (e) => {
    e.preventDefault();
    await api.updateCompany(company.id, companyForm);
    setEditingCompany(false);
    await loadDetail();
    onCompanyUpdated();
  };

  const handleSaveContactEdit = async (e) => {
    e.preventDefault();
    if (!activeContact) return;
    await api.updateContact(activeContact.id, contactForm);
    setEditingContact(false);
    await loadDetail();
    onCompanyUpdated();
  };

  const copyText = (text, key) => {
    navigator.clipboard.writeText(text || '');
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const hiddenMetadataKeys = new Set([
    'angle',
    'signal',
    'why',
    'signal_or_why',
    'arabic',
    'arabic_name',
    'readiness_score',
    'readiness_badge',
    'priority',
    'priority_tier',
    'tier',
  ]);
  const customContextEntries = Object.entries(company.custom_context || {}).filter(
    ([key]) =>
      !hiddenMetadataKeys.has(String(key).toLowerCase().trim().replace(/\s+/g, '_'))
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/65 backdrop-blur-xs" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-5xl flex-col border-l border-slate-700/60 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/5 bg-slate-900/95 px-7 py-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight text-slate-100">{company.company_name}</h2>
              {company.arabic_name && (
                <span className="rounded bg-slate-800/60 px-2 py-0.5 text-xs text-slate-300 border border-white/5" dir="rtl">
                  {company.arabic_name}
                </span>
              )}
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/30">
                {company.region_bucket}
              </span>
              {formatPriority(company.tier) && (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 border border-amber-500/30">
                  {formatPriority(company.tier)}
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <span>{company.sector}{company.sub_sector ? ` · ${company.sub_sector}` : ''}</span>
              {company.website && (
                <a
                  href={`https://${company.website}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <Globe className="h-3.5 w-3.5" />
                  {company.website}
                </a>
              )}
              {company.company_phone && (
                <span
                  className="flex items-center gap-1 rounded bg-slate-800/60 px-2 py-0.5 text-slate-300 border border-white/5"
                  title="Main Switchboard — Call Only, Excluded from SMS Generation"
                >
                  <Phone className="h-3 w-3 text-amber-400" />
                  HQ Switchboard: {company.company_phone} (No SMS)
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={company.pipeline_stage}
              onChange={(e) => onStageChange(company, e.target.value, loadDetail)}
              className="rounded-lg border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-100"
            >
              {STAGE_DEFS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={editingLead ? () => setEditingLead(false) : openLeadEditor}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Pencil className="h-3.5 w-3.5" />
              {editingLead ? 'Close Editor' : 'Edit Lead'}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4" />
              {error}
            </div>
          )}

          {editingLead && leadForm && (
            <form
              onSubmit={handleSaveLead}
              className="space-y-4 rounded-xl border border-emerald-500/30 bg-slate-800/50 p-5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-emerald-200">Edit Lead</h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingLead(false)}
                    className="rounded-lg border border-slate-700/60 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLead}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {savingLead ? 'Saving...' : 'Save Lead'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {[
                  ['company_name', 'Company Name'],
                  ['website', 'Website'],
                  ['sector', 'Sector'],
                  ['sub_sector', 'Sub-Sector'],
                  ['location_raw', 'Location'],
                  ['company_phone', 'Company Phone (No SMS)'],
                  ['signal_or_why', 'Signal / Why'],
                  ['angle', 'Outreach Angle'],
                ].map(([field, label]) => (
                  <label key={field} className="block space-y-1">
                    <span className="text-slate-400">{label}</span>
                    <input
                      value={leadForm[field]}
                      onChange={(e) => updateLeadField(field, e.target.value)}
                      className="w-full rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2 text-slate-100"
                    />
                  </label>
                ))}
              </div>

              {[1, 2].map((slot) => (
                <div key={slot} className="rounded-lg border border-white/5 bg-slate-800/40 p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Persona {slot} {slot === 1 ? '(Pain Owner)' : '(Decision Maker)'}
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {[
                      ['full_name', 'Full Name'],
                      ['role_title', 'Role / Title'],
                      ['email', 'Email'],
                      ['linkedin_url', 'LinkedIn URL'],
                      ['personal_phone', 'Personal Mobile (SMS)'],
                    ].map(([field, label]) => (
                      <label key={field} className="block space-y-1">
                        <span className="text-slate-400">{label}</span>
                        <input
                          value={leadForm[`persona${slot}`][field]}
                          onChange={(e) => updatePersonaField(slot, field, e.target.value)}
                          className="w-full rounded-lg border border-slate-700/60 bg-slate-800/60 px-3 py-2 text-slate-100"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </form>
          )}

          {highlightedReply && (
            <div className="rounded-xl border border-teal-400/40 bg-teal-500/10 p-4 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-teal-200">
                  <MessageSquareReply className="h-4 w-4 text-teal-300" />
                  New reply — {highlightedReply.subject || 'Inbound email'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const el = replyRefs.current.get(highlightedReply.id);
                      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    className="rounded-md border border-teal-400/30 bg-teal-500/15 px-2 py-0.5 text-[11px] text-teal-200 hover:bg-teal-500/25"
                  >
                    Jump to thread
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedHighlight(true)}
                    className="text-zinc-400 hover:text-zinc-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="whitespace-pre-wrap text-zinc-200">
                {highlightedReply.clean_body || highlightedReply.body}
              </p>
            </div>
          )}

          {['PIP', 'PIP_MISSING', 'PIP_GENERAL'].includes(company.pipeline_stage) && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-rose-200">
                    {company.pipeline_stage === 'PIP_GENERAL'
                      ? 'PIP · General Reach (Company Phone / General Inbox / WhatsApp)'
                      : company.pipeline_stage === 'PIP_MISSING'
                        ? 'PIP · Missing Data (No Reach Channel Yet)'
                        : 'PIP — Parked Lead'}
                  </h3>
                  <p className="mt-1 max-w-2xl text-slate-400">
                    Backfill missing persona/channel fields with Edit Lead, then start this lead in
                    the pipeline. Retargeting resets to New Leads and generates fresh per-persona
                    drafts using the prior outreach history.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRetarget}
                  disabled={retargeting}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  <RotateCw className={`h-3.5 w-3.5 ${retargeting ? 'animate-spin' : ''}`} />
                  {retargeting ? 'Retargeting...' : 'Start in Pipeline / Retarget'}
                </button>
              </div>
            </div>
          )}

          {(company.import_status === 'INCOMPLETE_PIP' ||
            (company.missing_fields_log || []).length > 0) && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold uppercase tracking-wider text-amber-300">
                  Missing Data & Import Audit History
                </h3>
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                  {company.import_status === 'INCOMPLETE_PIP' ? 'INCOMPLETE PIP' : 'COMPLETE'}
                </span>
              </div>
              <p className="mt-1 text-slate-400">
                Imported
                {company.created_at
                  ? ` on ${new Date(company.created_at).toLocaleDateString()}`
                  : ' from tracker'}{' '}
                — missing data recorded at import:
              </p>
              {(company.missing_fields_log || []).length === 0 ? (
                <p className="mt-2 text-slate-500">No missing-field items recorded.</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(company.missing_fields_log || []).map((field) => (
                    <span
                      key={field}
                      className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200"
                    >
                      {field}
                    </span>
                  ))}
                </div>
              )}
              {highlightedReply && (
            <div className="rounded-xl border border-teal-400/40 bg-teal-500/10 p-4 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-teal-200">
                  <MessageSquareReply className="h-4 w-4 text-teal-300" />
                  New reply — {highlightedReply.subject || 'Inbound email'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const el = replyRefs.current.get(highlightedReply.id);
                      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    className="rounded-md border border-teal-400/30 bg-teal-500/15 px-2 py-0.5 text-[11px] text-teal-200 hover:bg-teal-500/25"
                  >
                    Jump to thread
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedHighlight(true)}
                    className="text-zinc-400 hover:text-zinc-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="whitespace-pre-wrap text-zinc-200">
                {highlightedReply.clean_body || highlightedReply.body}
              </p>
            </div>
          )}

          {company.pipeline_stage === 'PIP' && (
                <p className="mt-2 text-[11px] text-slate-500">
                  Use Edit Lead to fill missing fields, then click Start in Pipeline / Retarget.
                </p>
              )}
            </div>
          )}

          {/* Intelligence & Rare Custom Context */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div
              className={`rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs space-y-2 ${
                customContextEntries.length === 0 ? 'lg:col-span-2' : ''
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300">
                  <Target className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-slate-100">Signal & Outreach Angle</div>
                  <div className="text-[11px] text-slate-500">The “why now” behind this lead</div>
                </div>
              </div>
              <div className="border-t border-white/5 pt-2">
                <span className="text-slate-400">Signal / Why: </span>
                <span className="text-slate-100">{company.signal_or_why || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400">Angle: </span>
                <span className="text-slate-100">{company.angle || '—'}</span>
              </div>
              {company.pip_note && (
                <div className="rounded bg-rose-500/10 px-2.5 py-1.5 text-rose-300 border border-rose-500/20">
                  <strong>PIP Note:</strong> {company.pip_note}
                </div>
              )}
              {company.closed_outcome && (
                <div className="rounded bg-emerald-500/10 px-2.5 py-1.5 text-emerald-300 border border-emerald-500/20">
                  <strong>Closed Outcome:</strong> {company.closed_outcome}
                </div>
              )}
            </div>

            {customContextEntries.length > 0 && (
              <div className="rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs">
                <div className="mb-3 flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300">
                    <Database className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-100">Preserved Tracker Metadata</div>
                    <div className="text-[11px] text-slate-500">Rare import columns retained for context</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {customContextEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded-md border border-slate-700/60 bg-slate-800/40 px-2 py-1 text-[11px] text-slate-200"
                    >
                      <span className="text-slate-400">{k}:</span> {String(v)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="inline-flex rounded-xl border border-white/5 bg-slate-800/40 p-1">
            <button
              type="button"
              onClick={() => setDrawerTab('active')}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
                drawerTab === 'active'
                  ? 'bg-slate-700 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Active Outreach ({stepMessages.length})
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('history')}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
                drawerTab === 'history'
                  ? 'bg-slate-700 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              History ({personaExchanges.length})
            </button>
          </div>

          {drawerTab === 'active' && (
            <div className="rounded-xl border border-white/5 bg-slate-800/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                {contacts.map((ct) => {
                  const selected = ct.id === activeContact?.id;
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => setActiveContactId(ct.id)}
                      className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                        selected
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/5 bg-slate-800/40 text-slate-300 hover:border-slate-700/60'
                      }`}
                    >
                      <div className="font-semibold">
                        Slot {ct.persona_slot}: {ct.full_name || 'Unnamed'}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {ct.persona_label} · {ct.role_title || 'No title'}
                      </div>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setAddingContact((v) => !v)}
                  className="flex items-center gap-1 rounded-lg border border-dashed border-slate-700/60 px-3 py-2 text-xs text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add Contact Slot
                </button>
              </div>
            </div>

            {addingContact && (
              <form onSubmit={handleAddContact} className="mt-3 grid grid-cols-1 gap-2.5 rounded-lg border border-white/5 bg-slate-800/40 p-3 text-xs sm:grid-cols-5">
                <input
                  placeholder="Full Name *"
                  required
                  value={newContact.full_name}
                  onChange={(e) => setNewContact({ ...newContact, full_name: e.target.value })}
                  className="rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                />
                <input
                  placeholder="Role / Title"
                  value={newContact.role_title}
                  onChange={(e) => setNewContact({ ...newContact, role_title: e.target.value })}
                  className="rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                />
                <input
                  placeholder="Email"
                  value={newContact.email}
                  onChange={(e) => setNewContact({ ...newContact, email: e.target.value })}
                  className="rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                />
                <input
                  placeholder="LinkedIn URL"
                  value={newContact.linkedin_url}
                  onChange={(e) => setNewContact({ ...newContact, linkedin_url: e.target.value })}
                  className="rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                />
                <div className="flex gap-1.5">
                  <input
                    placeholder="Personal Mobile"
                    value={newContact.personal_phone}
                    onChange={(e) => setNewContact({ ...newContact, personal_phone: e.target.value })}
                    className="w-full rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {activeContact && (
              <div className="mt-4 space-y-4">
                {/* Active Contact Channels */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className={`rounded-lg border px-3 py-2 ${activeContact.has_email ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-white/5 bg-slate-800/40'}`}>
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                      <Mail className="h-3 w-3" /> Email
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-slate-200">
                        {activeContact.email || 'Not provided'}
                      </span>
                      {activeContact.email && (
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => copyText(activeContact.email, `${activeContact.id}-email-pill`)}
                            className="rounded border border-slate-700/60 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              window.location.href = `mailto:${activeContact.email}`;
                            }}
                            className="rounded border border-emerald-500/40 px-1.5 py-0.5 text-[10px] text-emerald-300 hover:bg-emerald-500/10"
                          >
                            Open
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className={`rounded-lg border px-3 py-2 ${activeContact.has_linkedin ? 'border-sky-500/40 bg-sky-500/10' : 'border-white/5 bg-slate-800/40'}`}>
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                      <Linkedin className="h-3 w-3" /> LinkedIn
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-slate-200">
                        {activeContact.linkedin_url || 'Not provided'}
                      </span>
                      {activeContact.linkedin_url && (
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => copyText(activeContact.linkedin_url, `${activeContact.id}-li-pill`)}
                            className="rounded border border-slate-700/60 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              window.open(activeContact.linkedin_url, '_blank', 'noopener,noreferrer')
                            }
                            className="rounded border border-sky-500/40 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/10"
                          >
                            Open
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className={`rounded-lg border px-3 py-2 ${activeContact.has_personal_phone ? 'border-violet-500/40 bg-violet-500/10' : 'border-white/5 bg-slate-800/40'}`}>
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                      <Smartphone className="h-3 w-3" /> Personal Phone
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-slate-200">
                        {activeContact.personal_phone || 'Not provided (SMS blocked)'}
                      </span>
                      {activeContact.personal_phone && (
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => copyText(activeContact.personal_phone, `${activeContact.id}-phone-pill`)}
                            className="rounded border border-slate-700/60 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const digits = String(activeContact.personal_phone).replace(/[^0-9]/g, '');
                              if (digits) window.open(`https://wa.me/${digits}`, '_blank', 'noopener,noreferrer');
                            }}
                            className="rounded border border-violet-500/40 px-1.5 py-0.5 text-[10px] text-violet-300 hover:bg-violet-500/10"
                          >
                            Open
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/5 bg-slate-800/40 p-3 text-xs sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Qualification
                    </span>
                    <select
                      value={activeContact.qualification_status || 'Pending'}
                      onChange={async (event) => {
                        await api.updateContact(activeContact.id, {
                          qualification_status: event.target.value,
                        });
                        await loadDetail();
                        onCompanyUpdated();
                      }}
                      className="w-full rounded-lg border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Qualified">Qualified</option>
                      <option value="Not Qualified">Not Qualified</option>
                    </select>
                  </label>
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      await api.updateCompany(company.id, {
                        timezone: data.get('timezone') || null,
                        send_hour_local:
                          data.get('send_hour_local') === ''
                            ? null
                            : Number(data.get('send_hour_local')),
                        send_minute_local:
                          data.get('send_minute_local') === ''
                            ? null
                            : Number(data.get('send_minute_local')),
                      });
                      await loadDetail();
                      onCompanyUpdated();
                    }}
                    className="space-y-1"
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Send time (local)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        name="timezone"
                        defaultValue={company.timezone || resolveCompanyTimezone(company) || ''}
                        placeholder="America/New_York"
                        className="min-w-[9rem] flex-1 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2 py-1.5 text-[11px] text-slate-100"
                      />
                      <input
                        name="send_hour_local"
                        type="number"
                        min="0"
                        max="23"
                        defaultValue={company.send_hour_local ?? ''}
                        placeholder="11"
                        className="w-14 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2 py-1.5 text-[11px] text-slate-100"
                      />
                      <input
                        name="send_minute_local"
                        type="number"
                        min="0"
                        max="59"
                        defaultValue={company.send_minute_local ?? ''}
                        placeholder="00"
                        className="w-14 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2 py-1.5 text-[11px] text-slate-100"
                      />
                      <button
                        type="submit"
                        className="rounded-lg border border-emerald-500/40 px-2 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/10"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/5 bg-slate-800/40 p-3 text-xs">
                  <input
                    type="text"
                    value={customPrompt}
                    onChange={(e) => setCustomPrompt(e.target.value)}
                    placeholder="Optional Gemini instructions — tone, focus, key selling points..."
                    className="min-w-[16rem] flex-1 rounded-lg border border-slate-700/60 bg-slate-800/60 px-3 py-2 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleGenerateSequence}
                    disabled={generating}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {generating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {generating ? 'Drafting 4-Step Sequence...' : 'Generate 4-Step Sequence'}
                  </button>
                </div>

                {/* Visual 4-Step Pipeline */}
                <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-white/5 bg-slate-800/40 p-3">
                  {STEPS.map((st, index) => {
                    const active = activeStep === st.id;
                    const completed = stepCompletion[index];
                    return (
                      <React.Fragment key={st.id}>
                        <button
                          type="button"
                          onClick={() => setActiveStep(st.id)}
                          className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                            active
                              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100'
                              : completed
                                ? 'border-emerald-500/30 bg-slate-800/50 text-emerald-300'
                                : 'border-slate-500/70 bg-slate-800/80 text-slate-200 hover:border-slate-400/70 hover:bg-slate-700/70'
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold ${
                              completed
                                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                                : active
                                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                                  : 'border-slate-500/70 bg-slate-800/80 text-slate-200'
                            }`}
                          >
                            {completed ? <Check className="h-3 w-3" /> : index + 1}
                          </span>
                          {st.label}
                        </button>
                        {index < STEPS.length - 1 && (
                          <div
                            className={`h-px w-5 shrink-0 ${
                              completed ? 'bg-emerald-500/60' : 'bg-slate-600/70'
                            }`}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-slate-800/40 px-3 py-2">
                  <span className="text-xs font-semibold text-slate-300">{stepLabel}</span>
                  <button
                    type="button"
                    onClick={openSendAll}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                  >
                    <Send className="h-3 w-3" /> Send All
                  </button>
                </div>

                {/* 3 Channel Cards for Selected Step */}
                {generating ? (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-emerald-500/20 bg-slate-800/40 p-10 text-center">
                    <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-slate-100">
                        Generating 4-Step Sequence...
                      </div>
                      <div className="text-xs text-slate-400">
                        Drafting Email, LinkedIn, and SMS messages for{' '}
                        <strong>{activeContact.full_name || `Slot ${activeContact.persona_slot}`}</strong>.
                      </div>
                    </div>
                  </div>
                ) : stepMessages.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/5 bg-slate-800/30 p-8 text-center text-xs text-slate-400">
                    No drafts yet for <strong>{activeContact.full_name || `Slot ${activeContact.persona_slot}`}</strong>.
                    Click <strong>Generate 4-Step Sequence</strong> above.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    {['EMAIL', 'LINKEDIN', 'SMS'].map((channel) => {
                      const msg = stepMessages.find((m) => m.channel === channel);
                      const sentEmail = channel === 'EMAIL' ? sentStepEmail : null;
                      if (!msg && !sentEmail) return null;
                      if (!msg) {
                        return (
                          <div
                            key={`sent-${sentEmail.id}`}
                            className="flex flex-col justify-between rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs"
                          >
                            <div className="space-y-3">
                              <div className="flex items-center justify-between">
                                <span className="flex items-center gap-2 font-semibold text-slate-200">
                                  <Mail className="h-4 w-4 text-emerald-300" />
                                  EMAIL
                                  {sentEmail.variant_name && (
                                    <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                      Version {sentEmail.variant_name}
                                    </span>
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(sentEmail)}
                                  title="Copy email"
                                  className="rounded-lg border border-white/5 bg-slate-800/60 p-1.5 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                                >
                                  {copiedId === `${sentEmail.id}-copy` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                              {sentEmail.subject && (
                                <div className="rounded bg-slate-800/60 px-2.5 py-1.5 font-medium text-slate-200 border border-white/5">
                                  Subject: {sentEmail.subject}
                                </div>
                              )}
                              <div className="whitespace-pre-wrap rounded bg-slate-800/50 p-2.5 text-slate-300 border border-white/5">
                                {sentEmail.body}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Already dispatched. Create a new draft to fix the address or copy, then queue it again.
                              </div>
                            </div>
                            <div className="mt-auto border-t border-slate-800/80 pt-3">
                              <button
                                type="button"
                                onClick={() => handleResendEmail(sentEmail)}
                                disabled={resendingId === sentEmail.id}
                                className="flex w-full items-center justify-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                              >
                                <RefreshCw className={`h-3 w-3 ${resendingId === sentEmail.id ? 'animate-spin' : ''}`} />
                                {resendingId === sentEmail.id ? 'Creating draft...' : 'Resend / New Draft'}
                              </button>
                            </div>
                          </div>
                        );
                      }
                      const isSkipped = msg.status === 'SKIPPED_MISSING_DATA';
                      const isEditing = editingMsgId === msg.id;
                      const ChannelIcon =
                        channel === 'EMAIL' ? Mail : channel === 'LINKEDIN' ? Linkedin : Smartphone;

                      return (
                        <div
                          key={msg.id}
                          className="flex flex-col justify-between rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs"
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="flex items-center gap-2 font-semibold text-slate-200">
                                <ChannelIcon className="h-4 w-4 text-emerald-300" />
                                {channel}
                                {msg.variant_name && (
                                  <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                    Version {msg.variant_name}
                                  </span>
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg)}
                                title={`Copy ${channel.toLowerCase()} message`}
                                className="rounded-lg border border-white/5 bg-slate-800/60 p-1.5 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                              >
                                {copiedId === `${msg.id}-copy` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>

                            {isSkipped ? (
                              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">
                                {msg.body}
                              </div>
                            ) : isEditing ? (
                              <div className="space-y-2">
                                {channel === 'EMAIL' && (
                                  <input
                                    value={editDraft.subject}
                                    onChange={(e) => setEditDraft({ ...editDraft, subject: e.target.value })}
                                    className="w-full rounded border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-slate-100"
                                    placeholder="Subject"
                                  />
                                )}
                                <textarea
                                  ref={autoSizeTextarea}
                                  onInput={(e) => autoSizeTextarea(e.target)}
                                  value={editDraft.body}
                                  onChange={(e) => setEditDraft({ ...editDraft, body: e.target.value })}
                                  className="min-h-[260px] w-full resize-y overflow-hidden rounded border border-slate-700/60 bg-slate-800/60 p-3 text-slate-100"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMsgId(null)}
                                    className="rounded border border-slate-700/60 px-2.5 py-1 text-slate-300"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveMessageEdit(msg.id)}
                                    className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                {channel === 'EMAIL' && (
                                  <div className="rounded bg-slate-800/60 px-2.5 py-1.5 font-medium text-slate-200 border border-white/5">
                                    Subject: {msg.subject}
                                  </div>
                                )}
                                <div className="whitespace-pre-wrap rounded bg-slate-800/50 p-2.5 text-slate-300 border border-white/5">
                                  {msg.body}
                                </div>
                              </>
                            )}

                            {/* Tracking & Queue Metadata */}
                            {msg.scheduled_send_at && msg.status === 'QUEUED' && (
                              <div className="flex items-center gap-1 text-[11px] text-amber-300">
                                <Clock className="h-3 w-3" />
                                Queued for {formatInTimezone(msg.scheduled_send_at, companyTimezone)}
                                {companyTimezone ? ` (${companyTimezone})` : ''}
                              </div>
                            )}
                            {msg.open_count > 0 && (
                              <div className="flex items-center gap-1 text-[11px] text-emerald-400">
                                <Eye className="h-3 w-3" />
                                {msg.open_count} human open(s)
                              </div>
                            )}
                            {(msg.events || []).some((e) => e.event_type === 'APPLE_PROXY_PREFETCH') && (
                              <div className="text-[10px] text-slate-500">
                                Apple Mail Proxy prefetch filtered (not counted as open)
                              </div>
                            )}
                          </div>

                          {!isSkipped && !isEditing && (
                            <div className="mt-auto flex flex-col gap-2 border-t border-slate-800/80 pt-3">
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsgId(msg.id);
                                    setEditDraft({
                                      subject: msg.subject || '',
                                      body: msg.body || '',
                                      secondary_body: msg.secondary_body || '',
                                    });
                                  }}
                                  className="flex items-center justify-center gap-1 rounded-lg border border-slate-700/60 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRegenPromptOpen(true);
                                    setRegenPrompt('');
                                  }}
                                  className="flex items-center justify-center gap-1 rounded-lg border border-slate-700/60 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
                                >
                                  <RefreshCw className="h-3 w-3" /> Regenerate
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleSend(msg)}
                                disabled={msg.status !== 'DRAFT'}
                                className={`flex w-full items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold ${
                                  msg.status === 'DRAFT'
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                    : 'cursor-default border border-white/5 bg-slate-800/40 text-slate-500'
                                }`}
                              >
                                {msg.status === 'DRAFT' ? (
                                  <>
                                    <Send className="h-3 w-3" /> Send
                                  </>
                                ) : (
                                  STATUS_LABEL[msg.status] || msg.status
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {activeContactInboundReplies.length > 0 && (
                  <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-semibold text-violet-300">
                      <MessageSquareReply className="h-4 w-4" />
                      Inbound Replies — Slot {activeContact.persona_slot}:{' '}
                      {activeContact.full_name || 'Unnamed contact'}
                    </div>
                    {activeContactInboundReplies.map((r) => {
                      const isHighlighted = r.id === highlightedReplyId;
                      return (
                        <div
                          key={r.id}
                          ref={(node) => {
                            if (node) replyRefs.current.set(r.id, node);
                            else replyRefs.current.delete(r.id);
                          }}
                          className={`rounded-lg border p-3 space-y-1 transition ${
                            isHighlighted
                              ? 'border-teal-400 bg-teal-500/10 ring-2 ring-teal-400/40'
                              : 'border-white/5 bg-slate-800/40'
                          }`}
                        >
                          <div className="flex flex-wrap justify-between gap-2 text-slate-400">
                            <span className="flex items-center gap-2 font-semibold text-slate-200">
                              {r.subject || 'Inbound reply'}
                              {isHighlighted && (
                                <span className="rounded-full bg-teal-400 px-2 py-0.5 text-[10px] font-semibold text-zinc-950">
                                  Selected reply
                                </span>
                              )}
                            </span>
                            <span>
                              {r.replied_at ? new Date(r.replied_at).toLocaleString() : ''}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-slate-300">{r.clean_body || r.body}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {drawerTab === 'history' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {contacts.map((contact) => {
                  const selected = contact.id === historyPersona?.id;
                  return (
                    <button
                      key={contact.id}
                      type="button"
                      onClick={() => {
                        setHistoryPersonaId(contact.id);
                        setHistoryPage(1);
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        selected
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/5 bg-slate-800/40 text-slate-300 hover:border-slate-700/60'
                      }`}
                    >
                      Persona {contact.persona_slot}: {contact.full_name || 'Unnamed'}
                    </button>
                  );
                })}
              </div>

              {personaExchanges.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/5 px-4 py-10 text-center text-xs text-slate-500">
                  No sent outreach or replies yet for this persona.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      Showing {pageExchanges.length} of {personaExchanges.length} exchanges
                    </span>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1">
                        Rows
                        <select
                          value={historyPageSize}
                          onChange={(event) => {
                            setHistoryPageSize(Number(event.target.value));
                            setHistoryPage(1);
                          }}
                          className="rounded border border-slate-700/60 bg-slate-800/60 px-1.5 py-0.5 text-[11px] text-slate-200"
                        >
                          <option value={1}>1</option>
                          <option value={2}>2</option>
                          <option value={3}>3</option>
                        </select>
                      </label>
                      <div className="flex gap-1">
                        {Array.from({ length: historyPageCount }, (_, index) => index + 1).map(
                          (page) => (
                            <button
                              key={page}
                              type="button"
                              onClick={() => setHistoryPage(page)}
                              className={`rounded border px-2 py-0.5 text-[11px] ${
                                page === safeHistoryPage
                                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                                  : 'border-slate-700/60 bg-slate-800/40 text-slate-300 hover:bg-slate-700'
                              }`}
                            >
                              {page}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>

                  {pageExchanges.map(({ sent, reply }, index) => (
                    <div
                      key={`${sent?.id || reply?.id}-${index}`}
                      className="space-y-3 rounded-xl border border-white/5 bg-slate-800/40 p-4 text-xs"
                    >
                      {sent && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-slate-700/60 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                              {sent.channel === 'EMAIL' ? 'Email We Sent' : `${sent.channel} Sent`}
                            </span>
                            <span className="rounded bg-slate-800/60 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {STEP_LABELS[sent.step] || sent.step}
                            </span>
                            {sent.variant_name && (
                              <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                Version {sent.variant_name}
                              </span>
                            )}
                            {sent.open_count > 0 && (
                              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                                Opened ×{sent.open_count}
                              </span>
                            )}
                            <span className="ml-auto text-slate-500">
                              {new Date(sent.sent_at || sent.created_at).toLocaleString()}
                            </span>
                          </div>
                          {sent.subject && (
                            <div className="font-medium text-slate-200">Subject: {sent.subject}</div>
                          )}
                          <p className="whitespace-pre-wrap rounded bg-slate-800/50 p-3 text-slate-300">
                            {sent.body}
                          </p>
                          {sent.channel === 'EMAIL' &&
                            ['SENT', 'OPENED', 'REPLIED', 'FAILED'].includes(sent.status) && (
                              <button
                                type="button"
                                onClick={() => handleResendEmail(sent)}
                                disabled={resendingId === sent.id}
                                className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${resendingId === sent.id ? 'animate-spin' : ''}`}
                                />
                                {resendingId === sent.id ? 'Creating draft...' : 'Resend / New Draft'}
                              </button>
                            )}
                        </div>
                      )}

                      {reply ? (
                        <div className="space-y-1 rounded-lg border-l-2 border-violet-500/60 bg-violet-500/5 p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                              Their Reply
                            </span>
                            <span className="ml-auto text-slate-500">
                              {new Date(reply.replied_at || reply.created_at).toLocaleString()}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-slate-200">
                            {reply.clean_body || reply.body}
                          </p>
                        </div>
                      ) : (
                        sent && <div className="text-[11px] text-slate-500">No reply yet.</div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {regenPromptOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={(event) => {
              if (event.target === event.currentTarget && !regeneratingStep) {
                setRegenPromptOpen(false);
              }
            }}
          >
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-5 text-xs shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Regenerate {stepLabel}</h3>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Regenerates Email, LinkedIn, and SMS for this step. The saved template and
                    channel guards still apply.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRegenPromptOpen(false)}
                  disabled={regeneratingStep}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <input
                value={regenPrompt}
                onChange={(event) => setRegenPrompt(event.target.value)}
                placeholder="Optional instruction: shorter, focus on missed calls, ..."
                className="mt-4 w-full rounded-lg border border-slate-700/60 bg-slate-800/60 px-3 py-2 text-xs text-slate-100"
              />
              {error && (
                <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  {error}
                </div>
              )}
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRegenPromptOpen(false)}
                  disabled={regeneratingStep}
                  className="rounded-lg border border-slate-700/60 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRegenerateStep}
                  disabled={regeneratingStep}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {regeneratingStep && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {regeneratingStep ? 'Regenerating...' : 'Regenerate step'}
                </button>
              </div>
            </div>
          </div>
        )}

        {sendAllOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSendAllOpen(false);
            }}
          >
            <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900 p-5 text-xs shadow-2xl">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Send All</h3>
                  <p className="text-[11px] text-slate-500">
                    {stepLabel} · INITIAL queues {formatScheduleSummary(scheduleSettings)}; follow-ups at
                    +3/+7/+14/+21 days
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSendAllOpen(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {smtpConfigured === false && (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-300">
                  SMTP is not configured — email drafts cannot be queued.
                </div>
              )}

              <div className="mt-3 max-h-[55vh] space-y-2 overflow-y-auto">
                {sendAllCandidates.map(({ contact, email, linkedin, sms }) => {
                  const eligible = email?.status === 'DRAFT';
                  const enabled = eligible && smtpConfigured !== false;
                  const checked = email ? sendAllSelected.includes(email.id) : false;
                  const emailStatus = email
                    ? eligible
                      ? 'Ready'
                      : STATUS_LABEL[email.status] || email.status
                    : 'No draft';
                  return (
                    <div
                      key={contact.id}
                      className="rounded-lg border border-white/5 bg-slate-800/40 p-3"
                    >
                      <div className="font-semibold text-slate-200">
                        Persona {contact.persona_slot}: {contact.full_name || 'Unnamed'}
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                        <label
                          className={`flex items-center gap-1.5 rounded border px-2 py-1 ${
                            enabled
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                              : 'border-white/5 bg-slate-800/60 text-slate-500'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!enabled}
                            onChange={() => toggleSendAllMessage(email.id)}
                            className="accent-emerald-500"
                          />
                          <span>Email</span>
                          <span className="ml-auto text-[10px] opacity-80">{emailStatus}</span>
                        </label>
                        <div className="flex items-center gap-1.5 rounded border border-white/5 bg-slate-800/60 px-2 py-1 text-slate-500">
                          <input type="checkbox" disabled className="accent-emerald-500" />
                          <span>LinkedIn</span>
                          <span className="ml-auto text-[10px]">Not configured — copy only</span>
                        </div>
                        <div className="flex items-center gap-1.5 rounded border border-white/5 bg-slate-800/60 px-2 py-1 text-slate-500">
                          <input type="checkbox" disabled className="accent-emerald-500" />
                          <span>SMS</span>
                          <span className="ml-auto text-[10px]">Not configured — copy only</span>
                        </div>
                      </div>
                      {(linkedin?.status === 'DRAFT' || sms?.status === 'DRAFT') && (
                        <div className="mt-1.5 text-[10px] text-slate-600">
                          LinkedIn/SMS drafts exist for this persona but must be copied and sent manually.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSendAllOpen(false)}
                  className="rounded-lg border border-slate-700/60 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSendAll}
                  disabled={sendingAll || sendAllSelected.length === 0}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Send className="h-3 w-3" />
                  {sendingAll
                    ? 'Queueing...'
                    : `Queue ${sendAllSelected.length} Sequence${sendAllSelected.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>
          </div>
        )}

        {sendModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSendModal(null);
            }}
          >
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-5 text-xs shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Send {sendModal.channel}</h3>
                <button
                  type="button"
                  onClick={() => setSendModal(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-slate-400">
                {sendModal.channel === 'EMAIL'
                  ? 'SMTP is not configured yet — queued email cannot be dispatched. You can copy the message below.'
                  : `Direct CRM sending for ${sendModal.channel} is not configured yet — you can copy the message below`}
              </p>
              <div className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/5 bg-slate-800/50 p-3 text-slate-300">
                {sendModal.subject ? `Subject: ${sendModal.subject}\n\n` : ''}
                {sendModal.body}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyMessage(sendModal)}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  {copiedId === `${sendModal.id}-copy` ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copy Message
                </button>
                {sendModal.channel === 'LINKEDIN' && activeContact?.linkedin_url && (
                  <button
                    type="button"
                    onClick={() =>
                      window.open(activeContact.linkedin_url, '_blank', 'noopener,noreferrer')
                    }
                    className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/20"
                  >
                    Open LinkedIn
                  </button>
                )}
                {sendModal.channel === 'SMS' && waDigits && (
                  <button
                    type="button"
                    onClick={() =>
                      window.open(
                        `https://wa.me/${waDigits}?text=${encodeURIComponent(sendModal.body || '')}`,
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                    className="rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 font-semibold text-violet-300 hover:bg-violet-500/20"
                  >
                    Open WhatsApp
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
