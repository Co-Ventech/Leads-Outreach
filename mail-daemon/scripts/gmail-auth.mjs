#!/usr/bin/env node
/**
 * One-time helper: exchange a Google OAuth consent grant for a Gmail API
 * refresh token. Run this on your own machine (it opens a local loopback URL,
 * so no data leaves your computer except the code exchange with Google).
 *
 * Usage:
 *   node scripts/gmail-auth.mjs <CLIENT_ID> <CLIENT_SECRET>
 *
 * Steps:
 *   1. Create an OAuth client of type "Desktop app" in Google Cloud Console.
 *   2. Enable "Gmail API" for the project.
 *   3. Add the Gmail address as a test user on the OAuth consent screen
 *      (if the app is in "Testing").
 *   4. Run this script, sign in as the mailbox owner, approve access.
 *   5. Copy the printed refresh token into the GMAIL_REFRESH_TOKEN secret.
 */
import http from 'node:http';
import { exec } from 'node:child_process';

const clientId = process.argv[2] || process.env.GMAIL_CLIENT_ID || '';
const clientSecret = process.argv[3] || process.env.GMAIL_CLIENT_SECRET || '';
const port = Number(process.env.OAUTH_PORT || 8765);
const redirectUri = `http://localhost:${port}/oauth2callback`;
const scope = 'https://www.googleapis.com/auth/gmail.modify';

if (!clientId || !clientSecret) {
  console.error('Usage: node scripts/gmail-auth.mjs <CLIENT_ID> <CLIENT_SECRET>');
  process.exit(1);
}

const authUrl =
  'https://accounts.google.com/o/oauth2/v2/auth?' +
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    access_type: 'offline',
    prompt: 'consent',
  }).toString();

console.log('\n1. Open this URL in a browser and sign in as the Gmail mailbox owner:\n');
console.log(authUrl);
console.log(`\n2. Approve access. You will be redirected to ${redirectUri}\n`);
exec(`start "" "${authUrl}"`, () => {});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/oauth2callback') {
    res.writeHead(404).end('not found');
    return;
  }

  const error = url.searchParams.get('error');
  const code = url.searchParams.get('code');
  if (error || !code) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end(`Authorization failed: ${error || 'no code returned'}`);
    console.error(`\nAuthorization failed: ${error || 'no code returned'}`);
    server.close();
    process.exit(1);
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const payload = await tokenRes.json();
    if (!tokenRes.ok || !payload.refresh_token) {
      throw new Error(JSON.stringify(payload));
    }

    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Done. You can close this tab and return to the terminal.');
    console.log('\nGMAIL_REFRESH_TOKEN:\n');
    console.log(payload.refresh_token);
    console.log('\nStore it as the GMAIL_REFRESH_TOKEN secret (Cloudflare + Railway).\n');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(`Token exchange failed: ${err.message}`);
    console.error(`\nToken exchange failed: ${err.message}`);
    server.close();
    process.exit(1);
  }

  server.close();
  process.exit(0);
});

server.listen(port, () => {
  console.log(`Waiting for the Google redirect on port ${port}... (5 minute timeout)`);
});

setTimeout(() => {
  console.error('\nTimed out after 5 minutes. Re-run the script.');
  server.close();
  process.exit(1);
}, 5 * 60 * 1000);
