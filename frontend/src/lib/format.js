export function formatPriority(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[^a-z0-9+]/g, '');

  if (['a', 'a+', '1', 'tier1', 'high', 'highpriority', 'critical'].includes(key)) {
    return 'High Priority';
  }
  if (['b', '2', 'tier2', 'medium', 'mediumpriority', 'midmarket'].includes(key)) {
    return 'Medium Priority';
  }
  if (['c', '3', 'tier3', 'low', 'lowpriority'].includes(key)) {
    return 'Low Priority';
  }
  return raw;
}
