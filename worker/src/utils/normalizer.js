import crypto from 'node:crypto';
import { timezoneForLocation } from './schedule.js';

export const REGION_BUCKETS = ['UAE', 'KSA', 'MENA_OTHER', 'US', 'PAKISTAN', 'UNCLASSIFIED'];

export const PIPELINE_STAGES = [
  'PIP_MISSING',
  'PIP_GENERAL',
  'PIP',
  'NEW_LEADS',
  'TARGETED',
  'FOLLOW_UP',
  'CLOSED',
];

const GENERAL_INBOX_PREFIXES = /^(info|contact|hello|sales|support|admin|office|enquiries|inquiries|team|hi)@/i;

/**
 * Classify an incomplete/PIP lead into:
 * - PIP_GENERAL: has only a company phone line, general inbox, or WhatsApp number
 * - PIP_MISSING: essential data missing and nothing to reach them with yet
 */
export function classifyPipStage(company = {}) {
  if (sanitizeField(company.company_phone)) {
    return 'PIP_GENERAL';
  }

  const ctx =
    typeof company.custom_context === 'string'
      ? (() => {
          try {
            return JSON.parse(company.custom_context || '{}');
          } catch {
            return {};
          }
        })()
      : company.custom_context || {};

  for (const [key, val] of Object.entries(ctx)) {
    if (!sanitizeField(val)) continue;
    if (/whatsapp|general_?inbox|general_?email|company_?email|phone|mobile/i.test(key)) {
      return 'PIP_GENERAL';
    }
  }

  const contacts = Array.isArray(company.contacts) ? company.contacts : [];
  for (const c of contacts) {
    const email = sanitizeField(c.email);
    const phone = sanitizeField(c.personal_phone);
    if (phone) return 'PIP_GENERAL';
    if (email && GENERAL_INBOX_PREFIXES.test(email)) return 'PIP_GENERAL';
    if (email || sanitizeField(c.linkedin_url)) return 'PIP_GENERAL';
  }

  return 'PIP_MISSING';
}

export const RARE_CONTEXT_KEYS = new Set([
  'arabic',
  'arabic_name',
  'coverage',
  'why',
  'signal',
  'angle',
  'lsaconfidence',
  'manualseverity',
  'volume',
  'score',
  'runs',
  'notes',
  'source',
  'priority',
]);

const CANONICAL_COMPANY_KEYS = new Set([
  'company',
  'company_name',
  'companyname',
  'organization',
  'account',
  'website',
  'domain',
  'url',
  'sector',
  'industry',
  'sub_sector',
  'subsector',
  'location',
  'location_raw',
  'country',
  'city',
  'region',
  'region_bucket',
  'company_phone',
  'companyphone',
  'hq_phone',
  'switchboard',
  'main_phone',
  'tier',
  'priority',
  'priority_tier',
  'signal_or_why',
  'signal',
  'why',
  'angle',
  'arabic',
  'arabic_name',
  'pipeline_stage',
]);

/**
 * Strip protocol, www., paths, queries, and ports to normalize a company root domain.
 */
