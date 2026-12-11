/**
 * Calculate the next staggered warm-up send timestamp obeying:
 * - daily_send_cap (default 40/day)
 * - min_delay_sec .. max_delay_sec jitter (default 60..120s)
 */
export function computeNextWarmupSlot({
  now = new Date(),
  queuedOrSentTimestamps = [],
  dailyCap = 40,
  minDelaySec = 60,
  maxDelaySec = 120,
  randomFn = Math.random,
}) {
  const cap = Math.max(1, Number(dailyCap) || 40);
  const minDelay = Math.max(1, Number(minDelaySec) || 60);
  const maxDelay = Math.max(minDelay, Number(maxDelaySec) || 120);

  const jitterSec = Math.floor(minDelay + randomFn() * (maxDelay - minDelay + 1));

  // Bucket existing timestamps by UTC YYYY-MM-DD
  const countsByDay = new Map();
  let latestTs = now.getTime();

  for (const raw of queuedOrSentTimestamps) {
    if (!raw) continue;
    const t = new Date(raw).getTime();
    if (Number.isNaN(t)) continue;
    const dayKey = new Date(t).toISOString().slice(0, 10);
    countsByDay.set(dayKey, (countsByDay.get(dayKey) || 0) + 1);
    if (t > latestTs) latestTs = t;
  }

  let candidateMs = Math.max(now.getTime(), latestTs) + jitterSec * 1000;

  // Advance day-by-day if candidate's day already reached dailyCap
  for (let guard = 0; guard < 60; guard++) {
    const candidateDay = new Date(candidateMs).toISOString().slice(0, 10);
    const count = countsByDay.get(candidateDay) || 0;
    if (count < cap) {
      return new Date(candidateMs).toISOString();
    }
    // Roll over to 08:00:00Z of the next day + jitter
    const nextDay = new Date(`${candidateDay}T08:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    candidateMs = nextDay.getTime() + jitterSec * 1000;
  }

  return new Date(candidateMs).toISOString();
}
