import { describe, expect, it, vi } from 'vitest';
import {
  injectTrackingPixel,
  processDueEmailsOnce,
  sanitizeHeaderName,
} from '../src/smtpWorker.js';
import {
  forwardInboundReply,
  parseInboundEmail,
  syncUnseenEmails,
} from '../src/imapWorker.js';
import {
  configFromEnv,
  fetchMailConfig,
  imapConnectionKey,
  isSmtpConfigured,
  mergeMailConfig,
  smtpConnectionKey,
} from '../src/mailConfig.js';

describe('Node.js Mail Daemon (SMTP Pixel Injection & IMAP Reply Sync)', () => {
  it('injects the 1x1 tracking pixel into outbound HTML email bodies', () => {
    const html = injectTrackingPixel('Hello Omar,\nLet us chat.', 'https://api.coventech.io/', 'msg-999');
    expect(html).toContain('Hello Omar,<br/>Let us chat.');
    expect(html).toContain('https://api.coventech.io/api/pixel/msg-999.gif');
    expect(html).toContain('width="1" height="1"');
  });

  it('polls due emails, sends via the SMTP transport, and confirms smtp_message_id back to Worker', async () => {
    const transport = {
      sendMail: vi.fn(async () => ({ messageId: '<msg-abc@test>' })),
    };
    const fetchMock = vi.fn(async (url, opts) => {
      if (url.endsWith('/api/internal/outbound-due')) {
        return {
          ok: true,
          json: async () => ({
            due: [
              {
                id: 'msg-abc',
                to_email: 'nadia@desertfintech.ae',
                to_name: 'Nadia Hassan',
                subject: 'Desert Fintech QA Pods',
                body: 'Hi Nadia, quick question.',
              },
            ],
          }),
        };
      }
      if (url.endsWith('/api/internal/outbound-sent')) {
        const payload = JSON.parse(opts.body);
        expect(payload.message_id).toBe('msg-abc');
        expect(payload.smtp_message_id).toBeTruthy();
        return { ok: true, json: async () => ({ ok: true }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const sent = await processDueEmailsOnce({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret-key',
      publicWorkerUrl: 'http://localhost:8787',
      transport,
      fetchImpl: fetchMock,
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].message_id).toBe('msg-abc');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('parses raw RFC-5322 inbound reply headers and forwards In-Reply-To to Worker', async () => {
    const rawMime = [
      'From: Nadia Hassan <nadia@desertfintech.ae>',
      'To: Co-Ventech <outreach@coventech.io>',
      'Subject: Re: Desert Fintech QA Pods',
      'Message-ID: <reply-555@desertfintech.ae>',
      'In-Reply-To: <msg-abc@coventech.local>',
      'References: <msg-abc@coventech.local>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Yes, Tuesday at 11am GST works for us.',
    ].join('\r\n');

    const parsed = await parseInboundEmail(rawMime);
    expect(parsed.from_email).toBe('nadia@desertfintech.ae');
    expect(parsed.in_reply_to).toBe('<msg-abc@coventech.local>');
    expect(parsed.body).toContain('Tuesday at 11am GST');

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ matched: true }),
    }));

    const res = await forwardInboundReply({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret-key',
      payload: parsed,
      fetchImpl: fetchMock,
    });
    expect(res.matched).toBe(true);
  });
});

describe('Batch 2: SMTP readiness, cap/jitter, header sanitization & IMAP unmatched handling', () => {
  it('treats missing SMTP credentials as unconfigured so dispatch is skipped', () => {
    const fallback = configFromEnv({});
    expect(isSmtpConfigured(fallback)).toBe(false);

    const missingPassword = mergeMailConfig(
      {
        smtp_host: 'smtp.example.com',
        smtp_user: 'outreach@example.com',
        configured: { smtp_host: true, smtp_user: true, smtp_pass: false },
      },
      fallback
    );
    expect(isSmtpConfigured(missingPassword)).toBe(false);

    const configured = mergeMailConfig(
      {
        smtp_host: 'smtp.example.com',
        smtp_user: 'outreach@example.com',
        smtp_pass: 'app-password',
        configured: { smtp_host: true, smtp_user: true, smtp_pass: true },
      },
      fallback
    );
    expect(isSmtpConfigured(configured)).toBe(true);
  });

  it('enforces the daily cap and uses configurable jitter between live sends', async () => {
    const due = Array.from({ length: 5 }, (_, index) => ({
      id: `msg-${index}`,
      to_email: `person${index}@example.com`,
      to_name: 'Nadia "Hassan"\r\nBcc: evil@example.com',
      subject: 'Capped send',
      body: 'Hello',
    }));
    const sendMail = vi.fn(async (mail) => ({ messageId: `<sent-${mail.to.address}@test>` }));
    const sleepFn = vi.fn(async () => {});
    const fetchMock = vi.fn(async (url) => {
      if (url.includes('/api/internal/outbound-due')) {
        return {
          ok: true,
          json: async () => ({ due, sent_today: 38, daily_cap: 40 }),
        };
      }
      if (url.includes('/api/internal/outbound-sent')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const results = await processDueEmailsOnce({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret-key',
      publicWorkerUrl: 'http://localhost:8787',
      transport: { sendMail },
      minDelayMs: 60_000,
      maxDelayMs: 120_000,
      randomFn: () => 0.5,
      sleepFn,
      fetchImpl: fetchMock,
    });

    expect(results).toHaveLength(2);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledTimes(1);
    const delay = sleepFn.mock.calls[0][0];
    expect(delay).toBeGreaterThanOrEqual(60_000);
    expect(delay).toBeLessThanOrEqual(120_000);

    const to = sendMail.mock.calls[0][0].to;
    expect(typeof to).toBe('object');
    expect(to.name).not.toMatch(/[\r\n"]/);
    expect(to.address).toBe('person0@example.com');
    expect(sanitizeHeaderName('Nadia "Hassan"\r\nBcc: evil@example.com')).not.toMatch(/[\r\n"]/);
  });

  it('leaves unmatched IMAP messages unseen and only marks matched messages seen', async () => {
    const matchedRaw = [
      'From: Matched <matched@example.com>',
      'To: outreach@example.com',
      'Subject: Re: Matched',
      'Message-ID: <reply-matched@example.com>',
      'In-Reply-To: <out@example.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Matched body',
    ].join('\r\n');
    const unmatchedRaw = [
      'From: Unmatched <unmatched@example.com>',
      'To: outreach@example.com',
      'Subject: Re: Unknown',
      'Message-ID: <reply-unmatched@example.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Unmatched body',
    ].join('\r\n');

    const release = vi.fn();
    const client = {
      getMailboxLock: vi.fn(async () => ({ release })),
      search: vi.fn(async () => [101, 102]),
      fetchOne: vi.fn(async (uid) => ({
        source: Buffer.from(uid === 101 ? matchedRaw : unmatchedRaw),
      })),
      messageFlagsAdd: vi.fn(async () => {}),
    };
    const onLog = vi.fn();
    const fetchImpl = vi.fn(async (url, options) => {
      const payload = JSON.parse(options.body);
      if (payload.from_email === 'matched@example.com') {
        return { ok: true, json: async () => ({ ok: true, matched: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          matched: false,
          reason: 'No matching outbound message found',
        }),
      };
    });

    await syncUnseenEmails({
      client,
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret-key',
      fetchImpl,
      onLog,
    });

    expect(release).toHaveBeenCalledTimes(1);
    expect(client.messageFlagsAdd).toHaveBeenCalledTimes(1);
    expect(client.messageFlagsAdd.mock.calls[0][0]).toBe(101);
    expect(client.messageFlagsAdd.mock.calls[0][1]).toEqual(['\\Seen']);
    expect(onLog.mock.calls.some(([line]) => String(line).includes('left unseen'))).toBe(true);
  });

  it('does not rely on unseen mail and advances the UID cursor', async () => {
    const matchRaw = [
      'From: Matched <matched@example.com>',
      'To: outreach@example.com',
      'Subject: Re: Hello',
      'Message-ID: <reply-seen@example.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Already read in Gmail',
    ].join('\r\n');
    const searches = [];
    const client = {
      getMailboxLock: vi.fn(async () => ({ release: vi.fn() })),
      search: vi.fn(async (query) => {
        searches.push(query);
        return query.uid ? [] : [201];
      }),
      fetchOne: vi.fn(async () => ({ source: Buffer.from(matchRaw) })),
      messageFlagsAdd: vi.fn(async () => {}),
    };
    const state = { lastUid: 0 };
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, matched: true }),
    }));

    await syncUnseenEmails({
      client,
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'k',
      fetchImpl,
      onLog: vi.fn(),
      state,
    });
    expect(searches[0].seen).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(state.lastUid).toBe(201);

    await syncUnseenEmails({
      client,
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'k',
      fetchImpl,
      onLog: vi.fn(),
      state,
    });
    expect(searches[1].uid).toBe('202:*');
  });
});

describe('Batch 3: Dynamic mail config pickup', () => {
  it('merges configured Worker settings with .env fallbacks and updates connection keys', () => {
    const fallback = configFromEnv({
      SMTP_HOST: 'env.smtp',
      SMTP_PORT: '2525',
      SMTP_SECURE: 'true',
      SMTP_USER: 'env-smtp-user',
      SMTP_PASS: 'env-smtp-pass',
      SMTP_FROM_NAME: 'Env From',
      SMTP_FROM_EMAIL: 'env@example.com',
      IMAP_HOST: 'env.imap',
      IMAP_PORT: '1993',
      IMAP_SECURE: 'false',
      IMAP_USER: 'env-imap-user',
      IMAP_PASS: 'env-imap-pass',
      MIN_SEND_DELAY_MS: '5000',
      MAX_SEND_DELAY_MS: '10000',
      DAILY_SEND_CAP: '12',
    });

    const merged = mergeMailConfig(
      {
        smtp_host: 'smtp.remote',
        smtp_port: '465',
        smtp_secure: true,
        smtp_user: 'remote-smtp-user',
        smtp_pass: 'remote-smtp-pass',
        from_name: 'Remote From',
        from_email: 'remote@example.com',
        imap_host: 'imap.remote',
        imap_port: '2993',
        imap_secure: true,
        imap_user: 'remote-imap-user',
        imap_pass: 'remote-imap-pass',
        min_delay_sec: '70',
        max_delay_sec: '80',
        daily_send_cap: '30',
        configured: {
          smtp_host: true,
          smtp_port: true,
          smtp_secure: true,
          smtp_user: true,
          smtp_pass: true,
          from_name: true,
          from_email: true,
          imap_host: true,
          imap_port: false,
          imap_secure: true,
          imap_user: true,
          imap_pass: true,
          min_delay_sec: true,
          max_delay_sec: true,
          daily_send_cap: true,
        },
      },
      fallback
    );

    expect(merged.smtp.host).toBe('smtp.remote');
    expect(merged.smtp.port).toBe('465');
    expect(merged.smtp.secure).toBe(true);
    expect(merged.smtp.pass).toBe('remote-smtp-pass');
    expect(merged.smtp.fromName).toBe('Remote From');
    expect(merged.imap.host).toBe('imap.remote');
    expect(merged.imap.port).toBe('1993'); // not configured remotely -> .env fallback
    expect(merged.imap.secure).toBe(true);
    expect(merged.imap.pass).toBe('remote-imap-pass');
    expect(merged.minDelayMs).toBe(70_000);
    expect(merged.maxDelayMs).toBe(80_000);
    expect(merged.dailyCap).toBe(30);

    expect(imapConnectionKey(merged)).not.toBe(
      imapConnectionKey({ ...merged, imap: { ...merged.imap, pass: 'changed' } })
    );
    expect(smtpConnectionKey(merged)).not.toBe(
      smtpConnectionKey({ ...merged, smtp: { ...merged.smtp, pass: 'changed' } })
    );
  });

  it('fetches live Worker config and falls back to .env when unreachable', async () => {
    const env = {
      SMTP_HOST: 'env.smtp',
      SMTP_USER: 'env-user',
      SMTP_PASS: 'env-pass',
      IMAP_HOST: 'env.imap',
      IMAP_USER: 'env-user',
      IMAP_PASS: 'env-pass',
    };
    const fetchImpl = vi.fn(async (url, options) => {
      expect(String(url)).toContain('/api/internal/mail-config');
      expect(options.headers.Authorization).toBe('Bearer secret');
      return {
        ok: true,
        json: async () => ({
          smtp_host: 'smtp.live',
          smtp_port: '587',
          smtp_secure: false,
          smtp_user: 'live-user',
          smtp_pass: 'live-pass',
          from_name: 'Live Outreach',
          from_email: 'live@example.com',
          imap_host: 'imap.live',
          imap_port: '993',
          imap_secure: true,
          imap_user: 'live-user',
          imap_pass: 'live-imap-pass',
          daily_send_cap: '40',
          min_delay_sec: '60',
          max_delay_sec: '120',
          configured: {
            smtp_host: true,
            smtp_port: true,
            smtp_user: true,
            smtp_pass: true,
            imap_host: true,
            imap_user: true,
            imap_pass: true,
          },
        }),
      };
    });

    const live = await fetchMailConfig({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret',
      env,
      fetchImpl,
    });
    expect(live.source).toBe('worker');
    expect(live.smtp.host).toBe('smtp.live');
    expect(live.smtp.pass).toBe('live-pass');
    expect(live.imap.host).toBe('imap.live');

    const fallback = await fetchMailConfig({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret',
      env,
      fetchImpl: vi.fn(async () => {
        throw new Error('worker down');
      }),
    });
    expect(fallback.source).toBe('env');
    expect(fallback.smtp.host).toBe('env.smtp');
    expect(fallback.smtp.pass).toBe('env-pass');
  });
});

describe('Batch 3: per-message failure isolation', () => {
  it('keeps sending the rest of the batch when one send fails', async () => {
    const transport = {
      sendMail: vi
        .fn()
        .mockRejectedValueOnce(new Error('550 relay denied'))
        .mockResolvedValueOnce({ messageId: '<ok-2@test>' }),
    };
    const due = [
      { id: 'msg-1', to_email: 'a@example.com', subject: 'One', body: 'one' },
      { id: 'msg-2', to_email: 'b@example.com', subject: 'Two', body: 'two' },
    ];
    const fetchMock = vi.fn(async (url, opts) => {
      if (url.endsWith('/api/internal/outbound-due')) {
        return { ok: true, json: async () => ({ due }) };
      }
      if (url.endsWith('/api/internal/outbound-sent')) {
        const payload = JSON.parse(opts.body);
        return { ok: payload.message_id === 'msg-2', json: async () => ({ ok: true }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const sent = await processDueEmailsOnce({
      workerApiUrl: 'http://localhost:8787',
      internalKey: 'secret-key',
      publicWorkerUrl: 'http://localhost:8787',
      transport,
      fetchImpl: fetchMock,
      minDelayMs: 0,
      maxDelayMs: 0,
      sleepFn: async () => {},
    });

    expect(sent.map((item) => item.message_id)).toEqual(['msg-2']);
    expect(sent.failures).toHaveLength(1);
    expect(sent.failures[0].message_id).toBe('msg-1');
    expect(transport.sendMail).toHaveBeenCalledTimes(2);
  });
});