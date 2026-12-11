import React, { useState } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Ban,
  Download,
  Loader2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { combineSheetRows, parseLeadFile } from '../lib/fileParsers.js';

const DUPLICATE_REASON_LABELS = {
  DUPLICATE_DOMAIN: 'Matched existing normalized root domain in tracker',
  DUPLICATE_NAME: 'Matched existing company name in tracker',
};

export function SkippedDuplicatesList({ skipped = [] }) {
  if (!Array.isArray(skipped) || skipped.length === 0) return null;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-left text-xs space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-amber-200">
          <Ban className="h-4 w-4 text-amber-400" />
          Skipped Duplicates ({skipped.length})
        </div>
        <span className="text-[11px] text-amber-200/70">
          Skipped automatically to prevent duplicate outreach
        </span>
      </div>
      <div className="max-h-44 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950 divide-y divide-zinc-800">
        {skipped.map((item, idx) => (
          <div key={`${item.company_name}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div>
              <span className="font-medium text-zinc-100">{item.company_name}</span>
              {item.website && <span className="ml-2 text-zinc-400">({item.website})</span>}
            </div>
            <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
              {DUPLICATE_REASON_LABELS[item.reason] || item.reason || 'Duplicate record'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const MISSING_FIELD_CONFIG = {
  email: { channel: 'EMAIL', label: 'Email address', placeholder: 'name@company.com', type: 'email', flag: 'has_email' },
  linkedin_url: {
    channel: 'LINKEDIN',
    label: 'LinkedIn profile URL',
    placeholder: 'https://linkedin.com/in/...',
    type: 'url',
    flag: 'has_linkedin',
  },
  personal_phone: {
    channel: 'SMS',
    label: 'Personal / direct mobile',
    placeholder: '+971 50 123 4567',
    type: 'tel',
    flag: 'has_personal_phone',
  },
};

function collectMissingContacts(items = [], inserted = []) {
  const insertedIds = new Set((inserted || []).map((item) => item.id));
  const missing = [];
  for (const company of items || []) {
    if (!insertedIds.has(company.id)) continue;
    for (const contact of company.contacts || []) {
      const fields = [];
      if (!contact.email || contact.has_email === false) fields.push('email');
      if (!contact.linkedin_url || contact.has_linkedin === false) fields.push('linkedin_url');
      if (!contact.personal_phone || contact.has_personal_phone === false) fields.push('personal_phone');
      if (fields.length > 0) {
        missing.push({
          companyName: company.company_name,
          contact,
          fields,
        });
      }
    }
  }
  return missing;
}

const TARGET_FIELDS = [
  { value: '', label: 'Keep in custom_context (Extra Metadata)' },
  { value: 'company_name', label: 'Company Name' },
  { value: 'website', label: 'Website / Domain' },
  { value: 'sector', label: 'Sector' },
  { value: 'sub_sector', label: 'Sub-Sector' },
  { value: 'location_raw', label: 'Location / Country' },
  { value: 'company_phone', label: 'Company Switchboard Phone (No SMS)' },
  { value: 'tier', label: 'Tier' },
  { value: 'signal_or_why', label: 'Signal / Why' },
  { value: 'angle', label: 'Outreach Angle' },
  { value: 'arabic_name', label: 'Arabic Name' },
  { value: 'contact_1_name', label: 'Contact 1 Name (Pain Owner)' },
  { value: 'contact_1_role', label: 'Contact 1 Role' },
  { value: 'contact_1_email', label: 'Contact 1 Email' },
  { value: 'contact_1_linkedin', label: 'Contact 1 LinkedIn' },
  { value: 'contact_1_mobile', label: 'Contact 1 Personal Mobile (SMS OK)' },
  { value: 'contact_2_name', label: 'Contact 2 Name (Decision Maker)' },
  { value: 'contact_2_role', label: 'Contact 2 Role' },
  { value: 'contact_2_email', label: 'Contact 2 Email' },
  { value: 'contact_2_linkedin', label: 'Contact 2 LinkedIn' },
  { value: 'contact_2_mobile', label: 'Contact 2 Personal Mobile (SMS OK)' },
  { value: '__ignore__', label: 'Ignore Column' },
];

const TARGET_BY_COLUMN = {
  company: 'company_name',
  companyname: 'company_name',
  organization: 'company_name',
  account: 'company_name',
  website: 'website',
  domain: 'website',
  url: 'website',
  companywebsite: 'website',
  sector: 'sector',
  industry: 'sector',
  subsector: 'sub_sector',
  vertical: 'sub_sector',
  location: 'location_raw',
  locationraw: 'location_raw',
  country: 'location_raw',
  city: 'location_raw',
  region: 'location_raw',
  companyphone: 'company_phone',
  hqphone: 'company_phone',
  switchboard: 'company_phone',
  mainphone: 'company_phone',
  officephone: 'company_phone',
  tier: 'tier',
  priority: 'tier',
  prioritytier: 'tier',
  signalorwhy: 'signal_or_why',
  signal: 'signal_or_why',
  why: 'signal_or_why',
  trigger: 'signal_or_why',
  angle: 'angle',
  outreachangle: 'angle',
  hook: 'angle',
  arabic: 'arabic_name',
  arabicname: 'arabic_name',
  fullname: 'contact_1_name',
  contactname: 'contact_1_name',
  contact: 'contact_1_name',
  name: 'contact_1_name',
  leadname: 'contact_1_name',
  role: 'contact_1_role',
  roletitle: 'contact_1_role',
  title: 'contact_1_role',
  jobtitle: 'contact_1_role',
  designation: 'contact_1_role',
  email: 'contact_1_email',
  contactemail: 'contact_1_email',
  workemail: 'contact_1_email',
  linkedin: 'contact_1_linkedin',
  linkedinurl: 'contact_1_linkedin',
  profileurl: 'contact_1_linkedin',
  personalphone: 'contact_1_mobile',
  directphone: 'contact_1_mobile',
  directmobile: 'contact_1_mobile',
  mobile: 'contact_1_mobile',
  mobilephone: 'contact_1_mobile',
  whatsapp: 'contact_1_mobile',
  cell: 'contact_1_mobile',
};

for (let slot = 1; slot <= 2; slot++) {
  const base = `contact_${slot}`;
  const key = `contact${slot}`;
  TARGET_BY_COLUMN[`${key}name`] = `${base}_name`;
  TARGET_BY_COLUMN[`persona${slot}name`] = `${base}_name`;
  TARGET_BY_COLUMN[`p${slot}name`] = `${base}_name`;
  TARGET_BY_COLUMN[`${key}role`] = `${base}_role`;
  TARGET_BY_COLUMN[`${key}title`] = `${base}_role`;
  TARGET_BY_COLUMN[`persona${slot}role`] = `${base}_role`;
  TARGET_BY_COLUMN[`p${slot}role`] = `${base}_role`;
  TARGET_BY_COLUMN[`${key}email`] = `${base}_email`;
  TARGET_BY_COLUMN[`persona${slot}email`] = `${base}_email`;
  TARGET_BY_COLUMN[`p${slot}email`] = `${base}_email`;
  TARGET_BY_COLUMN[`${key}linkedin`] = `${base}_linkedin`;
  TARGET_BY_COLUMN[`${key}linkedinurl`] = `${base}_linkedin`;
  TARGET_BY_COLUMN[`persona${slot}linkedin`] = `${base}_linkedin`;
  TARGET_BY_COLUMN[`${key}phone`] = `${base}_mobile`;
  TARGET_BY_COLUMN[`${key}mobile`] = `${base}_mobile`;
  TARGET_BY_COLUMN[`${key}personalphone`] = `${base}_mobile`;
  TARGET_BY_COLUMN[`persona${slot}phone`] = `${base}_mobile`;
  TARGET_BY_COLUMN[`persona${slot}mobile`] = `${base}_mobile`;
}

TARGET_BY_COLUMN.painowner = 'contact_1_name';
TARGET_BY_COLUMN.painownername = 'contact_1_name';
TARGET_BY_COLUMN.painownerrole = 'contact_1_role';
TARGET_BY_COLUMN.painowneremail = 'contact_1_email';
TARGET_BY_COLUMN.painownerlinkedin = 'contact_1_linkedin';
TARGET_BY_COLUMN.painownerphone = 'contact_1_mobile';
TARGET_BY_COLUMN.painownermobile = 'contact_1_mobile';
TARGET_BY_COLUMN.decisionmaker = 'contact_2_name';
TARGET_BY_COLUMN.decisionmakername = 'contact_2_name';
TARGET_BY_COLUMN.decisionmakerrole = 'contact_2_role';
TARGET_BY_COLUMN.decisionmakeremail = 'contact_2_email';
TARGET_BY_COLUMN.decisionmakerlinkedin = 'contact_2_linkedin';
TARGET_BY_COLUMN.decisionmakerphone = 'contact_2_mobile';
TARGET_BY_COLUMN.decisionmakermobile = 'contact_2_mobile';

function normalizeColumnName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
}

function inferTargetField(column) {
  return TARGET_BY_COLUMN[normalizeColumnName(column)] || '';
}

const TEMPLATE_COLUMNS = [
  'company_name',
  'website',
  'sector',
  'location',
  'signal_or_why',
  'contact_1_name',
  'contact_1_role',
  'contact_1_email',
  'contact_1_linkedin',
  'contact_1_personal_phone',
  'contact_2_name',
  'contact_2_role',
  'contact_2_email',
  'contact_2_linkedin',
  'contact_2_personal_phone',
];

const PERSONA_FIELDS = [
  { key: 'full_name', label: 'Name' },
  { key: 'role_title', label: 'Role' },
  { key: 'email', label: 'Email' },
  { key: 'linkedin_url', label: 'LinkedIn URL' },
  { key: 'personal_phone', label: 'Personal Mobile' },
];

function downloadCsvTemplate() {
  const sample = [
    'Acme Holdings',
    'https://acme.ae',
    'Technology',
    'Dubai, UAE',
    'Hiring QA engineers',
    'Alice Owner',
    'VP Engineering',
    'alice@acme.ae',
    'https://linkedin.com/in/alice',
    '+971501112233',
    'Bob Buyer',
    'CTO',
    'bob@acme.ae',
    'https://linkedin.com/in/bob',
    '+971504445566',
  ];
  const csv = `${TEMPLATE_COLUMNS.join(',')}\n${sample
    .map((value) => `"${String(value).replace(/"/g, '""')}"`)
    .join(',')}\n`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'coventech-import-template.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function contactForSlot(company, slot) {
  return (company.contacts || []).find((contact) => Number(contact.persona_slot) === slot);
}

function repairKey(company, slot, field) {
  return `${company.id}:${slot}:${field}`;
}

function applyRepairs(company, repairValues) {
  const contacts = (company.contacts || []).map((contact) => ({ ...contact }));
  for (const slot of [1, 2]) {
    let contact = contacts.find((entry) => Number(entry.persona_slot) === slot);
    if (!contact) {
      const hasRepair = PERSONA_FIELDS.some((field) => {
        const value = repairValues[repairKey(company, slot, field.key)];
        return value !== undefined && String(value).trim() !== '';
      });
      if (!hasRepair) continue;
      contact = {
        persona_slot: slot,
        persona_label: slot === 1 ? 'Pain Owner' : 'Decision Maker',
      };
      contacts.push(contact);
    }
    for (const field of PERSONA_FIELDS) {
      const key = repairKey(company, slot, field.key);
      if (repairValues[key] !== undefined) {
        contact[field.key] = String(repairValues[key]).trim() || null;
      }
    }
  }
  contacts.sort((a, b) => Number(a.persona_slot) - Number(b.persona_slot));
  return { ...company, contacts };
}

function personaLabel(company, slot) {
  const contact = contactForSlot(company, slot);
  if (!contact) return 'Missing persona';
  return `${contact.full_name || 'Unnamed'} — ${contact.role_title || 'No role'}`;
}

function ChannelBadges({ contact }) {
  if (!contact) return <span className="text-slate-500">No channels</span>;
  return (
    <div className="flex flex-wrap gap-1">
      <span className={`rounded px-1.5 py-0.5 text-[10px] ${contact.has_email ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-500'}`}>
        Email
      </span>
      <span className={`rounded px-1.5 py-0.5 text-[10px] ${contact.has_linkedin ? 'bg-sky-500/15 text-sky-300' : 'bg-slate-800 text-slate-500'}`}>
        LinkedIn
      </span>
      <span className={`rounded px-1.5 py-0.5 text-[10px] ${contact.has_personal_phone ? 'bg-violet-500/15 text-violet-300' : 'bg-slate-800 text-slate-500'}`}>
        Personal SMS
      </span>
    </div>
  );
}

export function ImportWizardModal({ onClose, onImported, onStartBackgroundImport }) {
  const [step, setStep] = useState('upload'); // upload | map | preview | missing | done
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState([]);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [importAllSheets, setImportAllSheets] = useState(false);
  const [columnOverrides, setColumnOverrides] = useState({});
  const [previewData, setPreviewData] = useState(null);
  const [triageTab, setTriageTab] = useState('complete');
  const [repairValues, setRepairValues] = useState({});
  const [validatingId, setValidatingId] = useState(null);
  const [commitMode, setCommitMode] = useState('PIPELINE');
  const [importedBuckets, setImportedBuckets] = useState({ PIPELINE: false, PIP: false });
  const [commitResult, setCommitResult] = useState(null);
  const [missingContacts, setMissingContacts] = useState([]);
  const [backfillValues, setBackfillValues] = useState({});
  const [backfillBusy, setBackfillBusy] = useState({});
  const [backfillErrors, setBackfillErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');

  const activeRows =
    importAllSheets && sheets.length > 1
      ? combineSheetRows(sheets)
      : sheets[selectedSheetIdx]?.rows || [];
  const sourceColumns = [
    ...new Set(activeRows.flatMap((row) => Object.keys(row || {}))),
  ];
  const sampleRows = activeRows.slice(0, 5);
  const previewItems = previewData?.items || [];
  const completeRows = previewItems.filter((item) => item.is_complete === true);
  const incompleteRows = previewItems.filter((item) => item.is_complete !== true);
  const headerKeys = Object.keys(activeRows[0] || {}).map((key) => key.toLowerCase());
  const isFlatImport =
    headerKeys.includes('employeecompany') && headerKeys.includes('email') && headerKeys.includes('fn');

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setBusy(true);
    setBusyLabel(`Parsing ${file.name}...`);
    setFileName(file.name);
    try {
      const parsed = await parseLeadFile(file);
      if (parsed.format === 'docx') {
        const extracted = await api.extractDocx(parsed.rawText);
        setSheets([{ name: `DOCX (${extracted.source})`, rows: extracted.rows || [] }]);
      } else {
        setSheets(parsed.sheets || []);
      }
      setSelectedSheetIdx(0);
      setImportAllSheets(false);
      setColumnOverrides({});
      setStep('map');
    } catch (err) {
      setError(err.message || 'Failed to parse file');
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setBusyLabel('Normalizing rows and checking for duplicates...');
    setError('');
    try {
      const chunkSize = 200;
      const totalBatches = Math.max(1, Math.ceil(activeRows.length / chunkSize));
      const allItems = [];
      const seenDomains = new Set();
      const seenNames = new Set();

      for (let i = 0; i < activeRows.length; i += chunkSize) {
        const batchNum = Math.floor(i / chunkSize) + 1;
        setBusyLabel(`Normalizing & checking duplicates (batch ${batchNum}/${totalBatches})...`);
        const batch = activeRows.slice(i, i + chunkSize);
        const batchRes = await api.previewIngest(batch, columnOverrides, isFlatImport ? 'LSA_FLAT' : 'PIPELINE');

        for (const item of batchRes.items || []) {
          if (isFlatImport) {
            allItems.push(item);
            continue;
          }
          const dom = item.website ? item.website.toLowerCase().trim() : null;
          const name = String(item.company_name || '').toLowerCase().trim();
          const isBatchDup = (dom && seenDomains.has(dom)) || (name && seenNames.has(name));
          if (dom) seenDomains.add(dom);
          if (name) seenNames.add(name);

          if (isBatchDup && item.import_action === 'INSERT') {
            allItems.push({
              ...item,
              import_action: 'SKIP_DUPLICATE',
              duplicate_reason: dom ? `Duplicate domain in file: ${dom}` : `Duplicate company in file: ${item.company_name}`,
            });
          } else {
            allItems.push(item);
          }
        }
      }

      const insertCount = allItems.filter((item) => item.import_action === 'INSERT').length;
      const skipCount = allItems.filter((item) => item.import_action === 'SKIP_DUPLICATE').length;
      const merged = {
        total_companies: allItems.length,
        insert_count: insertCount,
        skip_count: skipCount,
        items: allItems,
      };

      setPreviewData(merged);
      setRepairValues({});
      setImportedBuckets({ PIPELINE: false, PIP: false });
      setTriageTab(
        allItems.some((item) => item.is_complete === true) ? 'complete' : 'incomplete'
      );
      setStep('preview');
    } catch (err) {
      setError(err.message || 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async (mode = 'PIPELINE', items = null, extraIncomplete = null) => {
    if (!previewData) return;
    const commitItems = items || previewData.items;
    const pipItems = Array.isArray(extraIncomplete) ? extraIncomplete : [];
    if (commitItems.length === 0 && pipItems.length === 0) return;
    if (onStartBackgroundImport && !isFlatImport) {
      onStartBackgroundImport({
        completeItems: mode === 'PIPELINE' ? commitItems : [],
        incompleteItems: mode === 'PIP' ? commitItems : pipItems,
        fileName,
      });
      onClose();
      return;
    }
    setBusy(true);
    setBusyLabel(
      isFlatImport
        ? 'Importing LSA contacts as person leads...'
        : mode === 'PIP'
          ? 'Importing incomplete leads into PIP...'
          : 'Importing leads and generating multi-channel drafts...'
    );
    setError('');
    try {
      const res = await api.commitIngest({ items: commitItems, mode: isFlatImport ? 'LSA_FLAT' : mode });
      setCommitMode(mode);
      setImportedBuckets((prev) => ({ ...prev, [mode]: true }));
      setCommitResult(res);
      if (mode === 'PIP' || isFlatImport) {
        setMissingContacts([]);
        setStep('done');
      } else {
        const missing = collectMissingContacts(commitItems, res.inserted);
        setMissingContacts(missing);
        setBackfillValues({});
        setBackfillBusy({});
        setBackfillErrors({});
        setStep(missing.length > 0 ? 'missing' : 'done');
      }
      onImported();
    } catch (err) {
      setError(err.message || 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  const handleValidateRow = async (company) => {
    setValidatingId(company.id);
    setError('');
    try {
      const repaired = applyRepairs(company, repairValues);
      const res = await api.evaluateIngest([repaired]);
      const evaluated = res.items?.[0] || repaired;
      setPreviewData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === company.id ? evaluated : item)),
            }
          : prev
      );
      if (evaluated.is_complete) setTriageTab('complete');
    } catch (err) {
      setError(err.message || 'Could not validate row');
    } finally {
      setValidatingId(null);
    }
  };

  const handleBackfill = async (contactId, field) => {
    const config = MISSING_FIELD_CONFIG[field];
    const key = `${contactId}:${field}`;
    const value = String(backfillValues[key] || '').trim();
    if (!value) {
      setBackfillErrors((prev) => ({ ...prev, [key]: `${config.label} is required.` }));
      return;
    }

    setBackfillErrors((prev) => ({ ...prev, [key]: '' }));
    setBackfillBusy((prev) => ({ ...prev, [key]: true }));
    try {
      await api.updateContact(contactId, { [field]: value });
      await api.generateChannel(contactId, config.channel);
      setMissingContacts((prev) =>
        prev
          .map((item) => {
            if (item.contact.id !== contactId) return item;
            return {
              ...item,
              contact: {
                ...item.contact,
                [field]: value,
                [config.flag]: true,
              },
              fields: item.fields.filter((f) => f !== field),
            };
          })
          .filter((item) => item.fields.length > 0)
      );
      setBackfillValues((prev) => ({ ...prev, [key]: '' }));
      if (onImported) await onImported();
    } catch (err) {
      setBackfillErrors((prev) => ({
        ...prev,
        [key]: err.message || `Could not save ${config.label} or generate drafts.`,
      }));
    } finally {
      setBackfillBusy((prev) => ({ ...prev, [key]: false }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/5 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/5 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Multi-Format Lead Tracker Import</h2>
              <p className="text-xs text-slate-400">
                Supports .csv, multi-sheet .xlsx/.xls, .json, and .docx (Gemini extraction)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative flex-1 overflow-y-auto p-6">
          {busy && (
            <div className="mb-4 flex items-center gap-3 rounded-lg border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs text-teal-200">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-teal-300" />
              <div className="font-medium">{busyLabel || 'Processing import...'}</div>
            </div>
          )}
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {error}
            </div>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-emerald-200">Required Import Format & Rules</h3>
                    <p className="mt-1 max-w-3xl text-slate-300">
                      Both Persona 1 and Persona 2 need a name, role, and at least one direct channel
                      (Email, LinkedIn, or personal mobile). Company switchboard numbers never enable SMS.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={downloadCsvTemplate}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Recommended CSV Template
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {TEMPLATE_COLUMNS.map((column) => (
                    <span
                      key={column}
                      className="rounded border border-slate-700/60 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-300"
                    >
                      {column}
                    </span>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700/60 bg-slate-800/40 px-6 py-14 text-center hover:border-emerald-500/60 hover:bg-slate-900 transition">
                <Upload className="mb-3 h-10 w-10 text-emerald-400" />
                <span className="text-sm font-medium text-slate-200">
                  {busy ? 'Parsing file...' : 'Choose a CSV, XLSX, JSON, or DOCX lead tracker'}
                </span>
                <span className="mt-1 text-xs text-slate-400">
                  Rare columns (Arabic, Coverage, Why, Signal, Angle, lsaConfidence, score, Runs) are automatically preserved in custom_context.
                </span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,.json,.docx,.txt"
                  onChange={handleFileChange}
                  className="hidden"
                  disabled={busy}
                />
              </label>
            </div>
          )}

          {step === 'map' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/5 bg-slate-900/70 px-4 py-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-200">{fileName}</span>
                  <span className="ml-2 text-slate-400">({activeRows.length} rows detected)</span>
                </div>
                {sheets.length > 1 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                      <input
                        type="checkbox"
                        checked={importAllSheets}
                        onChange={(e) => setImportAllSheets(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      Import all {sheets.length} sheets
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Sheet:</span>
                      <select
                        value={selectedSheetIdx}
                        onChange={(e) => setSelectedSheetIdx(Number(e.target.value))}
                        disabled={importAllSheets}
                        className="rounded-md border border-slate-700/60 bg-slate-900 px-2.5 py-1 text-xs text-slate-100 disabled:opacity-50"
                      >
                        {sheets.map((s, idx) => (
                          <option key={s.name} value={idx}>
                            {s.name} ({s.rows.length} rows)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/5 bg-slate-800/40 p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Schema Mapping Override (Optional — Canonical & Slot 1..N fields auto-detect)
                </h3>
                <div className="grid max-h-72 grid-cols-1 gap-2.5 overflow-y-auto md:grid-cols-2">
                  {sourceColumns.map((col) => {
                    const mappedTarget = Object.prototype.hasOwnProperty.call(
                      columnOverrides,
                      col
                    )
                      ? columnOverrides[col]
                      : inferTargetField(col);
                    return (
                      <div key={col} className="flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-slate-900 px-3 py-2 text-xs">
                        <span className="truncate font-mono text-slate-300" title={col}>
                          {col}
                        </span>
                        <select
                          value={mappedTarget}
                          onChange={(e) =>
                            setColumnOverrides((prev) => ({ ...prev, [col]: e.target.value }))
                          }
                          className="w-52 rounded border border-slate-700/60 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                        >
                          {TARGET_FIELDS.map((tf) => (
                            <option key={tf.value} value={tf.value}>
                              {tf.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              {sourceColumns.length > 0 && (
                <div className="rounded-xl border border-white/5 bg-slate-800/40 p-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Sample Rows Preview
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      First {sampleRows.length} of {activeRows.length} row(s)
                    </span>
                  </div>
                  <div className="max-h-64 overflow-auto rounded-lg border border-white/5">
                    <table className="min-w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-900 text-slate-400">
                        <tr>
                          {sourceColumns.map((col) => (
                            <th key={col} className="whitespace-nowrap px-2.5 py-2 font-medium">
                              {col}
                              {columnOverrides[col] &&
                                columnOverrides[col] !== '__ignore__' && (
                                  <span className="ml-1 text-emerald-400">
                                    → {columnOverrides[col]}
                                  </span>
                                )}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {sampleRows.map((row, rowIndex) => (
                          <tr key={rowIndex} className="bg-slate-900 text-slate-300">
                            {sourceColumns.map((col) => (
                              <td
                                key={col}
                                className="max-w-[18rem] truncate whitespace-nowrap px-2.5 py-1.5"
                                title={String(row[col] ?? '')}
                              >
                                {String(row[col] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'preview' && previewData && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="text-emerald-300">Complete Leads</div>
                  <div className="mt-1 text-lg font-semibold text-emerald-200">{completeRows.length}</div>
                </div>
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <div className="text-amber-300">Incomplete / Needs Data</div>
                  <div className="mt-1 text-lg font-semibold text-amber-200">{incompleteRows.length}</div>
                </div>
                <div className="rounded-xl border border-white/5 bg-slate-900/70 p-3">
                  <div className="text-slate-400">Duplicates Skipped</div>
                  <div className="mt-1 text-lg font-semibold text-slate-100">{previewData.skip_count}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setTriageTab('complete')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    triageTab === 'complete'
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/5 bg-slate-900 text-slate-400'
                  }`}
                >
                  Complete Leads ({completeRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTriageTab('incomplete')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    triageTab === 'incomplete'
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                      : 'border-white/5 bg-slate-900 text-slate-400'
                  }`}
                >
                  Incomplete / Missing Data ({incompleteRows.length})
                </button>
              </div>

              {triageTab === 'complete' ? (
                <div className="max-h-[28rem] overflow-y-auto rounded-xl border border-white/5">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-900 text-[11px] uppercase text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Company</th>
                        <th className="px-3 py-2">Persona 1</th>
                        <th className="px-3 py-2">Persona 2</th>
                        <th className="px-3 py-2">Verified Channels</th>
                        <th className="px-3 py-2">Import</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {completeRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-8 text-center text-slate-500">
                            No complete leads yet. Repair rows in the Incomplete tab.
                          </td>
                        </tr>
                      ) : (
                        completeRows.map((item) => (
                          <tr key={item.id} className="bg-slate-900">
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-100">{item.company_name}</div>
                              <div className="text-[10px] text-slate-500">{item.website || '—'}</div>
                            </td>
                            <td className="px-3 py-2 text-slate-300">
                              <div>{personaLabel(item, 1)}</div>
                              <ChannelBadges contact={contactForSlot(item, 1)} />
                            </td>
                            <td className="px-3 py-2 text-slate-300">
                              <div>{personaLabel(item, 2)}</div>
                              <ChannelBadges contact={contactForSlot(item, 2)} />
                            </td>
                            <td className="px-3 py-2 text-[11px] text-slate-400">
                              {(item.missing_fields || []).length === 0
                                ? 'All required fields present'
                                : `${(item.missing_fields || []).length} optional/missing item(s)`}
                            </td>
                            <td className="px-3 py-2">
                              {item.import_action === 'INSERT' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" /> INSERT
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                                  title={item.duplicate_reason || ''}
                                >
                                  <Ban className="h-3 w-3" /> SKIP
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="max-h-[34rem] space-y-3 overflow-y-auto pr-1">
                  {incompleteRows.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-white/5 px-4 py-10 text-center text-xs text-slate-500">
                      Every parsed lead is complete.
                    </div>
                  ) : (
                    incompleteRows.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-100">{item.company_name}</div>
                            <div className="text-[11px] text-slate-400">
                              {item.website || '—'} · {item.region_bucket}
                            </div>
                          </div>
                          {item.import_action !== 'INSERT' && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              DUPLICATE — WILL SKIP
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {(item.missing_fields || []).map((field) => (
                            <span
                              key={field}
                              className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200"
                            >
                              {field}
                            </span>
                          ))}
                        </div>

                        {[1, 2].map((slot) => {
                          const contact = contactForSlot(item, slot);
                          return (
                            <div key={slot} className="mt-3 rounded-lg border border-white/5 bg-slate-900 p-3">
                              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                Persona {slot}
                              </div>
                              <div className="grid grid-cols-1 gap-2 md:grid-cols-5">
                                {PERSONA_FIELDS.map((field) => {
                                  const key = repairKey(item, slot, field.key);
                                  const value =
                                    repairValues[key] !== undefined
                                      ? repairValues[key]
                                      : contact?.[field.key] || '';
                                  return (
                                    <label key={field.key} className="block space-y-1">
                                      <span className="text-[10px] text-slate-500">{field.label}</span>
                                      <input
                                        value={value}
                                        onChange={(e) =>
                                          setRepairValues((prev) => ({
                                            ...prev,
                                            [key]: e.target.value,
                                          }))
                                        }
                                        className="w-full rounded border border-slate-700/60 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
                                      />
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}

                        <div className="mt-3 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleValidateRow(item)}
                            disabled={validatingId === item.id}
                            className="rounded bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            {validatingId === item.id ? 'Validating...' : 'Validate & Move to Complete'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {step === 'missing' && commitResult && (
            <div className="space-y-4">
              <div className="rounded-lg border border-teal-500/30 bg-teal-500/10 p-4 text-xs">
                <div className="flex items-center gap-2 font-semibold text-teal-200">
                  <CheckCircle2 className="h-4 w-4 text-teal-400" />
                  Import Successful — {commitResult.inserted_count} lead(s) imported
                  {commitResult.drafts_generated ? ` · ${commitResult.drafts_generated} draft(s) generated` : ''}
                  {commitResult.skipped_count > 0 ? ` · ${commitResult.skipped_count} duplicate(s) skipped` : ''}
                </div>
              </div>

              <SkippedDuplicatesList skipped={commitResult.skipped} />

              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
                <h3 className="font-semibold text-amber-200">Post-Import Missing Data</h3>
                <p className="mt-1 text-amber-100/80">
                  {commitResult.inserted_count} companies were imported. Message drafts for channels with
                  missing contact data were skipped. Company main/switchboard numbers do not generate SMS
                  drafts — only a personal/direct mobile enables SMS.
                </p>
                <p className="mt-1 text-amber-100/60">
                  Add a missing value below to immediately save it and generate that channel's 4-step drafts.
                </p>
              </div>

              {missingContacts.length === 0 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center text-xs">
                  <CheckCircle2 className="mx-auto mb-2 h-9 w-9 text-emerald-400" />
                  <h3 className="font-semibold text-emerald-200">All missing channel data resolved</h3>
                  <p className="mt-1 text-emerald-100/70">
                    The supplied fields were saved and their draft channels were generated.
                  </p>
                </div>
              ) : (
                missingContacts.map((item) => (
                  <div
                    key={item.contact.id}
                    className="rounded-xl border border-white/5 bg-slate-800/40 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-100">{item.companyName}</div>
                        <div className="text-slate-400">
                          Slot {item.contact.persona_slot}: {item.contact.full_name || 'Unnamed contact'}
                          {item.contact.role_title ? ` · ${item.contact.role_title}` : ''}
                        </div>
                      </div>
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        {item.fields.length} missing channel(s)
                      </span>
                    </div>

                    <div className="mt-3 space-y-2">
                      {item.fields.map((field) => {
                        const config = MISSING_FIELD_CONFIG[field];
                        const key = `${item.contact.id}:${field}`;
                        return (
                          <div key={field} className="rounded-lg border border-white/5 bg-slate-900 p-2.5">
                            <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[9rem_1fr_auto]">
                              <label className="text-slate-400" htmlFor={key}>
                                {config.label}
                              </label>
                              <input
                                id={key}
                                type={config.type}
                                value={backfillValues[key] || ''}
                                onChange={(e) =>
                                  setBackfillValues((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                placeholder={config.placeholder}
                                className="rounded border border-slate-700/60 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                              />
                              <button
                                type="button"
                                onClick={() => handleBackfill(item.contact.id, field)}
                                disabled={Boolean(backfillBusy[key])}
                                className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                {backfillBusy[key] ? 'Saving...' : `Save & Generate ${config.channel}`}
                              </button>
                            </div>
                            {backfillErrors[key] && (
                              <p className="mt-1.5 text-[11px] text-rose-300">{backfillErrors[key]}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {step === 'done' && commitResult && (
            <div className="space-y-4">
              <div className="rounded-lg border border-teal-500/30 bg-teal-500/10 p-6 text-center">
                <CheckCircle2 className="mx-auto mb-2 h-10 w-10 text-teal-400" />
                <h3 className="text-base font-semibold text-zinc-100">Import Successful</h3>
                <p className="mt-1 text-xs text-zinc-300">
                  Inserted <strong>{commitResult.inserted_count}</strong> new companies
                  {commitResult.drafts_generated ? (
                    <>
                      {' '}and generated <strong>{commitResult.drafts_generated}</strong> drafts
                    </>
                  ) : null}
                  {commitResult.skipped_count > 0 ? (
                    <>
                      , while skipping <strong>{commitResult.skipped_count}</strong> duplicate(s)
                    </>
                  ) : (
                    '.'
                  )}
                </p>
                <p className="mt-2 text-xs text-zinc-400">
                  {commitMode === 'PIP'
                    ? 'Remaining leads were sent to the PIP stage with their missing-field history preserved.'
                    : 'Complete leads entered New Leads with per-persona drafts generated automatically.'}
                </p>
              </div>

              <SkippedDuplicatesList skipped={commitResult.skipped} />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/5 px-6 py-3.5">
          {step === 'map' && (
            <>
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="rounded-lg border border-slate-700/60 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handlePreview}
                disabled={busy || activeRows.length === 0}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {busy ? 'Checking Duplicates...' : 'Run Deduplication Preview'}
              </button>
            </>
          )}
          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('map')}
                className="rounded-lg border border-slate-700/60 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Back
              </button>
              {triageTab === 'complete' ? (
                <button
                  type="button"
                  onClick={() =>
                    handleCommit(isFlatImport ? 'LSA_FLAT' : 'PIPELINE', completeRows, incompleteRows)
                  }
                  disabled={busy || (completeRows.length === 0 && incompleteRows.length === 0)}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {busy
                    ? 'Importing...'
                    : isFlatImport
                      ? `Import LSA leads (${completeRows.length})`
                      : incompleteRows.length > 0
                        ? `Import All (${completeRows.length} New Leads + ${incompleteRows.length} PIP)`
                        : `Import Complete Leads to Pipeline & Generate Messages (${completeRows.length})`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleCommit('PIP', incompleteRows)}
                  disabled={busy || incompleteRows.length === 0}
                  className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  {busy
                    ? 'Importing as PIP...'
                    : `Import Remaining as PIP (${incompleteRows.length})`}
                </button>
              )}
            </>
          )}
          {step === 'missing' && (
            <>
              {!importedBuckets.PIP && incompleteRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleCommit('PIP', incompleteRows)}
                  disabled={busy}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                >
                  {busy
                    ? 'Importing as PIP...'
                    : `Import Remaining as PIP (${incompleteRows.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                {missingContacts.length === 0 ? 'Done' : 'Close'}
              </button>
            </>
          )}
          {step === 'done' && (
            <>
              {!importedBuckets.PIP && incompleteRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleCommit('PIP', incompleteRows)}
                  disabled={busy}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                >
                  {busy
                    ? 'Importing as PIP...'
                    : `Import Remaining as PIP (${incompleteRows.length})`}
                </button>
              )}
              {!importedBuckets.PIPELINE && completeRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleCommit('PIPELINE', completeRows)}
                  disabled={busy}
                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {busy
                    ? 'Importing & Generating...'
                    : `Import Complete Leads & Generate Messages (${completeRows.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Done
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
