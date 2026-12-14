import { timingSafeEqualString } from '../utils/secureCompare.js';

export async function login(c) {
  const body = await c.req.json().catch(() => ({}));
  const expectedUser = c.env.ADMIN_USERNAME || 'admin';
  const expectedPass = c.env.ADMIN_PASSWORD || '';
  const token = c.env.ADMIN_TOKEN || '';

  // Never fall back to default credentials from source control.
  if (!expectedPass || !token) {
    return c.json({ error: 'Admin login is not configured' }, 503);
  }

  if (
    !timingSafeEqualString(body.username ?? '', expectedUser) ||
    !timingSafeEqualString(body.password ?? '', expectedPass)
  ) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  return c.json({
    token,
    user: { username: expectedUser, role: 'admin' },
  });
}

export async function session(c) {
  const authRequired = String(c.env.ADMIN_AUTH_REQUIRED || '').toLowerCase() === 'true';
  const user = { username: c.env.ADMIN_USERNAME || 'admin', role: 'admin' };
  if (!authRequired) {
    return c.json({ authenticated: true, authRequired: false, user });
  }

  const expectedToken = c.env.ADMIN_TOKEN || '';
  const authHeader = c.req.header('authorization') || '';
  if (!expectedToken || !timingSafeEqualString(authHeader, `Bearer ${expectedToken}`)) {
    return c.json({ authenticated: false, authRequired: true }, 401);
  }
  return c.json({ authenticated: true, authRequired: true, user });
}
