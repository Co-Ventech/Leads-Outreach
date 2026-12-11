import { describe, expect, it, vi } from 'vitest';
import {
  getAccessToken,
  listGmailInbox,
  sendGmailEmail,
  verifyGmailAccount,
} from '../src/gmailApi.js';

function account(refreshToken) {
  return {
    id: 'gmail',
    provider: 'GMAIL_API',
    fromEmail: 'zubair@co-ventech.com',
    fromName: 'Zubair',
    gmail: {
      clientId: 'client-id',
      clientSecret: 'client-secret',
      refreshToken,
    },
  };
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  };
}

describe('Gmail API transport', () => {
  it('caches the access token between calls', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('oauth2.googleapis.com')) {
        return jsonResponse({ access_token: 'tok-1', expires_in: 3600 });
      }
      return jsonResponse({ emailAddress: 'zubair@co-ventech.com' });
    });

    const acc = account('refresh-cache');
    const first = await getAccessToken(acc, { fetchImpl });
    const second = await getAccessToken(acc, { fetchImpl });

    expect(first).toBe('tok-1');
    expect(second).toBe('tok-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends a raw MIME message and returns the generated Message-ID', async () => {
    const seen = {};
    const fetchImpl = vi.fn(async (url, opts) => {
      if (url.includes('oauth2.googleapis.com')) {
        return jsonResponse({ access_token: 'tok-send', expires_in: 3600 });
      }
      seen.url = url;
      seen.body = JSON.parse(opts.body);
      return jsonResponse({ id: 'gmail-msg-1', threadId: 'thread-1' });
    });

    const result = await sendGmailEmail(
      {
        account: account('refresh-send'),
        to: 'lead@example.com',
        toName: 'Lead Person',
        subject: 'Hello',
        text: 'Body text',
        html: '<p>Body text</p>',
      },
      { fetchImpl }
    );

    expect(seen.url).toContain('/gmail/v1/users/me/messages/send');
    const decoded = Buffer.from(
      seen.body.raw.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');
    expect(decoded).toContain('To: Lead Person <lead@example.com>');
    expect(decoded).toContain('Subject: Hello');
    expect(result.id).toBe('gmail-msg-1');
    expect(result.messageId).toBeTruthy();
  });

  it('rejects a refresh token belonging to a different mailbox', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('oauth2.googleapis.com')) {
        return jsonResponse({ access_token: 'tok-verify', expires_in: 3600 });
      }
      return jsonResponse({ emailAddress: 'someone.else@co-ventech.com' });
    });

    const result = await verifyGmailAccount(account('refresh-verify'), { fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('someone.else@co-ventech.com');
  });

  it('lists unread replies as parsed inbound payloads', async () => {
    const mime = [
      'From: Lead Person <lead@example.com>',
      'To: Zubair <zubair@co-ventech.com>',
      'Subject: Re: Hello',
      'Message-ID: <reply-1@example.com>',
      'In-Reply-To: <outbound-1@co-ventech.com>',
      'References: <outbound-1@co-ventech.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Sounds good, book us in.',
    ].join('\r\n');
    const raw = Buffer.from(mime).toString('base64url');

    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('oauth2.googleapis.com')) {
        return jsonResponse({ access_token: 'tok-inbox', expires_in: 3600 });
      }
      if (url.includes('/messages?')) {
        return jsonResponse({ messages: [{ id: 'g-1', threadId: 't-1' }] });
      }
      if (url.includes('/messages/g-1')) {
        return jsonResponse({ raw });
      }
      return jsonResponse({});
    });

    const messages = await listGmailInbox({ account: account('refresh-inbox') }, { fetchImpl });
    expect(messages).toHaveLength(1);
    expect(messages[0].from_email).toBe('lead@example.com');
    expect(messages[0].in_reply_to).toBe('<outbound-1@co-ventech.com>');
    expect(messages[0].body).toContain('book us in');
  });

  it('fails clearly when credentials are missing', async () => {
    const acc = { ...account(''), gmail: { clientId: '', clientSecret: '', refreshToken: '' } };
    await expect(getAccessToken(acc, { fetchImpl: vi.fn() })).rejects.toThrow(
      /Gmail API is not configured/
    );
  });
});