export function normalizeDomain(input) {
  if (!input || typeof input !== 'string') return null;
  let value = input.trim().toLowerCase();
  if (!value) return null;

  // Handle email-like or bare strings safely
  if (value.includes('@') && !value.includes('/')) {
    value = value.split('@')[1] || value;
  }

  value = value.replace(/^https?:\/\//i, '');
  value = value.replace(/^www\./i, '');
  value = value.split(/[/?#]/)[0];
  value = value.split(':')[0];
  value = value.trim();

  if (!value || !value.includes('.')) return null;
  return value;
}

/**
 * Classify lead into one of the 6 region buckets.
 */
export function classifyRegion(locationRaw = '', domain = '', phone = '') {
  const text = `${locationRaw || ''} ${domain || ''}`.toLowerCase();
  const phoneClean = String(phone || '').replace(/\s+/g, '');

  if (
    /\b(uae|united arab emirates|dubai|abu dhabi|sharjah|ajman|fujairah|ras al khaimah)\b/i.test(text) ||
    domain?.endsWith('.ae') ||
    phoneClean.startsWith('+971')
  ) {
    return 'UAE';
  }

  if (
    /\b(ksa|saudi arabia|saudi|riyadh|jeddah|dammam|khobar|makkah|madinah)\b/i.test(text) ||
    domain?.endsWith('.sa') ||
    phoneClean.startsWith('+966')
  ) {
    return 'KSA';
  }

  if (
    /\b(qatar|doha|bahrain|manama|kuwait|oman|muscat|jordan|amman|egypt|cairo|lebanon|beirut|morocco|casablanca|tunisia|mena)\b/i.test(
      text
    ) ||
    /\.(qa|bh|kw|om|jo|eg|lb|ma)$/.test(domain || '') ||
    /^\+(974|973|965|968|962|20|961|212)/.test(phoneClean)
  ) {
    return 'MENA_OTHER';
  }

  if (
    /\b(pakistan|karachi|lahore|islamabad|rawalpindi|faisalabad|peshawar|pk)\b/i.test(text) ||
    domain?.endsWith('.pk') ||
    phoneClean.startsWith('+92')
  ) {
    return 'PAKISTAN';
  }

  if (
    /\b(usa|us|united states|america|new york|san francisco|california|texas|austin|chicago|boston|seattle|florida|ny|ca|tx)\b/i.test(
      text
    ) ||
    phoneClean.startsWith('+1')
  ) {
    return 'US';
  }

  return 'UNCLASSIFIED';
}

export function cleanString(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

const DIRTY_PLACEHOLDERS = [
  'verify',
  'verify (web form)',
  'via site whatsapp',
  'via site / phone / whatsapp',
  'not public',
  'n/a',
  'none',
  'unknown',
  '-',
  'undefined',
];

/**
 * Return null for tracker placeholder values that must never be treated as
 * real channel data. Matching is case-insensitive and uses prefix matching so
 * values such as "Not public - ask switchboard" or "verify (web form)" are
 * also scrubbed.
 */
export function sanitizeField(value) {
  const s = cleanString(value);
  if (!s) return null;

  const normalized = s.toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
  const dirty = DIRTY_PLACEHOLDERS.some((placeholder) => {
    const normalizedPlaceholder = placeholder.replace(/\s*\/\s*/g, '/');
    return normalized === normalizedPlaceholder || normalized.startsWith(normalizedPlaceholder);
  });
  return dirty ? null : s;
}

export function computeChannelFlags(contact) {
  const rawEmail = sanitizeField(contact.email);
  const email = rawEmail ? rawEmail.replace(/\s*\(verify\)\s*$/i, '').trim() : null;
  const linkedin_url = sanitizeField(contact.linkedin_url);
  const personal_phone = sanitizeField(contact.personal_phone);

  return {
    email,
    linkedin_url,
    personal_phone,
    has_email: Boolean(email && email.includes('@')),
    has_linkedin: Boolean(linkedin_url),
    has_personal_phone: Boolean(personal_phone),
  };
}

/**
 * Evaluate whether a normalized company is safe to enter the active pipeline (NEW_LEADS).
 * Qualifies when company_name and sector are present AND at least one contact has:
 * - A valid LinkedIn profile URL, OR
 * - A valid email paired with either a named decision maker/contact or a direct (non-generic) inbox.
 */
export function evaluateLeadCompleteness(company = {}) {
  const missingFields = [];
  let blocking = false;

  if (!sanitizeField(company.company_name)) {
    missingFields.push('Company name missing');
    blocking = true;
  }
  if (!sanitizeField(company.sector)) {
    missingFields.push('Sector missing');
    blocking = true;
  }

  const contacts = (Array.isArray(company.contacts) ? company.contacts : []).map((contact) => ({
    ...contact,
    full_name: sanitizeField(contact.full_name),
    role_title: sanitizeField(contact.role_title),
    ...computeChannelFlags(contact),
  }));

  const hasQualifiedContact = contacts.some((c) => {
    const hasName = Boolean(c.full_name);
    const hasDirectEmail = Boolean(c.has_email && c.email && !GENERAL_INBOX_PREFIXES.test(c.email));
    const hasNamedEmail = Boolean(hasName && c.has_email);
    const hasLinkedIn = Boolean(c.has_linkedin);
    return hasDirectEmail || hasNamedEmail || hasLinkedIn;
  });

  if (!hasQualifiedContact) {
    blocking = true;
    if (contacts.length === 0) {
      missingFields.push('Named contact missing');
      missingFields.push('Direct email or LinkedIn missing');
    } else {
      const primary = contacts[0];
      if (!primary.full_name) missingFields.push('Contact Name missing');
      if (!primary.has_email && !primary.has_linkedin) {
        missingFields.push('Direct email or LinkedIn missing');
      }
    }
  }

  return {
    ...company,
    contacts,
    is_complete: !blocking,
    missing_fields: missingFields,
  };
}

/**
 * Infer default persona label based on slot number and role title.
 */
export function inferPersonaLabel(slot, roleTitle = '') {
  if (slot === 1) return 'Pain Owner';
  if (slot === 2) return 'Decision Maker';
  const r = String(roleTitle || '').toLowerCase();
  if (/(vp|head|director|manager|lead|engineering|product|ops|qa|security)/i.test(r)) {
    return `Additional Stakeholder (Slot ${slot})`;
  }
  return `Additional Contact (Slot ${slot})`;
}

/**
 * Determine if a role title looks more like an executive Decision Maker (Slot 2) vs Pain Owner (Slot 1).
 */
export function isDecisionMakerRole(roleTitle = '') {
  return /\b(ceo|cto|ciso|coo|cfo|cio|founder|co-founder|president|managing director|vp|vice president|chief|owner|partner)\b/i.test(
    String(roleTitle || '')
  );
}

function buildRowIndex(row) {
  const byAlpha = new Map();
  let hasNumberedSlots = false;
  const entries = [];

  for (const [rawKey, rawVal] of Object.entries(row || {})) {
    const val = cleanString(rawVal);
    if (val === null) continue;
    const keyLower = rawKey.toLowerCase();
    const keyNorm = keyLower.replace(/[^a-z0-9_]/g, '');
    const keyAlpha = keyLower.replace(/[^a-z0-9]/g, '');
    if (!byAlpha.has(keyAlpha)) byAlpha.set(keyAlpha, val);
    if (/^(contact|persona|p)\d|^painowner|^decisionmaker/i.test(keyAlpha)) {
      hasNumberedSlots = true;
    }
    entries.push({ rawKey: rawKey.trim(), val, keyNorm, keyAlpha });
  }
  return { byAlpha, hasNumberedSlots, entries };
}

function getIndexedField(index, normalizedCandidates) {
  for (const cand of normalizedCandidates) {
    const val = index.byAlpha.get(cand);
    if (val !== undefined) return val;
  }
  return null;
}

const PREBUILT_SLOT_KEYS = Array.from({ length: 10 }, (_, idx) => {
  const i = idx + 1;
  return {
    slot: i,
    name: [
      `contact${i}name`,
      `contact${i}`,
      `persona${i}name`,
      `p${i}name`,
      ...(i === 1 ? ['painownername', 'painowner'] : []),
      ...(i === 2 ? ['decisionmakername', 'decisionmaker'] : []),
    ],
    role: [
      `contact${i}role`,
      `contact${i}title`,
      `persona${i}role`,
      `persona${i}title`,
      `p${i}role`,
      ...(i === 1 ? ['painownerrole', 'painownertitle'] : []),
      ...(i === 2 ? ['decisionmakerrole', 'decisionmakertitle', 'title', 'roletitle'] : []),
    ],
    email: [
      `contact${i}email`,
      `persona${i}email`,
      `p${i}email`,
      ...(i === 1 ? ['painowneremail'] : []),
      ...(i === 2 ? ['decisionmakeremail', 'email', 'workemail'] : []),
    ],
    linkedin: [
      `contact${i}linkedin`,
      `contact${i}linkedinurl`,
      `persona${i}linkedin`,
      `p${i}linkedin`,
      ...(i === 1 ? ['painownerlinkedin'] : []),
      ...(i === 2 ? ['decisionmakerlinkedin', 'linkedinurl', 'linkedin'] : []),
    ],
    phone: [
      `contact${i}phone`,
      `contact${i}mobile`,
      `contact${i}personalphone`,
      `persona${i}phone`,
      `persona${i}mobile`,
      `p${i}phone`,
      ...(i === 1 ? ['painownerphone', 'painownermobile'] : []),
      ...(i === 2 ? ['decisionmakerphone', 'decisionmakermobile', 'whatsapp', 'personalphone', 'mobile'] : []),
    ],
  };
});

const COMPANY_FIELD_KEYS = {
  companyName: ['companyname', 'company', 'organization', 'account'],
  website: ['website', 'domain', 'url', 'companywebsite'],
  sector: ['sector', 'industry'],
  subSector: ['subsector', 'vertical'],
  locationRaw: ['locationraw', 'location', 'country', 'city', 'region'],
  companyPhone: ['companyphone', 'hqphone', 'switchboard', 'mainphone', 'officephone', 'phone'],
  tier: ['tier', 'prioritytier', 'priority'],
  signalOrWhy: ['signalorwhy', 'signal', 'why', 'trigger'],
  angle: ['angle', 'outreachangle', 'hook'],
  arabicName: ['arabicname', 'arabic'],
  regionBucket: ['regionbucket'],
  contact: ['contact', 'contactinfo'],
  decisionMaker: ['decisionmaker'],
  notes: ['notes', 'note'],
  fullName: ['fullname', 'contactname', 'decisionmaker', 'name', 'leadname'],
  roleTitle: ['roletitle', 'role', 'title', 'jobtitle', 'designation'],
  email: ['email', 'contactemail', 'workemail'],
  linkedin: ['linkedinurl', 'linkedin', 'profileurl'],
  personalPhone: ['personalphone', 'directphone', 'directmobile', 'mobile', 'mobilephone', 'whatsapp', 'cell'],
};

/**
 * Extract contacts from wide columns (Contact 1..N, Persona 1..N, Pain Owner, Decision Maker, or single contact columns).
 * Strictly NEVER copies company_phone into personal_phone.
 */
export function extractContactsFromRow(row, existingIndex = null) {
  const index = existingIndex || buildRowIndex(row);
  const contacts = [];

  if (index.hasNumberedSlots) {
    // 1. Check numbered slots: Contact 1..10 / Persona 1..10 / P1..P10
    for (const def of PREBUILT_SLOT_KEYS) {
      const fullName = sanitizeField(getIndexedField(index, def.name));
      const roleTitle = getIndexedField(index, def.role);
      const email = sanitizeField(getIndexedField(index, def.email));
      const linkedinUrl = sanitizeField(getIndexedField(index, def.linkedin));
      const personalPhone = sanitizeField(getIndexedField(index, def.phone));

      if (fullName || roleTitle || email || linkedinUrl || personalPhone) {
        const flags = computeChannelFlags({
          email,
          linkedin_url: linkedinUrl,
          personal_phone: personalPhone,
        });
        contacts.push({
          persona_slot: def.slot,
          persona_label: inferPersonaLabel(def.slot, roleTitle),
          full_name: fullName,
          role_title: roleTitle,
          ...flags,
        });
      }
    }
  }

  // 2. Fallback to un-numbered single-contact columns on the row (multi-row grouped trackers)
  if (contacts.length === 0) {
    const rawContactField = getIndexedField(index, COMPANY_FIELD_KEYS.contact);
    const rawDmField = getIndexedField(index, COMPANY_FIELD_KEYS.decisionMaker);
    const rawNotesField = getIndexedField(index, COMPANY_FIELD_KEYS.notes);
    const searchBlob = [rawContactField, rawDmField, rawNotesField].filter(Boolean).join(' ; ');

    const extractedEmailFromText = searchBlob.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null;
    const rawLiMatch = searchBlob.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[^\s;),]+/i)?.[0] || null;
    const extractedLinkedInFromText = rawLiMatch
      ? rawLiMatch.startsWith('http')
        ? rawLiMatch
        : `https://${rawLiMatch}`
      : null;
    const extractedPhoneFromText =
      rawContactField && /(mobile|whatsapp|wa\.me|direct)/i.test(rawContactField)
        ? rawContactField.match(/(?:\+?\d[\d\s\-()]{6,}\d)/)?.[0]?.trim() || null
        : null;

    const fullName = sanitizeField(
      getIndexedField(index, COMPANY_FIELD_KEYS.fullName) ||
        (rawContactField && !extractedEmailFromText && !/\d{6,}/.test(rawContactField) ? rawContactField : null)
    );
    const roleTitle = getIndexedField(index, COMPANY_FIELD_KEYS.roleTitle);
    const email = sanitizeField(getIndexedField(index, COMPANY_FIELD_KEYS.email) || extractedEmailFromText);
    const linkedinUrl = sanitizeField(
      getIndexedField(index, COMPANY_FIELD_KEYS.linkedin) || extractedLinkedInFromText
    );
    // Strictly personal/direct mobile fields — NEVER match company_phone / hq_phone / switchboard
    const personalPhone = sanitizeField(
      getIndexedField(index, COMPANY_FIELD_KEYS.personalPhone) || extractedPhoneFromText
    );

    if (fullName || roleTitle || email || linkedinUrl || personalPhone) {
      const flags = computeChannelFlags({
        email,
        linkedin_url: linkedinUrl,
        personal_phone: personalPhone,
      });
      contacts.push({
        persona_slot: isDecisionMakerRole(roleTitle) ? 2 : 1,
        persona_label: isDecisionMakerRole(roleTitle) ? 'Decision Maker' : 'Pain Owner',
        full_name: fullName,
        role_title: roleTitle,
        ...flags,
      });
    }
  }

  return contacts;
}

const CONTACT_KEY_PATTERN =
  /^(contact|persona|p)\d+|^(pain_owner|decision_maker)|^(full_name|contact_name|contact|name|lead_name|role_title|role|title|job_title|designation|email|contact_email|work_email|linkedin_url|linkedin|profile_url|personal_phone|direct_phone|direct_mobile|mobile|mobile_phone|whatsapp|cell)$/i;

const KEPT_RARE_KEYS = new Set([
  'coverage',
  'lsaconfidence',
  'manualseverity',
  'volume',
  'score',
  'runs',
  'signal',
  'why',
  'angle',
  'arabic',
]);

/**
 * Pack rare / tracker-specific columns into custom_context without losing anything.
 */
export function extractCustomContext(row, existingIndex = null) {
  const index = existingIndex || buildRowIndex(row);
  const custom = {};
  for (const { rawKey, val, keyNorm, keyAlpha } of index.entries) {
    if (CANONICAL_COMPANY_KEYS.has(keyNorm) || CANONICAL_COMPANY_KEYS.has(keyAlpha)) {
      if (!KEPT_RARE_KEYS.has(keyAlpha)) {
        continue;
      }
    }
    if (CONTACT_KEY_PATTERN.test(keyNorm) || CONTACT_KEY_PATTERN.test(keyAlpha)) {
      continue;
    }
    custom[rawKey] = val;
  }
  return custom;
}

/**
 * Normalize an array of parsed rows (from CSV, XLSX, JSON, or DOCX) into grouped companies with 1..N contact slots.
 */
export function normalizeCompanyRows(rawRows = [], columnOverrides = {}) {
  const grouped = new Map();
  const hasOverrides = columnOverrides && Object.keys(columnOverrides).length > 0;

  for (const originalRow of rawRows) {
    let row = originalRow;
    if (hasOverrides) {
      row = { ...originalRow };
      for (const [sourceCol, targetField] of Object.entries(columnOverrides)) {
        if (targetField && targetField !== '__ignore__' && sourceCol in originalRow) {
          row[targetField] = originalRow[sourceCol];
        }
      }
    }

    const index = buildRowIndex(row);
    const companyName = getIndexedField(index, COMPANY_FIELD_KEYS.companyName);
    if (!companyName) continue;

    const rawWebsite = getIndexedField(index, COMPANY_FIELD_KEYS.website);
    const normalizedWebsite = normalizeDomain(rawWebsite);
    const dedupKey = normalizedWebsite || `name:${companyName.toLowerCase()}`;

    const sector = getIndexedField(index, COMPANY_FIELD_KEYS.sector) || 'Technology';
    const subSector = getIndexedField(index, COMPANY_FIELD_KEYS.subSector);
    const locationRaw = getIndexedField(index, COMPANY_FIELD_KEYS.locationRaw);
    const companyPhone = sanitizeField(getIndexedField(index, COMPANY_FIELD_KEYS.companyPhone));
    const tier = getIndexedField(index, COMPANY_FIELD_KEYS.tier);
    const signalOrWhy = getIndexedField(index, COMPANY_FIELD_KEYS.signalOrWhy);
    const angle = getIndexedField(index, COMPANY_FIELD_KEYS.angle);
    const arabicName = getIndexedField(index, COMPANY_FIELD_KEYS.arabicName);
    const explicitRegion = getIndexedField(index, COMPANY_FIELD_KEYS.regionBucket);
    const regionBucket =
      explicitRegion && REGION_BUCKETS.includes(explicitRegion.toUpperCase())
        ? explicitRegion.toUpperCase()
        : classifyRegion(locationRaw, normalizedWebsite, companyPhone);

    const rowContext = extractCustomContext(row, index);
    const rowContacts = extractContactsFromRow(row, index);

    if (!grouped.has(dedupKey)) {
      grouped.set(dedupKey, {
        id: crypto.randomUUID(),
        dedup_key: dedupKey,
        company_name: companyName,
        website: normalizedWebsite,
        sector,
        sub_sector: subSector,
        location_raw: locationRaw,
        region_bucket: regionBucket,
        company_phone: companyPhone,
        tier,
        signal_or_why: signalOrWhy,
        angle,
        arabic_name: arabicName,
        custom_context: rowContext,
        pipeline_stage: 'NEW_LEADS',
        current_cycle: 1,
        contacts: [],
      });
    }

    const entry = grouped.get(dedupKey);
    // Merge stacked multi-row company context without overwriting values already captured.
    // New keys from later rows are still added.
    entry.custom_context = { ...rowContext, ...entry.custom_context };
    if (!entry.signal_or_why && signalOrWhy) entry.signal_or_why = signalOrWhy;
    if (!entry.angle && angle) entry.angle = angle;
    if (!entry.arabic_name && arabicName) entry.arabic_name = arabicName;
    if (!entry.company_phone && companyPhone) entry.company_phone = companyPhone;

    for (const c of rowContacts) {
      // Avoid duplicate identical contact email/name within the same company batch
      const alreadyExists = entry.contacts.some(
        (existing) =>
          (c.email && existing.email && c.email.toLowerCase() === existing.email.toLowerCase()) ||
          (c.full_name && existing.full_name && c.full_name.toLowerCase() === existing.full_name.toLowerCase())
      );
      if (alreadyExists) continue;

      let targetSlot = c.persona_slot;
      const slotTaken = entry.contacts.some((x) => x.persona_slot === targetSlot);
      if (slotTaken) {
        const used = new Set(entry.contacts.map((x) => x.persona_slot));
        targetSlot = 1;
        while (used.has(targetSlot)) targetSlot++;
      }

      entry.contacts.push({
        id: crypto.randomUUID(),
        ...c,
        persona_slot: targetSlot,
        persona_label: c.persona_label || inferPersonaLabel(targetSlot, c.role_title),
      });
    }
  }

  // Sort contacts by persona_slot ascending
  for (const company of grouped.values()) {
    company.contacts.sort((a, b) => a.persona_slot - b.persona_slot);
  }

  return Array.from(grouped.values());
}

// --- Flat LSA import -------------------------------------------------------
// The LSA export is one row per person, not per company. Rows are kept as
// independent leads even when two people share a company name.

const FLAT_KEYS = {
  email: ['email', 'e_mail', 'work_email'],
  first: ['fn', 'first_name', 'firstname'],
  last: ['ln', 'last_name', 'lastname'],
  phone: ['phone', 'company_phone', 'telephone'],
  title: ['jobtitle', 'job_title', 'title', 'role'],
  company: ['employeecompany', 'company', 'company_name', 'employer'],
  city: ['ct', 'city'],
  state: ['st', 'state', 'province'],
  country: ['country', 'country_code'],
};

function rowLookup(row = {}) {
  const map = new Map();
  for (const [key, value] of Object.entries(row)) {
    map.set(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''), value);
  }
  return (names) => {
    for (const name of names) {
      const value = map.get(name.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
    }
    return '';
  };
}

export function isFlatLsaRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const keys = new Set(Object.keys(rows[0] || {}).map((k) => k.toLowerCase()));
  return keys.has('employeecompany') && keys.has('email') && (keys.has('fn') || keys.has('jobtitle'));
}

export function normalizeFlatLeadRows(rawRows = [], { importOrderStart = 0 } = {}) {
  const leads = [];
  rawRows.forEach((row, index) => {
    const get = rowLookup(row);
    const companyName = get(FLAT_KEYS.company);
    const email = sanitizeField(get(FLAT_KEYS.email));
    if (!companyName || !email) return;

    const first = get(FLAT_KEYS.first);
    const last = get(FLAT_KEYS.last);
    const fullName = [first, last].filter(Boolean).join(' ').trim() || null;
    const roleTitle = get(FLAT_KEYS.title) || null;
    const city = get(FLAT_KEYS.city);
    const state = get(FLAT_KEYS.state);
    const country = (get(FLAT_KEYS.country) || 'US').toUpperCase();
    const locationRaw = [city, state, country].filter(Boolean).join(', ');
    const flags = computeChannelFlags({ email });

    leads.push({
      id: crypto.randomUUID(),
      company_name: companyName,
      website: null,
      sector: 'Home Services',
      sub_sector: null,
      location_raw: locationRaw || country,
      city: city || null,
      state: state || null,
      country,
      region_bucket: country === 'US' ? 'US' : 'UNCLASSIFIED',
      timezone: timezoneForLocation({ state, country }) || 'America/New_York',
      company_phone: sanitizeField(get(FLAT_KEYS.phone)),
      tier: null,
      signal_or_why: null,
      angle: null,
      arabic_name: null,
      custom_context: { source: 'LSA' },
      lead_source: 'LSA',
      is_flat_lead: 1,
      import_order: importOrderStart + index,
      pipeline_stage: 'NEW_LEADS',
      current_cycle: 1,
      is_complete: true,
      missing_fields: [],
      contacts: [
        {
          id: crypto.randomUUID(),
          persona_slot: 1,
          persona_label: inferPersonaLabel(1, roleTitle),
          full_name: fullName,
          role_title: roleTitle,
          ...flags,
        },
      ],
    });
  });
  return leads;
}
