const QUOTE_HEADER_PATTERNS = [
  /^On\s+[\s\S]{0,400}?wrote:\s*$/im,
  /^-{2,}\s*Original Message\s*-{2,}\s*$/im,
  /^From:\s+.+$/im,
  /^_{5,}\s*$/m,
];

const FOOTER_PATTERNS = [
  /^-{2,}\s*$/,
  /^_{5,}\s*$/,
  /^Sent from my .+$/i,
  /^Get Outlook for .+$/i,
  /^This (email|message) and any (attachments|files).+$/i,
  /^Confidentiality Notice\b.+$/i,
  /^If this isn't relevant, reply STOP\b.*$/i,
];

/**
 * Keep only the prospect's own reply text: drop quote headers, quoted lines,
 * and common signature/footer blocks.
 */
export function stripQuotedReply(body = '') {
  const original = String(body || '').replace(/\r\n?/g, '\n').trim();
  if (!original) return '';

  let cut = original.length;
  for (const pattern of QUOTE_HEADER_PATTERNS) {
    const match = pattern.exec(original);
    if (match && match.index < cut) cut = match.index;
  }

  const kept = [];
  for (const line of original.slice(0, cut).split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('>')) continue;
    if (FOOTER_PATTERNS.some((pattern) => pattern.test(trimmed))) break;
    kept.push(line);
  }

  const clean = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return clean || original;
}
