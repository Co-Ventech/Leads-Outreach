// Transparent 1x1 GIF (43 bytes)
export const TRANSPARENT_1X1_GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0xff, 0xff,
  0xff, 0x00, 0x00, 0x00, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00,
  0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
]);

/**
 * Determine whether a tracking pixel hit is likely an Apple Mail Privacy Protection prefetch
 * or an instant scanner prefetch within <5 seconds of sent_at.
 */
export function classifyPixelHit({ userAgent = '', ipAddress = '', sentAt = null, now = new Date() }) {
  const ua = String(userAgent || '').toLowerCase();
  const ip = String(ipAddress || '').trim();

  // 1. Immediate prefetch within < 5000ms of send
  if (sentAt) {
    const sentTime = new Date(sentAt).getTime();
    if (!Number.isNaN(sentTime) && now.getTime() - sentTime < 5000) {
      return 'APPLE_PROXY_PREFETCH';
    }
  }

  // 2. Known Apple Mail Privacy Protection signatures. Apple Mail desktop/iOS
  // often uses an AppleWebKit UA without Chrome/Firefox/Edge tokens, while the
  // MPP proxy may send the bare "Mozilla/5.0" UA.
  const isAppleProxyUA =
    (ua.includes('mozilla/5.0') &&
      (ua.includes('applewebkit') || ua === 'mozilla/5.0') &&
      !ua.includes('chrome/') &&
      !ua.includes('chromium') &&
      !ua.includes('firefox/') &&
      !ua.includes('edg/') &&
      (ua.includes('apple-proxy') ||
        ua.includes('macintosh') ||
        ua.includes('iphone') ||
        ua.includes('ipad') ||
        ua.includes('apple mail') ||
        ua === 'mozilla/5.0')) ||
    ua.trim() === 'mozilla/5.0';

  if (
    isAppleProxyUA ||
    ua.includes('apple-proxy') ||
    ua.includes('mailprivacy') ||
    ua.includes('icloud') ||
    ua.includes('privaterelay') ||
    ip.startsWith('17.')
  ) {
    return 'APPLE_PROXY_PREFETCH';
  }

  // Otherwise genuine open
  return 'OPENED';
}
