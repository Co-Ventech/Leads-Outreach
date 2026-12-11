/**
 * Regional send scheduling: 11 AM in the lead's local timezone, spread across
 * a short jittered window, with follow-up offsets anchored to INITIAL.
 */
export const STEP_OFFSET_DAYS = {
  INITIAL: 0,
  FU_3D: 3,
  FU_7D: 7,
  FU_14D: 14,
  FU_21D: 21,
};

export const SEND_FREQUENCIES = ['daily', 'weekly', 'monthly'];

export const REGION_TIMEZONES = {
  UAE: 'Asia/Dubai',
  KSA: 'Asia/Riyadh',
  PAKISTAN: 'Asia/Karachi',
  US: 'America/New_York',
  MENA_OTHER: 'Asia/Dubai',
};

// State-level resolution matters for US leads: Arizona, Colorado, Washington and
// the West Coast do not share the Eastern 11:00 window.
export const US_STATE_TIMEZONES = {
  AL: 'America/Chicago', AK: 'America/Anchorage', AZ: 'America/Phoenix',
  AR: 'America/Chicago', CA: 'America/Los_Angeles', CO: 'America/Denver',
  CT: 'America/New_York', DE: 'America/New_York', DC: 'America/New_York',
  FL: 'America/New_York', GA: 'America/New_York', HI: 'Pacific/Honolulu',
  ID: 'America/Denver', IL: 'America/Chicago', IN: 'America/Indiana/Indianapolis',
  IA: 'America/Chicago', KS: 'America/Chicago', KY: 'America/New_York',
  LA: 'America/Chicago', ME: 'America/New_York', MD: 'America/New_York',
  MA: 'America/New_York', MI: 'America/Detroit', MN: 'America/Chicago',
  MS: 'America/Chicago', MO: 'America/Chicago', MT: 'America/Denver',
  NE: 'America/Chicago', NV: 'America/Los_Angeles', NH: 'America/New_York',
  NJ: 'America/New_York', NM: 'America/Denver', NY: 'America/New_York',
  NC: 'America/New_York', ND: 'America/Chicago', OH: 'America/New_York',
  OK: 'America/Chicago', OR: 'America/Los_Angeles', PA: 'America/New_York',
  RI: 'America/New_York', SC: 'America/New_York', SD: 'America/Chicago',
  TN: 'America/Chicago', TX: 'America/Chicago', UT: 'America/Denver',
  VT: 'America/New_York', VA: 'America/New_York', WA: 'America/Los_Angeles',
  WV: 'America/New_York', WI: 'America/Chicago', WY: 'America/Denver',
};

export const COUNTRY_TIMEZONES = {
  US: 'America/New_York',
  CA: 'America/Toronto',
  GB: 'Europe/London',
  CO: 'America/Bogota',
};

/**
 * Resolve a timezone from granular location data first (US state, country), then
 * from the coarse region bucket. LSA leads have no region text, only ct/st/country.
 */
export function timezoneForLocation({ state, country, region_bucket } = {}) {
  const st = String(state || '').trim().toUpperCase();
  if (US_STATE_TIMEZONES[st]) return US_STATE_TIMEZONES[st];
  const c = String(country || '').trim().toUpperCase();
  if (COUNTRY_TIMEZONES[c]) return COUNTRY_TIMEZONES[c];
  const bucket = String(region_bucket || '').toUpperCase();
  return REGION_TIMEZONES[bucket] || null;
}

// Keywords are only consulted when the coarse region bucket cannot decide
// (MENA_OTHER / UNCLASSIFIED), so distinct Gulf countries keep a true 11 AM.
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

