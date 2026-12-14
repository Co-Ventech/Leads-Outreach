/**
 * Constant-time string comparison for secrets (API keys, tokens, passwords).
 * Length differences are folded into the result; no early exit on first byte.
 */
export function timingSafeEqualString(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}
