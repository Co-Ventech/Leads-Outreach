export async function login(c) {
  const body = await c.req.json().catch(() => ({}));
  const expectedUser = c.env.ADMIN_USERNAME || 'admin';
  const expectedPass = c.env.ADMIN_PASSWORD || 'coventech-admin';
  const token = c.env.ADMIN_TOKEN || 'coventech-local-session-token';

  if (body.username !== expectedUser || body.password !== expectedPass) {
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

  const expectedToken = c.env.ADMIN_TOKEN || 'coventech-local-session-token';
  const authHeader = c.req.header('authorization') || '';
  if (authHeader !== `Bearer ${expectedToken}`) {
    return c.json({ authenticated: false, authRequired: true }, 401);
  }
  return c.json({ authenticated: true, authRequired: true, user });
}