export function parseRegionTimezones(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Prefer the explicit bucket; fall back to location text for MENA_OTHER.
 * Returns null when the lead's timezone cannot be trusted.
 */
export function resolveTimezone(company = {}, overrides = {}) {
  if (company.timezone) return String(company.timezone);
  const byLocation = timezoneForLocation({
    state: company.state || company.region_state,
    country: company.country,
    region_bucket: company.region_bucket,
  });
  if (byLocation && company.country) return byLocation;
  const bucket = String(company.region_bucket || '').toUpperCase();
  const location = String(company.location_raw || '');
  const merged = { ...REGION_TIMEZONES, ...overrides };

  if (bucket === 'MENA_OTHER' || bucket === 'UNCLASSIFIED' || !bucket) {
    for (const [pattern, tz] of LOCATION_TIMEZONES) {
      if (pattern.test(location)) return tz;
    }
  }
  return merged[bucket] || null;
}

function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const map = {};
  for (const part of parts) map[part.type] = part.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour === '24' ? '0' : map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function timezoneOffsetMs(date, timeZone) {
  const p = localParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - date.getTime();
}

/** Convert a wall-clock time in a timezone to its UTC instant. */
function zonedTimeToUtc(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let offset = timezoneOffsetMs(new Date(guess), timeZone);
  let candidate = guess - offset;
  const secondOffset = timezoneOffsetMs(new Date(candidate), timeZone);
  if (secondOffset !== offset) candidate = guess - secondOffset;
  return candidate;
}

function addLocalDays(year, month, day, days) {
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Next occurrence of `hour:minute` in the given timezone. */
export function nextLocalHourInstant({
  timezone,
  hour = 11,
  minute = 0,
  frequency = 'daily',
  weekday = 1,
  dayOfMonth = 1,
  now = new Date(),
}) {
  const p = localParts(now, timezone);
  const freq = SEND_FREQUENCIES.includes(String(frequency).toLowerCase())
    ? String(frequency).toLowerCase()
    : 'daily';
  const at = (year, month, day) => zonedTimeToUtc(year, month, day, hour, minute, timezone);

  if (freq === 'weekly') {
    const wanted = ((Number(weekday) || 0) % 7 + 7) % 7;
    const current = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    let date = addLocalDays(p.year, p.month, p.day, (wanted - current + 7) % 7);
    if (at(date.year, date.month, date.day) <= now.getTime()) {
      date = addLocalDays(date.year, date.month, date.day, 7);
    }
    return at(date.year, date.month, date.day);
  }

  if (freq === 'monthly') {
    const wanted = Math.max(1, Math.min(31, Number(dayOfMonth) || 1));
    for (let offset = 0; offset < 4; offset++) {
      const year = p.year + Math.floor((p.month - 1 + offset) / 12);
      const month = ((p.month - 1 + offset) % 12) + 1;
      const day = Math.min(wanted, daysInMonth(year, month));
      const candidate = at(year, month, day);
      if (candidate > now.getTime()) return candidate;
    }
  }

  let date = { year: p.year, month: p.month, day: p.day };
  if (at(date.year, date.month, date.day) <= now.getTime()) {
    date = addLocalDays(date.year, date.month, date.day, 1);
  }
  return at(date.year, date.month, date.day);
}

function jitterMs(windowMinutes, randomFn = Math.random) {
  const window = Math.max(0, Number(windowMinutes) || 0);
  if (window === 0) return 0;
  return Math.floor(randomFn() * window * 60_000);
}

/** Next send window (local) plus jitter, as a UTC ISO string. */
export function nextSendWindow({
  timezone,
  hour = 11,
  minute = 0,
  frequency = 'daily',
  weekday = 1,
  dayOfMonth = 1,
  windowMinutes = 10,
  now = new Date(),
  randomFn,
} = {}) {
  return new Date(
    nextLocalHourInstant({ timezone, hour, minute, frequency, weekday, dayOfMonth, now }) +
      jitterMs(windowMinutes, randomFn)
  ).toISOString();
}

/** Move `days` calendar days from a base instant, then snap to the local time window. */
export function addDaysWindow({
  baseIso,
  days = 0,
  timezone,
  hour = 11,
  minute = 0,
  windowMinutes = 10,
  randomFn,
} = {}) {
  const base = new Date(baseIso);
  const p = localParts(base, timezone);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + Number(days || 0)));
  const target = zonedTimeToUtc(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    hour,
    minute,
    timezone
  );
  return new Date(target + jitterMs(windowMinutes, randomFn)).toISOString();
}
