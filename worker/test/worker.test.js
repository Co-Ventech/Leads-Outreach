import { beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createApp } from '../src/index.js';
import { createLocalD1 } from '../src/db/client.js';
import {
  classifyRegion,
  evaluateLeadCompleteness,
  isFlatLsaRows,
  normalizeCompanyRows,
  normalizeDomain,
  normalizeFlatLeadRows,
  sanitizeField,
} from '../src/utils/normalizer.js';
import { classifyPixelHit } from '../src/utils/pixel.js';
import {
  buildEmailTemplateExemplar,
  generateFullSequenceWithGemini,
  resolveHiringDetail,
  resolveIndustry,
  splitTemplateOutput,
} from '../src/utils/gemini.js';
import { stripQuotedReply } from '../src/utils/replyParser.js';
import { buildSlackReplyPayload, deliverSlackNotification } from '../src/services/slack.js';
import { computeNextWarmupSlot } from '../src/utils/warmup.js';
import {
  addDaysWindow,
  nextLocalHourInstant,
  nextSendWindow,
  resolveTimezone,
  timezoneForLocation,
} from '../src/utils/schedule.js';
import { prepareLsaBatch } from '../src/services/lsaBatch.js';

function makeTestHarness() {
  const db = createLocalD1(Database, ':memory:');
  const app = createApp();
  const queuedNotifications = [];
  const env = {
    DB: db,
    INTERNAL_WORKER_KEY: 'test-internal-key',
    GEMINI_API_KEY: '',
    DEFAULT_GEMINI_MODEL: 'gemini-flash-lite-latest',
    ADMIN_AUTH_REQUIRED: 'false',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'coventech-admin',
    ADMIN_TOKEN: 'test-admin-token',
    PUBLIC_WORKER_URL: 'https://crm.example.test',
    NOTIFICATION_QUEUE: {
      send: async (body) => {
        queuedNotifications.push(body);
      },
    },
  };

  const req = (path, opts = {}) => {
    const url = `http://localhost${path}`;
    return app.fetch(
      new Request(url, {
        method: opts.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(opts.headers || {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      }),
      env
    );
  };

  return { db, app, env, req, queuedNotifications };
}

describe('Phase 1: Domain normalization, Region classification & Multi-format N-Persona Ingestion', () => {
  it('normalizes root domains and classifies regions accurately', () => {
    expect(normalizeDomain('https://www.Careem.com/en-ae/about?ref=1')).toBe('careem.com');
    expect(normalizeDomain('http://portal.aramco.sa/')).toBe('portal.aramco.sa');
    expect(classifyRegion('Dubai, UAE', 'careem.com')).toBe('UAE');
    expect(classifyRegion('Riyadh', 'stc.sa')).toBe('KSA');
    expect(classifyRegion('Doha, Qatar', 'qnb.qa')).toBe('MENA_OTHER');
    expect(classifyRegion('Lahore, Pakistan', 'systems.pk')).toBe('PAKISTAN');
    expect(classifyRegion('Austin, TX, USA', 'acme.io')).toBe('US');
    expect(classifyRegion('Unknown', 'example.org')).toBe('UNCLASSIFIED');
  });

  it('preserves rare columns in custom_context, maps 3+ contacts, and never leaks company_phone into personal_phone', () => {
    const normalized = normalizeCompanyRows([
      {
        company_name: 'Desert Fintech LLC',
        website: 'https://www.desertfintech.ae/home',
        sector: 'FinTech',
        location: 'Dubai, UAE',
        company_phone: '+97145550000',
        Arabic: 'فينتك الصحراء',
        Coverage: 'GCC Tier-1',
        Why: 'Hiring QA Engineers',
        Signal: 'Series B Expansion',
        Angle: 'Automated Regression Pods',
        lsaConfidence: '0.94',
        manualSeverity: 'HIGH',
        volume: '120k tx/day',
        score: '91',
        Runs: '3',
        contact_1_name: 'Tariq Al-Mansoor',
        contact_1_role: 'VP Engineering',
        contact_1_email: 'tariq@desertfintech.ae',
        contact_1_linkedin: 'https://linkedin.com/in/tariq',
        // Notice: no contact_1_phone!
        contact_2_name: 'Nadia Hassan',
        contact_2_role: 'CTO',
        contact_2_email: 'nadia@desertfintech.ae',
        contact_2_mobile: '+971501234567',
        contact_3_name: 'Zaid Khan',
        contact_3_role: 'QA Lead',
        contact_3_email: 'zaid@desertfintech.ae',
      },
    ]);

    expect(normalized).toHaveLength(1);
    const co = normalized[0];
    expect(co.website).toBe('desertfintech.ae');
    expect(co.region_bucket).toBe('UAE');
    expect(co.company_phone).toBe('+97145550000');
    expect(co.custom_context).toMatchObject({
      Coverage: 'GCC Tier-1',
      lsaConfidence: '0.94',
      manualSeverity: 'HIGH',
      volume: '120k tx/day',
      score: '91',
      Runs: '3',
    });
    expect(co.contacts).toHaveLength(3);
    expect(co.contacts[0].persona_slot).toBe(1);
    expect(co.contacts[0].has_personal_phone).toBe(false);
    expect(co.contacts[0].personal_phone).toBeNull(); // Strictly never copied company_phone
    expect(co.contacts[1].persona_slot).toBe(2);
    expect(co.contacts[1].has_personal_phone).toBe(true);
    expect(co.contacts[2].persona_slot).toBe(3);
  });

  it('skips duplicate companies on normalized root domain or company_name during import', async () => {
    const { req } = makeTestHarness();

    const firstCommit = await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Alpha Health',
            website: 'https://www.alphahealth.com',
            sector: 'HealthTech',
            location: 'New York, USA',
            contact_1_name: 'Alice',
            contact_1_email: 'alice@alphahealth.com',
          },
        ],
      },
    });
    expect(firstCommit.status).toBe(200);
    const d1 = await firstCommit.json();
    expect(d1.inserted_count).toBe(1);

    const previewRes = await req('/api/ingest/preview', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Alpha Health Inc.',
            website: 'http://alphahealth.com/contact',
            sector: 'HealthTech',
          },
          {
            company_name: 'Beta Logistics',
            website: 'https://betalogistics.pk',
            sector: 'Logistics',
          },
        ],
      },
    });
    const preview = await previewRes.json();
    expect(preview.insert_count).toBe(1);
    expect(preview.skip_count).toBe(1);
    expect(preview.items[0].import_action).toBe('SKIP_DUPLICATE');
    expect(preview.items[1].import_action).toBe('INSERT');

    const secondCommit = await req('/api/ingest/commit', {
      method: 'POST',
      body: { items: preview.items },
    });
    const d2 = await secondCommit.json();
    expect(d2.inserted_count).toBe(1);
    expect(d2.skipped_count).toBe(1);
  });
});

describe('Phase 2 & 3: Pipeline Stage Transitions, 4-Step Gemini Sequence & Non-Negotiable Guardrails', () => {
  let req;
  let companyId;
  let slot1ContactId;
  let slot2ContactId;

  beforeEach(async () => {
    ({ req } = makeTestHarness());
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Riyadh Cloud Co',
            website: 'riyadhcloud.sa',
            sector: 'Cloud',
            location: 'Riyadh, KSA',
            company_phone: '+966114440000',
            Signal: 'SOC2 Audit Pending',
            Angle: 'PenTesting + QA Automation',
            score: '88',
            contact_1_name: 'Omar Farooq',
            contact_1_role: 'Head of Engineering',
            contact_1_email: 'omar@riyadhcloud.sa',
            contact_1_linkedin: 'https://linkedin.com/in/omar',
            // NO personal_phone on Slot 1! Only company switchboard exists!
            contact_2_name: 'Faisal Al-Saud',
            contact_2_role: 'CTO',
            contact_2_email: 'faisal@riyadhcloud.sa',
            contact_2_mobile: '+966509998888',
          },
        ],
      },
    });

    const listRes = await req('/api/companies');
    const listData = await listRes.json();
    companyId = listData.companies[0].id;
    slot1ContactId = listData.companies[0].contacts[0].id;
    slot2ContactId = listData.companies[0].contacts[1].id;
  });

  it('generates full 4-step x 3-channel sequence in DRAFT state and blocks SMS when personal_phone is missing', async () => {
    // Generate for Slot 1 (has email + linkedin, NO personal_phone)
    const gen1 = await req(`/api/contacts/${slot1ContactId}/generate-sequence`, {
      method: 'POST',
      body: {},
    });
    expect(gen1.status).toBe(200);
    const data1 = await gen1.json();
    expect(data1.messages).toHaveLength(15); // 5 steps x 3 channels

    const emails1 = data1.messages.filter((m) => m.channel === 'EMAIL');
    const linkedins1 = data1.messages.filter((m) => m.channel === 'LINKEDIN');
    const sms1 = data1.messages.filter((m) => m.channel === 'SMS');

    // Zero Auto-Send guardrail
    expect(emails1.every((m) => m.status === 'DRAFT' && m.sent_at === null)).toBe(true);
    expect(linkedins1.every((m) => m.status === 'DRAFT' && m.secondary_body)).toBe(true);
    // Personal Phone Guard: company_phone (+966114440000) MUST NOT enable SMS
    expect(sms1.every((m) => m.status === 'SKIPPED_MISSING_DATA')).toBe(true);

    // Generate for Slot 2 (has email + personal_phone, NO linkedin)
    const gen2 = await req(`/api/contacts/${slot2ContactId}/generate-sequence`, {
      method: 'POST',
      body: {},
    });
    const data2 = await gen2.json();
    const sms2 = data2.messages.filter((m) => m.channel === 'SMS');
    const li2 = data2.messages.filter((m) => m.channel === 'LINKEDIN');

    expect(sms2.every((m) => m.status === 'DRAFT')).toBe(true);
    expect(li2.every((m) => m.status === 'SKIPPED_MISSING_DATA')).toBe(true);
  });

  it('enforces manual stage transitions and PIP/CLOSED required notes', async () => {
    // Reject PIP without pip_note
    const badPip = await req(`/api/companies/${companyId}`, {
      method: 'PATCH',
      body: { pipeline_stage: 'PIP' },
    });
    expect(badPip.status).toBe(400);

    const goodPip = await req(`/api/companies/${companyId}`, {
      method: 'PATCH',
      body: { pipeline_stage: 'PIP', pip_note: 'Re-engage Q3 after budget freeze' },
    });
    expect(goodPip.status).toBe(200);
    const pipJson = await goodPip.json();
    expect(pipJson.company.pipeline_stage).toBe('PIP');
  });
});

describe('Phase 4: Warm-Up Throttler, 1x1 Pixel Apple Proxy Filter & Internal Daemon IMAP Sync', () => {
  it('computes staggered warm-up timestamps and respects daily cap rollover', () => {
    const base = new Date('2026-11-27T10:00:00.000Z');
    const existingToday = Array.from({ length: 40 }, () => '2026-11-27T09:00:00.000Z');
    const nextSlot = computeNextWarmupSlot({
      now: base,
      queuedOrSentTimestamps: existingToday,
      dailyCap: 40,
      minDelaySec: 60,
      maxDelaySec: 60,
      randomFn: () => 0,
    });
    expect(nextSlot.startsWith('2026-11-28')).toBe(true);
  });

  it('filters Apple Proxy Prefetch (<5s or Apple proxy UA) without incrementing open_count, and syncs IMAP replies', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Karachi AI Labs',
            website: 'karachiai.pk',
            sector: 'AI',
            location: 'Karachi, Pakistan',
            contact_1_name: 'Bilal Ahmed',
            contact_1_email: 'bilal@karachiai.pk',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const companyId = list.companies[0].id;
    const contactId = list.companies[0].contacts[0].id;

    const gen = await (
      await req(`/api/contacts/${contactId}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    const initialEmail = gen.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    // 1. Approve & queue email
    const qRes = await req(`/api/messages/${initialEmail.id}/approve-email`, { method: 'POST' });
    const qData = await qRes.json();
    expect(qData.message.status).toBe('QUEUED');
    expect(qData.message.scheduled_send_at).toBeTruthy();

    // 2. Simulate daemon marking email SENT 10 seconds ago
    const tenSecAgo = new Date(Date.now() - 10_000).toISOString();
    await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: {
        message_id: initialEmail.id,
        smtp_message_id: '<msg-123@coventech.io>',
        sent_at: tenSecAgo,
      },
    });

    // 3. Hit pixel with Apple Mail Proxy UA -> APPLE_PROXY_PREFETCH, open_count remains 0
    const appleHit = await req(`/api/pixel/${initialEmail.id}.gif`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': '17.58.100.12' },
    });
    expect(appleHit.status).toBe(200);
    expect(appleHit.headers.get('content-type')).toBe('image/gif');

    let detail = await (await req(`/api/companies/${companyId}`)).json();
    let msg = detail.messages.find((m) => m.id === initialEmail.id);
    expect(msg.open_count).toBe(0);
    expect(msg.events[0].event_type).toBe('APPLE_PROXY_PREFETCH');

    // 4. Genuine human open -> open_count becomes 1, status OPENED
    await req(`/api/pixel/${initialEmail.id}.gif`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
        'CF-Connecting-IP': '103.255.4.10',
      },
    });
    detail = await (await req(`/api/companies/${companyId}`)).json();
    msg = detail.messages.find((m) => m.id === initialEmail.id);
    expect(msg.open_count).toBe(1);
    expect(msg.status).toBe('OPENED');

    // 5. IMAP Reply sync via In-Reply-To matching smtp_message_id
    const replyRes = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: {
        from_email: 'bilal@karachiai.pk',
        subject: 'Re: Karachi AI Labs',
        body: 'Sounds great, let us talk Thursday at 2pm PKT.',
        in_reply_to: '<msg-123@coventech.io>',
      },
    });
    const replyData = await replyRes.json();
    expect(replyData.matched).toBe(true);

    detail = await (await req(`/api/companies/${companyId}`)).json();
    msg = detail.messages.find((m) => m.id === initialEmail.id);
    const inbound = detail.messages.find((m) => m.direction === 'INBOUND');
    expect(msg.status).toBe('REPLIED');
    expect(inbound.step).toBe('REPLY');
    expect(inbound.body).toContain('Thursday');

    // Also unit check <5s prefetch classification
    const immediate = classifyPixelHit({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0',
      ipAddress: '8.8.8.8',
      sentAt: new Date(Date.now() - 2000).toISOString(),
      now: new Date(),
    });
    expect(immediate).toBe('APPLE_PROXY_PREFETCH');

    // Verify admin login & settings persistence
    const loginRes = await req('/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'coventech-admin' },
    });
    expect(loginRes.status).toBe(200);
    const loginData = await loginRes.json();
    expect(loginData.token).toBeTruthy();

    await req('/api/settings', {
      method: 'PUT',
      body: { daily_send_cap: '50', ai_gemini_model: 'gemini-2.5-pro' },
    });
    const settingsRes = await (await req('/api/settings')).json();
    expect(settingsRes.daily_send_cap).toBe('50');
    expect(settingsRes.ai_gemini_model).toBe('gemini-2.5-pro');

    // Verify reply notifications list, unread count, mark single read, and mark all read
    const notifRes = await (await req('/api/notifications')).json();
    expect(notifRes.unread_count).toBe(1);
    expect(notifRes.notifications).toHaveLength(1);
    expect(notifRes.notifications[0].id).toBe(inbound.id);
    expect(notifRes.notifications[0].is_read).toBe(false);

    await req(`/api/notifications/${inbound.id}/read`, { method: 'POST' });
    const afterRead = await (await req('/api/notifications')).json();
    expect(afterRead.unread_count).toBe(0);
    expect(afterRead.notifications[0].is_read).toBe(true);

    // Verify PIP breakdown: PIP_MISSING (no reach) vs PIP_GENERAL (only company phone / general inbox)
    const pipCommit = await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIP',
        rows: [
          {
            company_name: 'No Reach Co',
            website: 'noreach.io',
            sector: 'SaaS',
          },
          {
            company_name: 'Switchboard Only Co',
            website: 'switchboardonly.ae',
            sector: 'FinTech',
            company_phone: '+97145550101',
          },
        ],
      },
    });
    expect(pipCommit.status).toBe(200);
    const pipList = await (await req('/api/companies?stage=PIP')).json();
    const noReach = pipList.companies.find((c) => c.company_name === 'No Reach Co');
    const sbOnly = pipList.companies.find((c) => c.company_name === 'Switchboard Only Co');
    expect(noReach.pipeline_stage).toBe('PIP_MISSING');
    expect(sbOnly.pipeline_stage).toBe('PIP_GENERAL');
  });
});

describe('Batch 1: Placeholder scrubbing, rare context, channel backfill & PIP retarget', () => {
  it('scrubs dirty placeholders before computing channel flags', () => {
    for (const placeholder of [
      'verify',
      'VERIFY',
      'verify (web form)',
      'via site WhatsApp',
      'via site / phone / whatsapp',
      'Not public - switchboard',
      'n/a',
      'None',
      'Unknown',
      '-',
      'undefined',
    ]) {
      expect(sanitizeField(placeholder)).toBeNull();
    }
    expect(sanitizeField('Real Person')).toBe('Real Person');

    const [company] = normalizeCompanyRows([
      {
        company_name: 'Dirty Data Co',
        website: 'https://dirtydata.ae',
        sector: 'Technology',
        location: 'Dubai, UAE',
        company_phone: 'verify (web form)',
        contact_1_name: 'Real Person',
        contact_1_email: 'verify',
        contact_1_linkedin: 'via site WhatsApp',
        contact_1_mobile: 'verify (web form)',
        contact_2_name: 'verify',
        contact_2_email: 'not public',
        contact_2_mobile: 'None',
      },
    ]);

    expect(company.company_phone).toBeNull();
    expect(company.contacts).toHaveLength(1);
    const contact = company.contacts[0];
    expect(contact.full_name).toBe('Real Person');
    expect(contact.email).toBeNull();
    expect(contact.linkedin_url).toBeNull();
    expect(contact.personal_phone).toBeNull();
    expect(contact.has_email).toBe(false);
    expect(contact.has_linkedin).toBe(false);
    expect(contact.has_personal_phone).toBe(false);
  });

  it('preserves Signal/Why/Angle/Arabic in custom_context and does not overwrite prior values', () => {
    const [company] = normalizeCompanyRows([
      {
        company_name: 'Context Co',
        website: 'contextco.ae',
        sector: 'Technology',
        Signal: 'First Signal',
        Why: 'First Why',
        Angle: 'First Angle',
        Arabic: 'First Arabic',
        Coverage: 'First Coverage',
      },
      {
        company_name: 'Context Co',
        website: 'contextco.ae',
        sector: 'Technology',
        Signal: 'Second Signal',
        Why: 'Second Why',
        Angle: 'Second Angle',
        Arabic: 'Second Arabic',
        Coverage: 'Second Coverage',
        Runs: '3',
      },
    ]);

    expect(company.custom_context).toMatchObject({
      Signal: 'First Signal',
      Why: 'First Why',
      Angle: 'First Angle',
      Arabic: 'First Arabic',
      Coverage: 'First Coverage',
      Runs: '3',
    });
  });

  it('generates a single channel and blocks SMS until a personal phone is added', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Channel Backfill Co',
            website: 'channelbackfill.ae',
            sector: 'Technology',
            contact_1_name: 'Sara Khan',
            contact_1_email: 'sara@channelbackfill.ae',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const contact = list.companies[0].contacts[0];

    const emailRes = await req(`/api/contacts/${contact.id}/generate-channel`, {
      method: 'POST',
      body: { channel: 'EMAIL' },
    });
    expect(emailRes.status).toBe(200);
    const emailData = await emailRes.json();
    expect(emailData.channel).toBe('EMAIL');
    expect(emailData.messages).toHaveLength(5);
    expect(emailData.messages.every((m) => m.channel === 'EMAIL')).toBe(true);
    expect(emailData.messages.every((m) => m.status === 'DRAFT')).toBe(true);
    expect(emailData.messages.map((m) => m.step).sort()).toEqual(
      ['FU_14D', 'FU_21D', 'FU_3D', 'FU_7D', 'INITIAL'].sort()
    );

    const blockedSms = await req(`/api/contacts/${contact.id}/generate-channel`, {
      method: 'POST',
      body: { channel: 'SMS' },
    });
    expect(blockedSms.status).toBe(400);

    await req(`/api/contacts/${contact.id}`, {
      method: 'PATCH',
      body: { personal_phone: '+971501112223' },
    });
    const smsRes = await req(`/api/contacts/${contact.id}/generate-channel`, {
      method: 'POST',
      body: { channel: 'SMS' },
    });
    expect(smsRes.status).toBe(200);
    const smsData = await smsRes.json();
    expect(smsData.messages).toHaveLength(5);
    expect(smsData.messages.every((m) => m.channel === 'SMS' && m.status === 'DRAFT')).toBe(true);
  });

  it('retargets a PIP lead to NEW_LEADS, preserves sent history, and creates fresh drafts', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'Retarget Co',
            website: 'retarget.ae',
            sector: 'Technology',
            contact_1_name: 'Omar Retarget',
            contact_1_email: 'omar@retarget.ae',
            contact_1_mobile: '+971509998877',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const companyId = list.companies[0].id;
    const contactId = list.companies[0].contacts[0].id;

    await req(`/api/contacts/${contactId}/generate-sequence`, { method: 'POST', body: {} });
    let detail = await (await req(`/api/companies/${companyId}`)).json();
    const initialEmail = detail.messages.find(
      (message) =>
        message.channel === 'EMAIL' &&
        message.step === 'INITIAL' &&
        message.direction === 'OUTBOUND' &&
        message.status === 'DRAFT'
    );
    await req(`/api/messages/${initialEmail.id}/approve-email`, { method: 'POST' });
    await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: initialEmail.id, smtp_message_id: '<retarget-sent@test>' },
    });

    await req(`/api/companies/${companyId}`, {
      method: 'PATCH',
      body: { pipeline_stage: 'PIP', pip_note: 'Budget freeze until next quarter' },
    });

    const retargetRes = await req(`/api/companies/${companyId}/retarget`, { method: 'POST' });
    expect(retargetRes.status).toBe(200);
    const retargetData = await retargetRes.json();
    expect(retargetData.company.pipeline_stage).toBe('NEW_LEADS');
    expect(retargetData.prior_message_count).toBeGreaterThan(0);
    expect(retargetData.generated.length).toBeGreaterThan(0);

    detail = await (await req(`/api/companies/${companyId}`)).json();
    const sentEmail = detail.messages.find((message) => message.id === initialEmail.id);
    expect(sentEmail).toBeTruthy();
    expect(sentEmail.status).toBe('SENT');
    expect(sentEmail.smtp_message_id).toBe('<retarget-sent@test>');

    const newInitialEmail = detail.messages.find(
      (message) =>
        message.id !== initialEmail.id &&
        message.channel === 'EMAIL' &&
        message.step === 'INITIAL' &&
        message.direction === 'OUTBOUND' &&
        message.status === 'DRAFT'
    );
    expect(newInitialEmail).toBeTruthy();
  });
});

describe('Batch 2: Email state guards, atomic claims, inbound idempotency & pixel status guards', () => {
  async function seedGeneratedContact(req, name = 'Batch Two Co', website = 'batchtwo.ae') {
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: name,
            website,
            sector: 'Technology',
            contact_1_name: 'Batch Two Contact',
            contact_1_email: `contact@${website}`,
            contact_1_mobile: '+971507776655',
          },
        ],
      },
    });
    const list = await (await req('/api/companies')).json();
    const company = list.companies[0];
    const contact = company.contacts[0];
    const generated = await (
      await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    return { company, contact, generated };
  }

  it('rejects re-approval of SENT emails and rejects mark-sent on EMAIL', async () => {
    const { req } = makeTestHarness();
    const { generated } = await seedGeneratedContact(req);
    const initialEmail = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );
    const followUpEmail = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'FU_7D'
    );

    const markEmail = await req(`/api/messages/${followUpEmail.id}/mark-sent`, {
      method: 'POST',
    });
    expect(markEmail.status).toBe(400);

    const draftConfirm = await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: initialEmail.id, smtp_message_id: '<draft@test>' },
    });
    expect(draftConfirm.status).toBe(409);

    const approve = await req(`/api/messages/${initialEmail.id}/approve-email`, {
      method: 'POST',
    });
    expect(approve.status).toBe(200);

    const confirm = await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: initialEmail.id, smtp_message_id: '<sent-batch2@test>' },
    });
    expect(confirm.status).toBe(200);

    const reapprove = await req(`/api/messages/${initialEmail.id}/approve-email`, {
      method: 'POST',
    });
    expect(reapprove.status).toBe(409);
  });

  it('queues every follow-up EMAIL step and creates a fresh DRAFT from a sent email', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedGeneratedContact(req, 'Resend Co', 'resendco.ae');
    const initialEmail = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );
    const followUpEmail = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'FU_21D'
    );

    // Follow-ups use the same SMTP queue path as the initial email.
    const followApprove = await req(`/api/messages/${followUpEmail.id}/approve-email`, {
      method: 'POST',
    });
    expect(followApprove.status).toBe(200);
    const followData = await followApprove.json();
    expect(followData.message.status).toBe('QUEUED');
    expect(followData.message.scheduled_send_at).toBeTruthy();

    await req(`/api/messages/${initialEmail.id}/approve-email`, { method: 'POST' });
    await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: initialEmail.id, smtp_message_id: '<resend-sent@test>' },
    });

    const resend = await req(`/api/messages/${initialEmail.id}/resend-email`, {
      method: 'POST',
    });
    expect(resend.status).toBe(200);
    const resendData = await resend.json();
    expect(resendData.message.id).not.toBe(initialEmail.id);
    expect(resendData.message.status).toBe('DRAFT');
    expect(resendData.message.step).toBe('INITIAL');
    expect(resendData.message.body).toBe(initialEmail.body);

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    const oldAttempt = detail.messages.find((m) => m.id === initialEmail.id);
    expect(oldAttempt.status).toBe('SENT');
    expect(oldAttempt.smtp_message_id).toBe('<resend-sent@test>');
    expect(detail.messages.filter((m) => m.id === resendData.message.id)).toHaveLength(1);

    const requeue = await req(`/api/messages/${resendData.message.id}/approve-email`, {
      method: 'POST',
    });
    expect(requeue.status).toBe(200);

    const untouchedDraft = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'FU_14D'
    );
    const draftResend = await req(`/api/messages/${untouchedDraft.id}/resend-email`, {
      method: 'POST',
    });
    expect(draftResend.status).toBe(409);

    const smsDraft = generated.messages.find(
      (m) => m.channel === 'SMS' && m.status === 'DRAFT'
    );
    if (smsDraft) {
      const smsResend = await req(`/api/messages/${smsDraft.id}/resend-email`, {
        method: 'POST',
      });
      expect(smsResend.status).toBe(400);
    }
  });

  it('batch send-all queues selected email drafts across personas', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedGeneratedContact(req, 'Batch Send Co', 'batchsend.ae');
    const firstEmail = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );

    const contactRes = await req(`/api/companies/${company.id}/contacts`, {
      method: 'POST',
      body: {
        full_name: 'Second Persona',
        role_title: 'CFO',
        email: 'cfo@batchsend.ae',
      },
    });
    expect(contactRes.status).toBe(201);
    const second = (await contactRes.json()).contact;

    const channelRes = await req(`/api/contacts/${second.id}/generate-channel`, {
      method: 'POST',
      body: { channel: 'EMAIL' },
    });
    expect(channelRes.status).toBe(200);
    const secondMessages = (await channelRes.json()).messages;
    const secondEmail = secondMessages.find((m) => m.step === 'INITIAL');
    expect(secondEmail.status).toBe('DRAFT');

    const sendAll = await req(`/api/companies/${company.id}/send-all`, {
      method: 'POST',
      body: { message_ids: [firstEmail.id, secondEmail.id] },
    });
    expect(sendAll.status).toBe(200);
    const sendAllData = await sendAll.json();
    // Each selected persona queues a full INITIAL + 3 follow-up sequence.
    expect(sendAllData.queued).toHaveLength(10);
    expect(sendAllData.skipped).toHaveLength(0);
    expect(sendAllData.queued.every((m) => m.status === 'QUEUED')).toBe(true);
    expect(sendAllData.queued.every((m) => Boolean(m.scheduled_send_at))).toBe(true);
    expect(sendAllData.queued.filter((m) => m.step === 'INITIAL')).toHaveLength(2);
    expect(sendAllData.queued.filter((m) => m.step === 'FU_7D')).toHaveLength(2);
    expect(sendAllData.queued.filter((m) => m.step === 'FU_14D')).toHaveLength(2);
    expect(sendAllData.queued.filter((m) => m.step === 'FU_21D')).toHaveLength(2);

    const replay = await req(`/api/companies/${company.id}/send-all`, {
      method: 'POST',
      body: { message_ids: [firstEmail.id, secondEmail.id] },
    });
    expect(replay.status).toBe(200);
    const replayData = await replay.json();
    expect(replayData.queued).toHaveLength(0);
    expect(replayData.skipped).toHaveLength(2);

    const smsDraft = generated.messages.find(
      (m) => m.channel === 'SMS' && m.status === 'DRAFT'
    );
    if (smsDraft) {
      const mixed = await req(`/api/companies/${company.id}/send-all`, {
        method: 'POST',
        body: { message_ids: [smsDraft.id] },
      });
      const mixedData = await mixed.json();
      expect(mixedData.queued).toHaveLength(0);
      expect(mixedData.skipped[0].reason).toContain('Only EMAIL');
    }

    const empty = await req(`/api/companies/${company.id}/send-all`, {
      method: 'POST',
      body: { message_ids: [] },
    });
    expect(empty.status).toBe(400);
  });

  it('atomically claims due emails so overlapping polls cannot dispatch twice', async () => {
    const { req, db } = makeTestHarness();
    const { generated } = await seedGeneratedContact(req, 'Claim Co', 'claimco.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await db
      .prepare('UPDATE messages SET scheduled_send_at = ? WHERE id = ?')
      .bind(new Date(Date.now() - 60_000).toISOString(), email.id)
      .run();

    const first = await req('/api/internal/outbound-due', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    const firstData = await first.json();
    expect(firstData.due).toHaveLength(1);
    expect(firstData.due[0].id).toBe(email.id);
    expect(firstData.due[0].status).toBe('SENDING');
    expect(firstData.due[0].claimed_at).toBeTruthy();

    const second = await req('/api/internal/outbound-due', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    const secondData = await second.json();
    expect(secondData.due).toHaveLength(0);

    const confirm = await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: email.id, smtp_message_id: '<claimed-sent@test>' },
    });
    expect(confirm.status).toBe(200);
  });

  it('requeues stale SENDING claims so a crashed dispatch is retried', async () => {
    const { req, db } = makeTestHarness();
    const { generated } = await seedGeneratedContact(req, 'Stale Claim Co', 'staleclaim.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await db
      .prepare('UPDATE messages SET scheduled_send_at = ? WHERE id = ?')
      .bind(new Date(Date.now() - 60_000).toISOString(), email.id)
      .run();

    const first = await req('/api/internal/outbound-due', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    expect((await first.json()).due).toHaveLength(1);

    const stale = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    await db
      .prepare('UPDATE messages SET claimed_at = ? WHERE id = ?')
      .bind(stale, email.id)
      .run();

    const retry = await req('/api/internal/outbound-due', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    const retryData = await retry.json();
    expect(retryData.due).toHaveLength(1);
    expect(retryData.due[0].id).toBe(email.id);
    expect(retryData.due[0].claimed_at).not.toBe(stale);
  });

  it('assigns an active account when a queued message has none', async () => {
    const { req, db } = makeTestHarness();
    const { generated } = await seedGeneratedContact(req, 'No Account Co', 'noaccount.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await db
      .prepare(
        "UPDATE messages SET sender_account_id = NULL, scheduled_send_at = ? WHERE id = ?"
      )
      .bind(new Date(Date.now() - 60_000).toISOString(), email.id)
      .run();

    const activeRow = await db
      .prepare('SELECT id FROM sender_accounts WHERE active = 1 ORDER BY id LIMIT 1')
      .first();

    const res = await req('/api/internal/outbound-due', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    const data = await res.json();
    expect(data.due).toHaveLength(1);
    expect(data.due[0].sender_account_id).toBe(activeRow.id);
  });

  it('does not count pixel hits before sent_at or outside SENT/OPENED status', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedGeneratedContact(req, 'Pixel Guard Co', 'pixelguard.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    await req(`/api/pixel/${email.id}.gif`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
        'CF-Connecting-IP': '103.255.4.10',
      },
    });
    let detail = await (await req(`/api/companies/${company.id}`)).json();
    let msg = detail.messages.find((m) => m.id === email.id);
    expect(msg.open_count).toBe(0);
    expect(msg.status).toBe('DRAFT');

    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await req(`/api/pixel/${email.id}.gif`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
        'CF-Connecting-IP': '103.255.4.10',
      },
    });
    detail = await (await req(`/api/companies/${company.id}`)).json();
    msg = detail.messages.find((m) => m.id === email.id);
    expect(msg.open_count).toBe(0);
    expect(msg.status).toBe('QUEUED');
  });

  it('classifies full Apple Mail desktop/iOS UAs as prefetch', () => {
    const sentAt = new Date(Date.now() - 30_000).toISOString();
    expect(
      classifyPixelHit({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
        ipAddress: '203.0.113.2',
        sentAt,
      })
    ).toBe('APPLE_PROXY_PREFETCH');

    expect(
      classifyPixelHit({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        ipAddress: '203.0.113.3',
        sentAt,
      })
    ).toBe('APPLE_PROXY_PREFETCH');
  });

  it('returns 200 idempotently for duplicate inbound replies', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedGeneratedContact(req, 'Reply Dup Co', 'replydup.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');

    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: email.id, smtp_message_id: '<out-replydup@test>' },
    });

    const payload = {
      from_email: 'contact@replydup.ae',
      subject: 'Re: Reply Dup Co',
      body: 'Interested, let us talk.',
      in_reply_to: '<out-replydup@test>',
      inbound_message_id: '<in-replydup-1@test>',
      smtp_message_id: '<in-replydup-1@test>',
    };
    const first = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: payload,
    });
    const firstData = await first.json();
    expect(first.status).toBe(200);
    expect(firstData.matched).toBe(true);
    expect(firstData.duplicate).toBeUndefined();

    const second = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: payload,
    });
    const secondData = await second.json();
    expect(second.status).toBe(200);
    expect(secondData.duplicate).toBe(true);

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    expect(detail.messages.filter((m) => m.direction === 'INBOUND')).toHaveLength(1);
  });
});

describe('Batch 3: Mail config bridge, secret masking & admin session auth', () => {
  it('masks SMTP/IMAP secrets in settings but returns them through internal mail-config', async () => {
    const { req } = makeTestHarness();
    const put = await req('/api/settings', {
      method: 'PUT',
      body: {
        gemini_api_key: 'should-not-be-stored',
        gemini_system_instructions: 'Always be concise and mention Arabic intake.',
        gemini_email_template: 'Hi [First Name],\n\n[dynamic paragraph]\n\nRegards,\nZubair — Co-Ventech',
        smtp_host: 'smtp.gmail.com',
        smtp_port: '587',
        smtp_secure: 'false',
        smtp_user: 'outreach@example.com',
        smtp_pass: 'smtp-app-secret',
        smtp_from_name: 'Outreach Team',
        smtp_from_email: 'outreach@example.com',
        imap_host: 'imap.gmail.com',
        imap_port: '993',
        imap_secure: 'true',
        imap_user: 'outreach@example.com',
        imap_pass: 'imap-app-secret',
        daily_send_cap: '25',
        min_delay_sec: '75',
        max_delay_sec: '90',
      },
    });
    expect(put.status).toBe(200);

    const settingsRes = await req('/api/settings');
    const settings = await settingsRes.json();
    expect(settings.smtp_pass).toBe('••••••••');
    expect(settings.imap_pass).toBe('••••••••');
    expect(settings.smtp_pass_configured).toBe(true);
    expect(settings.imap_pass_configured).toBe(true);
    expect(settings.gemini_api_key).toBeUndefined();
    expect(settings.gemini_api_key_configured).toBe(false);
    expect(settings.gemini_system_instructions).toBeUndefined();
    expect(settings.ai_system_instructions).toBe('Always be concise and mention Arabic intake.');
    expect(settings.ai_email_template).toBe(
      'Hi [First Name],\n\n[dynamic paragraph]\n\nRegards,\nZubair — Co-Ventech'
    );
    expect(JSON.stringify(settings)).not.toContain('smtp-app-secret');
    expect(JSON.stringify(settings)).not.toContain('imap-app-secret');
    expect(JSON.stringify(settings)).not.toContain('should-not-be-stored');

    const configRes = await req('/api/internal/mail-config', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    expect(configRes.status).toBe(200);
    const config = await configRes.json();
    expect(config.smtp_host).toBe('smtp.gmail.com');
    expect(config.smtp_port).toBe('587');
    expect(config.smtp_secure).toBe(false);
    expect(config.smtp_user).toBe('outreach@example.com');
    expect(config.smtp_pass).toBe('smtp-app-secret');
    expect(config.from_name).toBe('Outreach Team');
    expect(config.from_email).toBe('outreach@example.com');
    expect(config.imap_host).toBe('imap.gmail.com');
    expect(config.imap_secure).toBe(true);
    expect(config.imap_pass).toBe('imap-app-secret');
    expect(config.daily_send_cap).toBe('25');
    expect(config.min_delay_sec).toBe('75');
    expect(config.max_delay_sec).toBe('90');
  });

  it('reports env-provided mail credentials in settings when D1 has no overrides', async () => {
    const { req, env } = makeTestHarness();
    env.GEMINI_API_KEY = 'env-gemini-key';
    env.SMTP_HOST = 'smtp.env.test';
    env.SMTP_USER = 'env-user@example.com';
    env.SMTP_PASS = 'env-smtp-pass';
    env.SMTP_FROM_EMAIL = 'env-from@example.com';
    env.IMAP_HOST = 'imap.env.test';
    env.IMAP_USER = 'env-user@example.com';
    env.IMAP_PASS = 'env-imap-pass';

    const res = await req('/api/settings');
    expect(res.status).toBe(200);
    const settings = await res.json();
    expect(settings.smtp_host).toBe('smtp.env.test');
    expect(settings.smtp_user).toBe('env-user@example.com');
    expect(settings.smtp_from_email).toBe('env-from@example.com');
    expect(settings.imap_host).toBe('imap.env.test');
    expect(settings.smtp_pass_configured).toBe(true);
    expect(settings.imap_pass_configured).toBe(true);
    expect(settings.smtp_pass).toBe('••••••••');
    expect(settings.imap_pass).toBe('••••••••');
    expect(settings.gemini_api_key_configured).toBe(true);

    const serialized = JSON.stringify(settings);
    expect(serialized).not.toContain('env-smtp-pass');
    expect(serialized).not.toContain('env-imap-pass');
    expect(serialized).not.toContain('env-gemini-key');
  });

  it('validates session tokens and protects API routes when ADMIN_AUTH_REQUIRED is true', async () => {
    const { req, env } = makeTestHarness();
    env.ADMIN_AUTH_REQUIRED = 'true';
    env.ADMIN_TOKEN = 'batch3-admin-token';
    env.ADMIN_USERNAME = 'admin';
    env.ADMIN_PASSWORD = 'coventech-admin';

    const noToken = await req('/api/auth/session');
    expect(noToken.status).toBe(401);
    const noTokenBody = await noToken.json();
    expect(noTokenBody.authenticated).toBe(false);
    expect(noTokenBody.authRequired).toBe(true);

    const withToken = await req('/api/auth/session', {
      headers: { Authorization: 'Bearer batch3-admin-token' },
    });
    expect(withToken.status).toBe(200);
    const withTokenBody = await withToken.json();
    expect(withTokenBody.authenticated).toBe(true);
    expect(withTokenBody.authRequired).toBe(true);

    const protectedNoToken = await req('/api/companies');
    expect(protectedNoToken.status).toBe(401);

    const protectedWithToken = await req('/api/companies', {
      headers: { Authorization: 'Bearer batch3-admin-token' },
    });
    expect(protectedWithToken.status).toBe(200);

    const login = await req('/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'coventech-admin' },
    });
    expect(login.status).toBe(200);
    expect((await login.json()).token).toBe('batch3-admin-token');
  });

  it('returns authRequired false for session when auth is disabled', async () => {
    const { req } = makeTestHarness();
    const res = await req('/api/auth/session');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.authenticated).toBe(true);
    expect(body.authRequired).toBe(false);
  });

  it('refuses login when admin credentials are not configured', async () => {
    const { req, env } = makeTestHarness();
    env.ADMIN_PASSWORD = '';
    const res = await req('/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'coventech-admin' },
    });
    expect(res.status).toBe(503);
  });

  it('rejects internal daemon requests when the key is not configured', async () => {
    const { req, env } = makeTestHarness();
    env.INTERNAL_WORKER_KEY = '';
    const res = await req('/api/internal/mail-config', {
      headers: { Authorization: 'Bearer test-internal-key' },
    });
    expect(res.status).toBe(401);
  });
});

describe('Batch 4: Two-bucket import triage & PIP missing-field history', () => {
  it('evaluates complete vs incomplete two-persona leads with human-readable missing fields', () => {
    const complete = evaluateLeadCompleteness({
      company_name: 'Complete Co',
      sector: 'Technology',
      contacts: [
        {
          persona_slot: 1,
          full_name: 'Alice Pain',
          role_title: 'VP Engineering',
          email: 'alice@complete.ae',
          linkedin_url: 'https://linkedin.com/in/alice',
          personal_phone: '+971501112233',
        },
        {
          persona_slot: 2,
          full_name: 'Bob Buyer',
          role_title: 'CTO',
          email: 'bob@complete.ae',
          linkedin_url: 'https://linkedin.com/in/bob',
          personal_phone: '+971504445566',
        },
      ],
    });
    expect(complete.is_complete).toBe(true);
    expect(complete.missing_fields).toEqual([]);

    const incomplete = evaluateLeadCompleteness({
      company_name: 'Incomplete Co',
      sector: 'Technology',
      contacts: [
        {
          persona_slot: 1,
          full_name: 'Dirty Contact',
          role_title: 'Head of Ops',
          email: 'verify',
          linkedin_url: 'via site WhatsApp',
          personal_phone: 'verify (web form)',
        },
        {
          persona_slot: 2,
          full_name: null,
          role_title: null,
          email: null,
          linkedin_url: null,
          personal_phone: null,
        },
      ],
    });
    expect(incomplete.is_complete).toBe(false);
    expect(incomplete.missing_fields).toContain('Direct email or LinkedIn missing');
  });

  it('mode PIPELINE inserts NEW_LEADS and auto-generates per-persona Email/LinkedIn/SMS drafts', async () => {
    const { req } = makeTestHarness();
    const commit = await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIPELINE',
        rows: [
          {
            company_name: 'Auto Draft Co',
            website: 'autodraft.ae',
            sector: 'Technology',
            location: 'Dubai, UAE',
            contact_1_name: 'Alice Pain',
            contact_1_role: 'VP Engineering',
            contact_1_email: 'alice@autodraft.ae',
            contact_1_linkedin: 'https://linkedin.com/in/alice',
            contact_1_mobile: '+971501112233',
            contact_2_name: 'Bob Buyer',
            contact_2_role: 'CTO',
            contact_2_email: 'bob@autodraft.ae',
            contact_2_linkedin: 'https://linkedin.com/in/bob',
            contact_2_mobile: '+971504445566',
          },
        ],
      },
    });
    expect(commit.status).toBe(200);
    const commitData = await commit.json();
    expect(commitData.mode).toBe('PIPELINE');
    expect(commitData.inserted[0].pipeline_stage).toBe('NEW_LEADS');
    expect(commitData.inserted[0].import_status).toBe('COMPLETE');
    expect(commitData.inserted[0].drafts_generated).toBe(0);

    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((item) => item.company_name === 'Auto Draft Co');
    expect(company.pipeline_stage).toBe('NEW_LEADS');
    expect(company.import_status).toBe('COMPLETE');
    expect(Array.isArray(company.missing_fields_log)).toBe(true);

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    expect(detail.contacts).toHaveLength(2);
    expect(detail.messages).toHaveLength(0);

    // Generate on-click for contact 1 and test stage-level Send All
    await req(`/api/contacts/${detail.contacts[0].id}/generate-sequence`, { method: 'POST', body: {} });
    const stageSend = await req('/api/stages/NEW_LEADS/send-all', { method: 'POST' });
    expect(stageSend.status).toBe(200);
    const stageSendData = await stageSend.json();
    expect(stageSendData.queued_count).toBeGreaterThan(0);
    expect(stageSendData.company_count).toBe(1);
    // Contact 2 had no draft yet, so Send All generated it before queueing.
    expect(stageSendData.generated_count).toBe(1);
    const refreshed = await (await req(`/api/companies/${company.id}`)).json();
    const contact2Email = refreshed.messages.find(
      (message) =>
        message.contact_id === detail.contacts[1].id &&
        message.channel === 'EMAIL' &&
        message.step === 'INITIAL'
    );
    expect(contact2Email?.status).toBe('QUEUED');
    expect(contact2Email?.scheduled_send_at).toBeTruthy();
  });

  it('mode PIP inserts incomplete leads into PIP with missing_fields_log and no drafts', async () => {
    const { req } = makeTestHarness();
    const commit = await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIP',
        rows: [
          {
            company_name: 'Parked Incomplete Co',
            website: 'parkedincomplete.ae',
            sector: 'Technology',
            company_phone: '+97140000000',
            contact_1_name: 'Only Persona',
            contact_1_role: 'Head of Ops',
          },
        ],
      },
    });
    expect(commit.status).toBe(200);
    const commitData = await commit.json();
    expect(commitData.inserted[0].pipeline_stage).toBe('PIP_GENERAL');
    expect(commitData.inserted[0].import_status).toBe('INCOMPLETE_PIP');
    expect(commitData.inserted[0].drafts_generated).toBe(0);

    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((item) => item.company_name === 'Parked Incomplete Co');
    expect(company.pipeline_stage).toBe('PIP_GENERAL');
    expect(company.import_status).toBe('INCOMPLETE_PIP');
    expect(company.pip_note).toContain('Imported as PIP');
    expect(company.missing_fields_log).toEqual(
      expect.arrayContaining(['Direct email or LinkedIn missing'])
    );

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    expect(detail.messages).toHaveLength(0);
  });

  it('backfills a PIP lead and retargets it into NEW_LEADS with generated drafts', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIP',
        rows: [
          {
            company_name: 'Backfill PIP Co',
            website: 'backfillpip.ae',
            sector: 'Technology',
            contact_1_name: 'Alice Pain',
            contact_1_role: 'VP Engineering',
            contact_1_email: 'alice@backfillpip.ae',
            contact_1_mobile: '+971501112233',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((item) => item.company_name === 'Backfill PIP Co');
    expect(company.pipeline_stage).toBe('PIP_GENERAL');

    const addContact = await req(`/api/companies/${company.id}/contacts`, {
      method: 'POST',
      body: {
        persona_slot: 2,
        full_name: 'Bob Buyer',
        role_title: 'CTO',
        email: 'bob@backfillpip.ae',
        personal_phone: '+971504445566',
      },
    });
    expect(addContact.status).toBe(201);

    const retarget = await req(`/api/companies/${company.id}/retarget`, { method: 'POST' });
    expect(retarget.status).toBe(200);
    const retargetData = await retarget.json();
    expect(retargetData.company.pipeline_stage).toBe('NEW_LEADS');

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    const freshDrafts = detail.messages.filter(
      (message) => message.direction === 'OUTBOUND'
    );
    expect(freshDrafts.length).toBeGreaterThan(0);
    expect(
      freshDrafts.every((message) => ['DRAFT', 'SKIPPED_MISSING_DATA'].includes(message.status))
    ).toBe(true);
    expect(freshDrafts.some((message) => message.status === 'DRAFT')).toBe(true);
    expect(freshDrafts.some((message) => message.channel === 'EMAIL')).toBe(true);
    expect(freshDrafts.some((message) => message.channel === 'SMS')).toBe(true);
  });

  it('regenerate-step updates all eligible channels for one step with the custom prompt', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIPELINE',
        rows: [
          {
            company_name: 'Regen Step Co',
            website: 'regenstep.ae',
            sector: 'Technology',
            contact_1_name: 'Alice Regen',
            contact_1_role: 'VP Engineering',
            contact_1_email: 'alice@regenstep.ae',
            contact_1_linkedin: 'https://linkedin.com/in/alice-regen',
            contact_1_mobile: '+971501112233',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((item) => item.company_name === 'Regen Step Co');
    const contact = company.contacts.find((item) => Number(item.persona_slot) === 1);

    await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} });
    const regen = await req(`/api/contacts/${contact.id}/regenerate-step`, {
      method: 'POST',
      body: { step: 'INITIAL', custom_prompt: 'mention Arabic intake' },
    });
    expect(regen.status).toBe(200);
    const regenData = await regen.json();
    expect(regenData.step).toBe('INITIAL');
    expect(regenData.messages).toHaveLength(3);
    expect(new Set(regenData.messages.map((message) => message.channel))).toEqual(
      new Set(['EMAIL', 'LINKEDIN', 'SMS'])
    );
    for (const message of regenData.messages) {
      expect(message.status).toBe('DRAFT');
      expect(message.body).toContain('Arabic intake');
      expect(message.custom_prompt_used).toBe('mention Arabic intake');
    }
  });

  it('regenerate-step accepts an empty prompt and still applies the email template', async () => {
    const { req, env } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'PIPELINE',
        rows: [
          {
            company_name: 'Empty Regen Co',
            website: 'emptyregen.ae',
            sector: 'Technology',
            contact_1_name: 'Sam Empty',
            contact_1_role: 'CTO',
            contact_1_email: 'sam@emptyregen.ae',
            contact_1_linkedin: 'https://linkedin.com/in/sam-empty',
            contact_1_mobile: '+971501234567',
          },
        ],
      },
    });

    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((item) => item.company_name === 'Empty Regen Co');
    const contact = company.contacts.find((item) => Number(item.persona_slot) === 1);
    await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} });

    await req('/api/settings', {
      method: 'PUT',
      body: { ai_template_initial: 'Regards,\nZubair — Co-Ventech' },
    });
    env.GEMINI_API_KEY = 'test-key';

    const originalFetch = globalThis.fetch;
    let captured = null;
    globalThis.fetch = async (url, options) => {
      captured = JSON.parse(options.body);
      return {
        ok: true,
        async json() {
          return {
            candidates: [{ content: { parts: [{ text: JSON.stringify({ steps: [] }) }] } }],
          };
        },
      };
    };

    try {
      const regen = await req(`/api/contacts/${contact.id}/regenerate-step`, {
        method: 'POST',
        body: { step: 'INITIAL' },
      });
      expect(regen.status).toBe(200);
      const regenData = await regen.json();
      expect(regenData.messages).toHaveLength(3);
      expect(regenData.messages.every((message) => message.status === 'DRAFT')).toBe(true);
      expect(regenData.messages.every((message) => message.custom_prompt_used === null)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(captured.contents[0].parts[0].text).toContain('Regards,\nZubair — Co-Ventech');
  });
});

describe('Batch 4: Gemini email template injection', () => {
  it('injects the saved email template and sign-off into the Gemini prompt', async () => {
    const originalFetch = globalThis.fetch;
    let captured = null;
    globalThis.fetch = async (url, options) => {
      captured = JSON.parse(options.body);
      return {
        ok: true,
        async json() {
          return {
            candidates: [{ content: { parts: [{ text: JSON.stringify({ steps: [] }) }] } }],
          };
        },
      };
    };

    try {
      await generateFullSequenceWithGemini({
        apiKey: 'test-gemini-key',
        company: { company_name: 'Acme', sector: 'Technology', region_bucket: 'UAE' },
        contact: { full_name: 'Ada Lovelace', role_title: 'CTO', persona_slot: 1 },
        emailTemplate: 'Hi [First Name],\n\n[dynamic paragraph]\n\nRegards,\nZubair — Co-Ventech',
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const prompt = captured.contents[0].parts[0].text;
    expect(prompt).toContain('STEP EMAIL TEMPLATES');
    expect(prompt).toContain('INITIAL:');
    expect(prompt).toContain('FU_3D:');
    expect(prompt).toContain('Regards,\nZubair — Co-Ventech');
    expect(prompt).toContain('Reply "stop" if not relevant.');
  });

  it('falls back to structured drafts when Gemini stays unavailable', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      async text() {
        return 'model overloaded';
      },
    });
    try {
      const result = await generateFullSequenceWithGemini({
        apiKey: 'test-gemini-key',
        company: { company_name: 'Acme', sector: 'Fintech', region_bucket: 'UAE' },
        contact: { full_name: 'Ada Lovelace', role_title: 'CTO', persona_slot: 1 },
      });
      expect(result.source).toBe('deterministic_fallback');
      expect(result.fallback_reason).toBe('gemini_unavailable');
      expect(result.steps).toHaveLength(5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Batch 5: Quoted reply stripping', () => {
  it('keeps only the reply text above a Gmail quote header', () => {
    const body =
      'Sure, what time?\n\nOn Sun, 29 Nov 2026 at 00:40, Co-Ventech Outreach <zubair@co-ventech.com>\nwrote:\n\n> Hi Zubair, I noticed Co-Ventech is scaling.\n> QA automation workflows.';
    expect(stripQuotedReply(body)).toBe('Sure, what time?');
  });

  it('removes quoted lines and signature footers without a quote header', () => {
    expect(stripQuotedReply('Thanks, sounds good.\n> earlier message\n> second line')).toBe(
      'Thanks, sounds good.'
    );
    expect(stripQuotedReply('Thanks\n\nSent from my iPhone')).toBe('Thanks');
    expect(stripQuotedReply('Noted\n--\nJohn Doe\n+971 50 000 0000')).toBe('Noted');
  });

  it('returns the original body when everything looks quoted', () => {
    const onlyQuote = '> quoted only\n> more quote';
    expect(stripQuotedReply(onlyQuote)).toBe(onlyQuote);
  });
});

describe('Batch 6: Template resolution & regional sequence scheduling', () => {
  const dayDiff = (a, b) =>
    Math.round((new Date(a).getTime() - new Date(b).getTime()) / (24 * 60 * 60 * 1000));

  async function seedScheduledCompany(req, { name, website, location }) {
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: name,
            website,
            sector: 'Technology',
            location_raw: location,
            contact_1_name: 'Ada Lovelace',
            contact_1_email: `contact@${website}`,
            contact_1_mobile: '+971507776655',
          },
        ],
      },
    });
    const list = await (await req('/api/companies')).json();
    const company = list.companies.find((c) => c.company_name === name);
    const contact = company.contacts[0];
    const generated = await (
      await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    return { company, contact, generated };
  }

  it('resolves industry deterministically without inventing a sector', () => {
    expect(resolveIndustry({ sector: 'Fintech' })).toBe('Fintech');
    expect(resolveIndustry({ sub_sector: 'Payments' })).toBe('Payments');
    expect(resolveIndustry({ custom_context: { Vertical: 'Proptech' } })).toBe('Proptech');
    expect(resolveIndustry({})).toBe('this space');

    const rendered = buildEmailTemplateExemplar({
      company: { company_name: 'Acme', sector: 'Fintech' },
      contact: { full_name: 'Ada Lovelace' },
      senderName: 'Zubair',
      step: 'INITIAL',
    });
    expect(rendered).toContain('Hi Ada,');
    expect(rendered).toContain('Saw Acme is running Google Local Services Ads.');
    expect(rendered).toContain('Reply "stop" if not relevant.');

    expect(resolveHiringDetail({ signal_or_why: 'QA Engineer and SDET roles' })).toBe(
      'QA Engineer and SDET roles'
    );
    expect(resolveHiringDetail({ signal_or_why: 'x'.repeat(120) })).toContain('engineering roles');

    const split = splitTemplateOutput(rendered, 'Fallback subject');
    expect(split.subject).toContain('Acme — missed LSA leads?');
    expect(split.body.startsWith('Hi Ada,')).toBe(true);
    expect(split.body).not.toContain('Subject:');
  });

  it('resolves regional timezones and 11 AM windows including US DST', () => {
    expect(resolveTimezone({ region_bucket: 'MENA_OTHER', location_raw: 'Doha, Qatar' })).toBe(
      'Asia/Qatar'
    );
    expect(resolveTimezone({ region_bucket: 'MENA_OTHER', location_raw: 'Cairo, Egypt' })).toBe(
      'Africa/Cairo'
    );
    expect(resolveTimezone({ region_bucket: 'UAE' })).toBe('Asia/Dubai');
    expect(resolveTimezone({ region_bucket: 'UNCLASSIFIED' })).toBeNull();

    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 11,
        windowMinutes: 0,
        now: new Date('2026-01-01T05:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-01-01T07:00:00.000Z');
    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 11,
        windowMinutes: 0,
        now: new Date('2026-01-01T08:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-01-02T07:00:00.000Z');
    expect(
      nextLocalHourInstant({
        timezone: 'America/New_York',
        hour: 11,
        now: new Date('2026-03-07T10:00:00Z'),
      })
    ).toBe(new Date('2026-03-07T16:00:00Z').getTime());
    expect(
      nextLocalHourInstant({
        timezone: 'America/New_York',
        hour: 11,
        now: new Date('2026-03-09T10:00:00Z'),
      })
    ).toBe(new Date('2026-03-09T15:00:00Z').getTime());
    expect(
      addDaysWindow({
        baseIso: '2026-01-01T07:00:00.000Z',
        days: 7,
        timezone: 'Asia/Dubai',
        hour: 11,
        windowMinutes: 0,
      })
    ).toBe('2026-01-08T07:00:00.000Z');

    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 14,
        minute: 30,
        windowMinutes: 0,
        now: new Date('2026-01-01T05:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-01-01T10:30:00.000Z');

    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 11,
        frequency: 'weekly',
        weekday: 1,
        windowMinutes: 0,
        now: new Date('2026-01-01T05:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-01-05T07:00:00.000Z');

    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 11,
        frequency: 'monthly',
        dayOfMonth: 15,
        windowMinutes: 0,
        now: new Date('2026-01-01T05:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-01-15T07:00:00.000Z');
    expect(
      nextSendWindow({
        timezone: 'Asia/Dubai',
        hour: 11,
        frequency: 'monthly',
        dayOfMonth: 15,
        windowMinutes: 0,
        now: new Date('2026-01-15T12:00:00Z'),
        randomFn: () => 0,
      })
    ).toBe('2026-02-15T07:00:00.000Z');
  });

  it('queues INITIAL plus follow-ups at +3/+7/+14/+21 days from one approval', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedScheduledCompany(req, {
      name: 'Sequence Co',
      website: 'sequenceco.ae',
      location: 'Dubai, UAE',
    });
    const initial = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );

    const approve = await req(`/api/messages/${initial.id}/approve-email`, { method: 'POST' });
    expect(approve.status).toBe(200);

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    const emails = detail.messages.filter(
      (m) => m.channel === 'EMAIL' && m.direction === 'OUTBOUND'
    );
    const byStep = Object.fromEntries(emails.map((m) => [m.step, m]));
    expect(emails.filter((m) => m.status === 'QUEUED')).toHaveLength(5);
    expect(dayDiff(byStep.FU_3D.scheduled_send_at, byStep.INITIAL.scheduled_send_at)).toBe(3);
    expect(dayDiff(byStep.FU_7D.scheduled_send_at, byStep.INITIAL.scheduled_send_at)).toBe(7);
    expect(dayDiff(byStep.FU_14D.scheduled_send_at, byStep.INITIAL.scheduled_send_at)).toBe(14);
    expect(dayDiff(byStep.FU_21D.scheduled_send_at, byStep.INITIAL.scheduled_send_at)).toBe(21);
  });

  it('re-anchors follow-ups to the real send time and cancels them on reply', async () => {
    const { req } = makeTestHarness();
    const { company, contact, generated } = await seedScheduledCompany(req, {
      name: 'Reply Co',
      website: 'replyco.ae',
      location: 'Dubai, UAE',
    });
    const initial = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );
    await req(`/api/messages/${initial.id}/approve-email`, { method: 'POST' });

    const sentAt = '2026-06-01T07:03:00.000Z';
    const confirm = await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: initial.id, smtp_message_id: '<seq-reply@test>', sent_at: sentAt },
    });
    expect(confirm.status).toBe(200);

    let detail = await (await req(`/api/companies/${company.id}`)).json();
    let byStep = Object.fromEntries(
      detail.messages
        .filter((m) => m.channel === 'EMAIL' && m.direction === 'OUTBOUND')
        .map((m) => [m.step, m])
    );
    expect(dayDiff(byStep.FU_7D.scheduled_send_at, sentAt)).toBe(7);
    expect(dayDiff(byStep.FU_21D.scheduled_send_at, sentAt)).toBe(21);

    const reply = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: {
        from_email: contact.email,
        subject: 'Re: hello',
        body: 'Thanks, not now.',
        inbound_message_id: '<seq-inbound@test>',
        received_at: new Date().toISOString(),
      },
    });
    expect(reply.status).toBe(200);

    detail = await (await req(`/api/companies/${company.id}`)).json();
    const followUps = detail.messages.filter(
      (m) =>
        m.channel === 'EMAIL' &&
        m.direction === 'OUTBOUND' &&
        ['FU_3D', 'FU_7D', 'FU_14D', 'FU_21D'].includes(m.step)
    );
    expect(followUps).toHaveLength(4);
    expect(followUps.every((m) => Boolean(m.cancelled_at))).toBe(true);
  });

  it('holds unclassified leads as DRAFT instead of guessing a send hour', async () => {
    const { req } = makeTestHarness();
    const { company, generated } = await seedScheduledCompany(req, {
      name: 'Nowhere Co',
      website: 'example.org',
      location: 'Unknown',
    });
    const initial = generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );

    const approve = await req(`/api/messages/${initial.id}/approve-email`, { method: 'POST' });
    expect(approve.status).toBe(409);

    const detail = await (await req(`/api/companies/${company.id}`)).json();
    expect(detail.messages.find((m) => m.id === initial.id).status).toBe('DRAFT');
  });

  it('rolls a sequence to the next day when the rolling cap is full', async () => {
    const { db, req } = makeTestHarness();
    await db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('daily_send_cap', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .bind(new Date().toISOString())
      .run();

    const first = await seedScheduledCompany(req, {
      name: 'Cap A',
      website: 'capa.ae',
      location: 'Dubai, UAE',
    });
    const second = await seedScheduledCompany(req, {
      name: 'Cap B',
      website: 'capb.ae',
      location: 'Dubai, UAE',
    });
    const firstInitial = first.generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );
    const secondInitial = second.generated.messages.find(
      (m) => m.channel === 'EMAIL' && m.step === 'INITIAL'
    );
    await req(`/api/messages/${firstInitial.id}/approve-email`, { method: 'POST' });
    await req(`/api/messages/${secondInitial.id}/approve-email`, { method: 'POST' });

    const detailA = await (await req(`/api/companies/${first.company.id}`)).json();
    const detailB = await (await req(`/api/companies/${second.company.id}`)).json();
    const a = detailA.messages.find((m) => m.step === 'INITIAL' && m.channel === 'EMAIL');
    const b = detailB.messages.find((m) => m.step === 'INITIAL' && m.channel === 'EMAIL');
    expect(dayDiff(b.scheduled_send_at, a.scheduled_send_at)).toBeGreaterThanOrEqual(1);
  });
});

describe('Batch 7: LSA flat import, timezone, qualification and daily batch', () => {
  const flatRows = [
    {
      email: 'rob@packrat.com',
      fn: 'Robert',
      ln: 'Campbell',
      phone: '+18007225728',
      jobtitle: 'Operations Manager',
      employeecompany: '1-800-PACK-RAT',
      ct: 'Rochester',
      st: 'NY',
      country: 'US',
    },
    {
      email: 'greg@packrat.com',
      fn: 'Greg',
      ln: 'Costas',
      phone: '+18007225728',
      jobtitle: 'President',
      employeecompany: '1-800-PACK-RAT',
      ct: 'Washington Crossing',
      st: 'PA',
      country: 'US',
    },
  ];

  it('keeps one lead per person, maps phone to company_phone, and resolves state timezones', () => {
    expect(isFlatLsaRows(flatRows)).toBe(true);
    const leads = normalizeFlatLeadRows(flatRows);
    expect(leads).toHaveLength(2);
    expect(leads[0].company_name).toBe(leads[1].company_name);
    expect(leads[0].company_phone).toBe('+18007225728');
    expect(leads[0].contacts[0].personal_phone).toBeFalsy();
    expect(leads[0].contacts[0].full_name).toBe('Robert Campbell');
    expect(leads[0].timezone).toBe('America/New_York');
    expect(leads[1].timezone).toBe('America/New_York');
    expect(timezoneForLocation({ state: 'AZ' })).toBe('America/Phoenix');
    expect(timezoneForLocation({ state: 'CO' })).toBe('America/Denver');
    expect(timezoneForLocation({ state: 'WA' })).toBe('America/Los_Angeles');
    expect(timezoneForLocation({ country: 'GB' })).toBe('Europe/London');
  });

  it('imports flat leads without company dedupe but skips duplicate emails on re-run', async () => {
    const { req } = makeTestHarness();
    const first = await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: flatRows },
    });
    expect(first.status).toBe(200);
    const firstData = await first.json();
    expect(firstData.inserted_count).toBe(2);
    expect(firstData.inserted[0].is_flat_lead).toBe(true);

    const list = await (await req('/api/lsa/leads')).json();
    expect(list.leads).toHaveLength(2);
    expect(list.leads[0].name).toBeDefined();
    expect(list.countries).toContain('US');

    const second = await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: flatRows },
    });
    const secondData = await second.json();
    expect(secondData.inserted_count).toBe(0);
    expect(secondData.skipped_count).toBe(2);
  });

  it('stores per-lead qualification and exposes it on the LSA list', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', { method: 'POST', body: { mode: 'LSA_FLAT', rows: flatRows } });
    const list = await (await req('/api/lsa/leads')).json();
    expect(list.leads[0].qualification_status).toBe('Pending');

    const patched = await req(`/api/contacts/${list.leads[0].contact_id}`, {
      method: 'PATCH',
      body: { qualification_status: 'Qualified' },
    });
    expect(patched.status).toBe(200);
    const refreshed = await (await req('/api/lsa/leads')).json();
    expect(refreshed.leads.some((l) => l.qualification_status === 'Qualified')).toBe(true);
  });

  it('dry-run batch prepares exactly 3 leads and queues their emails', async () => {
    const { db, env } = makeTestHarness();
    const rows = Array.from({ length: 5 }, (_, i) => ({
      email: `lead${i}@acme.com`,
      fn: `Lead${i}`,
      ln: 'Tester',
      phone: '+15550000000',
      jobtitle: 'Owner',
      employeecompany: `Acme ${i}`,
      ct: 'Phoenix',
      st: 'AZ',
      country: 'US',
    }));
    const app = createApp();
    await app.fetch(
      new Request('http://localhost/api/ingest/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'LSA_FLAT', rows }),
      }),
      env
    );
    const result = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(result.dry_run).toBe(true);
    expect(result.prepared_count).toBe(3);
    const count = await db.prepare("SELECT COUNT(*) AS c FROM messages WHERE channel = 'EMAIL'").first();
    expect(Number(count.c)).toBe(15);
  });
});

describe('Batch 8: Regenerate creates missing step drafts', () => {
  it('creates EMAIL, LINKEDIN, and SMS rows for a step with no existing drafts', async () => {
    const { req } = makeTestHarness();
    const companyRes = await (
      await req('/api/companies', {
        method: 'POST',
        body: { company_name: 'Regen Co', sector: 'Home Services', location_raw: 'Phoenix, AZ, US', country: 'US', timezone: 'America/Phoenix' },
      })
    ).json();
    const contactRes = await (
      await req(`/api/companies/${companyRes.company.id}/contacts`, {
        method: 'POST',
        body: { persona_slot: 1, full_name: 'Ada Owner', role_title: 'Owner', email: 'ada@regen.com' },
      })
    ).json();
    const regen = await req(`/api/contacts/${contactRes.contact.id}/regenerate-step`, {
      method: 'POST',
      body: { step: 'INITIAL' },
    });
    expect(regen.status).toBe(200);
    const data = await regen.json();
    expect(data.messages).toHaveLength(3);
    expect(data.messages.find((m) => m.channel === 'EMAIL').status).toBe('DRAFT');
    expect(data.messages.find((m) => m.channel === 'SMS').status).toBe('SKIPPED_MISSING_DATA');
  });
});

describe('Batch 9: LSA pause and resume', () => {
  it('stops generation while paused and resumes afterwards', async () => {
    const { req, env, db } = makeTestHarness();
    const rows = [
      { email: 'p1@acme.com', fn: 'P', ln: 'One', phone: '+15550000000', jobtitle: 'Owner', employeecompany: 'Pause Co', ct: 'Phoenix', st: 'AZ', country: 'US' },
    ];
    await req('/api/ingest/commit', { method: 'POST', body: { mode: 'LSA_FLAT', rows } });
    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'true' } });
    const paused = await prepareLsaBatch(db, env, { force: true });
    expect(paused.skipped).toBe(true);
    expect(paused.reason).toBe('lsa_paused');
    const count = await db.prepare("SELECT COUNT(*) AS c FROM messages").first();
    expect(Number(count.c)).toBe(0);
    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'false', dry_run: 'true' } });
    const resumed = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(resumed.prepared_count).toBe(1);
  });
});

describe('Batch 10: Next scheduled run view', () => {
  it('reports the 04:00 UTC cron, batch size and generated preview', async () => {
    const { req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'LSA_FLAT',
        rows: [
          { email: 'next@acme.com', fn: 'Next', ln: 'Lead', phone: '+15550000000', jobtitle: 'Owner', employeecompany: 'Next Run Co', ct: 'Phoenix', st: 'AZ', country: 'US' },
        ],
      },
    });
    await req('/api/settings', {
      method: 'PUT',
      body: { lsa_start_date: '2026-01-01' },
    });
    const res = await (await req('/api/lsa/next-run')).json();
    expect(res.run_at_utc.endsWith('T04:00:00.000Z')).toBe(true);
    expect(res.leads).toHaveLength(1);
    expect(res.leads[0].preview_subject).toContain('LSA');
    expect(res.leads[0].preview_body).toContain('Saw Next Run Co is running Google Local Services Ads.');
  });
});

describe('Batch 11: Deferred follow-up generation', () => {
  it('creates empty scheduled follow-up slots and generates only when due', async () => {
    const { db, env, app } = makeTestHarness();
    const row = { email: 'defer@acme.com', fn: 'Defer', ln: 'Lead', phone: '+15550000000', jobtitle: 'Owner', employeecompany: 'Defer Co', ct: 'Phoenix', st: 'AZ', country: 'US' };
    await app.fetch(new Request('http://localhost/api/ingest/commit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'LSA_FLAT', rows: [row] }),
    }), env);
    await prepareLsaBatch(db, env, { force: true, manual: true });

    const slots = (await db.prepare("SELECT * FROM messages WHERE step <> 'INITIAL' ORDER BY step").all()).results;
    expect(slots).toHaveLength(4);
    expect(slots.every((m) => m.status === 'DRAFT' && String(m.body).trim() === '')).toBe(true);
    expect(slots.every((m) => Boolean(m.scheduled_send_at))).toBe(true);

    await db.prepare("UPDATE messages SET status = 'SENT', sent_at = ? WHERE step = 'INITIAL'")
      .bind(new Date().toISOString())
      .run();
    await db.prepare("UPDATE messages SET scheduled_send_at = ? WHERE step = 'FU_3D'").bind(new Date(Date.now() - 60000).toISOString()).run();
    const result = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(result.follow_ups.generated.length).toBe(1);

    const fu3 = await db.prepare("SELECT * FROM messages WHERE step = 'FU_3D'").first();
    expect(fu3.status).toBe('QUEUED');
    expect(String(fu3.body).length).toBeGreaterThan(50);
  });
});

describe('Slack reply notifications', () => {
  async function enableSlack(db, { token = 'xoxb-test', channel = 'C123' } = {}) {
    const now = new Date().toISOString();
    for (const [key, value] of [
      ['slack_enabled', 'true'],
      ['slack_bot_token', token],
      ['slack_channel_id', channel],
      ['slack_channel_name', 'leads'],
    ]) {
      await db
        .prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .bind(key, value, now)
        .run();
    }
  }

  async function seedSlackContact(req, name, website) {
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: name,
            website,
            sector: 'Technology',
            contact_1_name: 'Slack Contact',
            contact_1_email: `lead@${website}`,
            contact_1_mobile: '+971507776655',
          },
        ],
      },
    });
    const list = await (await req('/api/companies')).json();
    const company = list.companies[0];
    const contact = company.contacts[0];
    const generated = await (
      await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    return { company, contact, generated };
  }

  async function seedReply(req) {
    const { company, generated } = await seedSlackContact(req, 'Slack Lead Co', 'slacklead.ae');
    const email = generated.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');
    await req(`/api/messages/${email.id}/approve-email`, { method: 'POST' });
    await req('/api/internal/outbound-sent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: { message_id: email.id, smtp_message_id: '<out-slack@test>' },
    });
    const res = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: {
        from_email: 'lead@slacklead.ae',
        subject: 'Re: Slack Lead Co',
        body: 'Yes please, book a call.\n\nOn Mon, someone wrote:\n> old text',
        in_reply_to: '<out-slack@test>',
        inbound_message_id: '<in-slack-1@test>',
      },
    });
    const data = await res.json();
    return { company, email, replyId: data.reply_message_id };
  }

  it('queues exactly one notification per inbound reply (duplicates ignored)', async () => {
    const { db, req, queuedNotifications } = makeTestHarness();
    await enableSlack(db);
    const { replyId } = await seedReply(req);

    expect(queuedNotifications).toHaveLength(1);
    const row = await db
      .prepare('SELECT * FROM slack_notifications WHERE message_id = ?')
      .bind(replyId)
      .first();
    expect(row.status).toBe('pending');
    expect(row.channel_id).toBe('C123');

    const again = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-internal-key' },
      body: {
        from_email: 'lead@slacklead.ae',
        subject: 'Re: Slack Lead Co',
        body: 'Yes please, book a call.',
        in_reply_to: '<out-slack@test>',
        inbound_message_id: '<in-slack-1@test>',
      },
    });
    expect((await again.json()).duplicate).toBe(true);
    expect(queuedNotifications).toHaveLength(1);
    const count = await db.prepare('SELECT COUNT(*) c FROM slack_notifications').first();
    expect(count.c).toBe(1);
  });

  it('does not queue when Slack is disabled', async () => {
    const { db, req, queuedNotifications } = makeTestHarness();
    await seedReply(req);
    expect(queuedNotifications).toHaveLength(0);
    const count = await db.prepare('SELECT COUNT(*) c FROM slack_notifications').first();
    expect(count.c).toBe(0);
  });

  it('delivers, marks sent, and does not resend', async () => {
    const { db, req, env } = makeTestHarness();
    await enableSlack(db);
    const { replyId } = await seedReply(req);
    const row = await db
      .prepare('SELECT id FROM slack_notifications WHERE message_id = ?')
      .bind(replyId)
      .first();

    const calls = [];
    const fetchImpl = async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => ({ ok: true, ts: '111.222' }) };
    };
    const result = await deliverSlackNotification(env, row.id, { fetchImpl });
    expect(result.ok).toBe(true);
    expect(calls[0].url).toContain('/chat.postMessage');
    expect(calls[0].body.channel).toBe('C123');
    const after = await db.prepare('SELECT * FROM slack_notifications WHERE id = ?').bind(row.id).first();
    expect(after.status).toBe('sent');
    expect(after.slack_ts).toBe('111.222');
    expect(after.sent_at).toBeTruthy();

    const again = await deliverSlackNotification(env, row.id, { fetchImpl });
    expect(again.skipped).toBe('already_sent');
    expect(calls).toHaveLength(1);
  });

  it('retries failed deliveries and gives up after five attempts', async () => {
    const { db, req, env } = makeTestHarness();
    await enableSlack(db);
    const { replyId } = await seedReply(req);
    const row = await db
      .prepare('SELECT id FROM slack_notifications WHERE message_id = ?')
      .bind(replyId)
      .first();

    const fetchImpl = async () => ({
      ok: true,
      json: async () => ({ ok: false, error: 'channel_not_found' }),
    });
    let last;
    for (let i = 0; i < 5; i += 1) {
      last = await deliverSlackNotification(env, row.id, { fetchImpl });
    }
    expect(last.retry).toBe(false);
    expect(last.attempts).toBe(5);
    const after = await db.prepare('SELECT * FROM slack_notifications WHERE id = ?').bind(row.id).first();
    expect(after.status).toBe('failed');
    expect(after.last_error).toContain('channel_not_found');
  });

  it('builds a payload with lead, inbox, subject, reply and CRM link', () => {
    const payload = buildSlackReplyPayload({
      lead: { name: 'Jane Lead', email: 'jane@acme.test' },
      reply: {
        subject: 'Re: Hello',
        body: 'Sounds good.\n\nOn Mon, X wrote:\n> quoted',
        replied_at: '2026-12-14T11:00:00Z',
      },
      receivingEmail: 'zubair@co-ventech.com',
      profileUrl: 'https://crm.example.test/?company=co-1',
    });
    const flat = JSON.stringify(payload);
    expect(flat).toContain('Jane Lead');
    expect(flat).toContain('jane@acme.test');
    expect(flat).toContain('zubair@co-ventech.com');
    expect(flat).toContain('Sounds good.');
    expect(flat).not.toContain('quoted');
    expect(flat).toContain('https://crm.example.test/?company=co-1');
  });
});

describe('LSA initial email A/B/C experiments', () => {
  const internal = { Authorization: 'Bearer test-internal-key' };

  function flatRow(n) {
    return {
      email: `lsa${n}@acme.com`,
      fn: `Lead${n}`,
      ln: 'Owner',
      phone: '+15550000000',
      jobtitle: 'Owner',
      employeecompany: `LSA Co ${n}`,
      ct: 'Phoenix',
      st: 'AZ',
      country: 'US',
    };
  }

  async function companies(db, leadType = 'LSA') {
    return (
      await db
        .prepare('SELECT * FROM companies WHERE lead_type = ? ORDER BY company_name ASC')
        .bind(leadType)
        .all()
    ).results;
  }

  async function createExperiment(req) {
    const res = await req('/api/experiments', { method: 'POST', body: { lead_type: 'LSA' } });
    expect(res.status).toBe(201);
    return (await res.json()).experiment;
  }

  function insertInitial(db, company, contact, status, extra = {}) {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages (
        id, company_id, contact_id, cycle_number, channel, direction, step, status,
        subject, body, created_at, cancelled_at, sent_at, experiment_id, variant_id
      ) VALUES (?, ?, ?, 1, 'EMAIL', 'OUTBOUND', 'INITIAL', ?, 'S', 'B', ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        company.id,
        contact.id,
        status,
        extra.created_at || new Date().toISOString(),
        extra.cancelled_at || null,
        extra.sent_at || null,
        extra.experiment_id || null,
        extra.variant_id || null
      )
      .run();
    return id;
  }

  it('tags ingested leads by source so future lead types stay separate', async () => {
    const { db, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        mode: 'LSA_FLAT',
        rows: [flatRow(1)],
      },
    });
    await req('/api/ingest/commit', {
      method: 'POST',
      body: {
        rows: [
          {
            company_name: 'General Co',
            website: 'general.example',
            sector: 'Technology',
            contact_1_email: 'g@general.example',
          },
        ],
      },
    });
    expect((await companies(db, 'LSA')).length).toBe(1);
    expect((await companies(db, 'GENERAL')).length).toBe(1);
  });

  it('assigns only eligible LSA leads evenly, idempotently, with guarded states', async () => {
    const { db, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: Array.from({ length: 7 }, (_, i) => flatRow(i + 1)) },
    });
    const all = await companies(db);
    const contacts = (await db.prepare('SELECT * FROM contacts').all()).results;
    const contactFor = (co) => contacts.find((c) => c.company_id === co.id);
    // Ineligible states: SENT, OPENED, QUEUED, DRAFT
    insertInitial(db, all[0], contactFor(all[0]), 'SENT');
    insertInitial(db, all[1], contactFor(all[1]), 'OPENED');
    insertInitial(db, all[2], contactFor(all[2]), 'QUEUED');
    insertInitial(db, all[3], contactFor(all[3]), 'DRAFT');

    const bad = await req('/api/experiments', { method: 'POST', body: { lead_type: 'OTHER' } });
    expect(bad.status).toBe(400);

    const exp = await createExperiment(req);
    const draftAssign = await req(`/api/experiments/${exp.id}/assign`, { method: 'POST' });
    expect(draftAssign.status).toBe(409);

    const started = await (await req(`/api/experiments/${exp.id}/start`, { method: 'POST' })).json();
    expect(started.assignment.assigned).toBe(3);
    const again = await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    expect(again.status).toBe(409);

    const rows = (
      await db
        .prepare('SELECT variant_id, COUNT(*) AS cnt FROM experiment_assignments GROUP BY variant_id ORDER BY variant_id')
        .all()
    ).results;
    expect(rows.map((r) => Number(r.cnt))).toEqual([1, 1, 1]);

    const repeat = await (await req(`/api/experiments/${exp.id}/assign`, { method: 'POST' })).json();
    expect(repeat.assignment.assigned).toBe(0);
    const total = await db.prepare('SELECT COUNT(*) AS c FROM experiment_assignments').first();
    expect(Number(total.c)).toBe(3);

    await req(`/api/experiments/${exp.id}/complete`, { method: 'POST' });
    const afterComplete = await req(`/api/experiments/${exp.id}/assign`, { method: 'POST' });
    expect(afterComplete.status).toBe(409);
  });

  it('uses the assigned variant for bulk initial emails and leaves follow-ups untouched', async () => {
    const { db, env, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: Array.from({ length: 3 }, (_, i) => flatRow(i + 1)) },
    });
    const exp = await createExperiment(req);
    await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'false', dry_run: 'true' } });
    const result = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(result.prepared_count).toBe(3);

    const initials = (
      await db.prepare("SELECT * FROM messages WHERE step = 'INITIAL' AND channel = 'EMAIL'").all()
    ).results;
    expect(initials).toHaveLength(3);
    for (const msg of initials) {
      const assignment = await db
        .prepare('SELECT * FROM experiment_assignments WHERE lead_id = ?')
        .bind(msg.company_id)
        .first();
      expect(msg.experiment_id).toBe(exp.id);
      expect(msg.variant_id).toBe(assignment.variant_id);
      expect(msg.template_version).toBeTruthy();
    }
    const byVariant = new Map(
      (await db.prepare('SELECT * FROM experiment_variants').all()).results.map((v) => [v.id, v])
    );
    const vB = [...byVariant.values()].find((v) => v.name === 'B');
    const vC = [...byVariant.values()].find((v) => v.name === 'C');
    const msgB = initials.find((m) => m.variant_id === vB.id);
    const msgC = initials.find((m) => m.variant_id === vC.id);
    expect(msgB.subject).toBe('Your 2:00 am LSA Messages');
    expect(msgB.body).toContain('after hours');
    expect(msgB.body).not.toContain('[Company]');
    expect(msgB.body).not.toContain('[First Name]');
    expect(msgC.subject).toBe('You paid for that lead');
    expect(msgC.body).toContain('You pay Google for every lead');

    const followUps = (
      await db.prepare("SELECT * FROM messages WHERE step <> 'INITIAL'").all()
    ).results;
    expect(followUps.length).toBeGreaterThan(0);
    expect(followUps.every((m) => !m.experiment_id && !m.variant_id)).toBe(true);
  });

  it('prepares up to 10 leads per variant per daily run and rolls leftovers over', async () => {
    const { db, env, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: Array.from({ length: 36 }, (_, i) => flatRow(i + 1)) },
    });
    const exp = await createExperiment(req);
    const started = await (await req(`/api/experiments/${exp.id}/start`, { method: 'POST' })).json();
    expect(started.assignment.assigned).toBe(36);
    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'false', dry_run: 'true' } });

    const first = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(first.prepared_count).toBe(30);
    const countByVariant = (
      await db
        .prepare(
          `SELECT ev.name, COUNT(*) AS cnt FROM messages m
           JOIN experiment_variants ev ON ev.id = m.variant_id
           WHERE m.step = 'INITIAL' AND m.channel = 'EMAIL'
           GROUP BY ev.name ORDER BY ev.name`
        )
        .all()
    ).results;
    expect(countByVariant.map((r) => [r.name, Number(r.cnt)])).toEqual([
      ['A', 10],
      ['B', 10],
      ['C', 10],
    ]);
    const initials = (
      await db.prepare("SELECT company_id, experiment_id FROM messages WHERE step = 'INITIAL' AND channel = 'EMAIL'").all()
    ).results;
    expect(initials.every((m) => m.experiment_id === exp.id)).toBe(true);

    // A second run on the same day prepares nothing more (10/variant/day cap).
    const sameDay = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(sameDay.prepared_count).toBe(0);

    // Next day: the first 30 already have messages, so the 6 leftovers (2/variant) roll over.
    const oldSent = new Date(Date.now() - 2 * 86400000).toISOString();
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await db
      .prepare("UPDATE messages SET status = 'SENT', sent_at = ?, scheduled_send_at = ? WHERE status IN ('QUEUED','DRAFT')")
      .bind(oldSent, oldSent)
      .run();
    await db.prepare('UPDATE companies SET last_prepared_on = ?').bind(yesterday).run();
    const second = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(second.prepared_count).toBe(6);
  });

  it('applies A/B/C settings to the active experiment and daily batch cap', async () => {
    const { db, env, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: Array.from({ length: 6 }, (_, i) => flatRow(i + 1)) },
    });
    const exp = await createExperiment(req);
    await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    await req('/api/settings', {
      method: 'PUT',
      body: {
        ab_daily_per_variant: '1',
        ab_variant_b_subject: 'Custom B subject',
        ab_variant_b_body: 'Hi [First Name], custom B body for [Company].\n\n[Your Name]',
        ab_variant_c_subject: 'Custom C subject',
      },
    });
    const vB = await db
      .prepare("SELECT * FROM experiment_variants WHERE experiment_id = ? AND name = 'B'")
      .bind(exp.id)
      .first();
    expect(vB.subject_template).toBe('Custom B subject');
    expect(vB.body_template).toContain('custom B body');
    expect(vB.template_version).toBe('v2-after-hours');

    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'false', dry_run: 'true' } });
    const run = await prepareLsaBatch(db, env, { force: true, manual: true });
    expect(run.prepared_count).toBe(3);
    const bMsg = await db
      .prepare("SELECT * FROM messages WHERE variant_id = ? AND step = 'INITIAL'")
      .bind(vB.id)
      .first();
    expect(bMsg.subject).toBe('Custom B subject');
    expect(bMsg.body).toContain('custom B body for LSA Co');
    expect(bMsg.template_version).toBe('v2-after-hours');
  });

  it('keeps the variant while paused and holds experiment initial emails from queueing and sending', async () => {
    const { db, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: [flatRow(1), flatRow(2)] },
    });
    const exp = await createExperiment(req);
    await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    const assignment = await db.prepare('SELECT * FROM experiment_assignments LIMIT 1').first();
    const contact = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? LIMIT 1')
      .bind(assignment.lead_id)
      .first();

    await req(`/api/experiments/${exp.id}/pause`, { method: 'POST' });
    const gen = await (
      await req(`/api/contacts/${contact.id}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    const draft = gen.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');
    expect(draft.variant_id).toBe(assignment.variant_id);
    expect(draft.experiment_id).toBe(exp.id);

    const held = await req(`/api/messages/${draft.id}/approve-email`, { method: 'POST' });
    expect(held.status).toBe(200);
    const stillDraft = await db.prepare('SELECT * FROM messages WHERE id = ?').bind(draft.id).first();
    expect(stillDraft.status).toBe('DRAFT');

    await req(`/api/experiments/${exp.id}/resume`, { method: 'POST' });
    const approved = await req(`/api/messages/${draft.id}/approve-email`, { method: 'POST' });
    expect(approved.status).toBe(200);
    const queued = await db.prepare('SELECT * FROM messages WHERE id = ?').bind(draft.id).first();
    expect(queued.status).toBe('QUEUED');
    const past = new Date(Date.now() - 60000).toISOString();
    await db.prepare('UPDATE messages SET scheduled_send_at = ? WHERE id = ?').bind(past, draft.id).run();
    const assignmentAfterQueue = await db
      .prepare('SELECT initial_send_status FROM experiment_assignments WHERE lead_id = ?')
      .bind(assignment.lead_id)
      .first();
    expect(assignmentAfterQueue.initial_send_status).toBe('QUEUED');

    // Unrelated queued mail is not held by the pause.
    const otherCo = (await companies(db)).find((c) => c.id !== assignment.lead_id);
    const otherContact = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? LIMIT 1')
      .bind(otherCo.id)
      .first();
    const unrelatedId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages (id, company_id, contact_id, cycle_number, channel, direction, step, status,
        subject, body, created_at, scheduled_send_at) VALUES (?, ?, ?, 1, 'EMAIL', 'OUTBOUND', 'INITIAL', 'QUEUED', 'S', 'B', ?, ?)`
    )
      .bind(unrelatedId, otherCo.id, otherContact.id, new Date().toISOString(), past)
      .run();

    await req(`/api/experiments/${exp.id}/pause`, { method: 'POST' });
    const duePaused = await (await req('/api/internal/outbound-due', { headers: internal })).json();
    expect(duePaused.due.some((m) => m.id === draft.id)).toBe(false);
    expect(duePaused.due.some((m) => m.id === unrelatedId)).toBe(true);

    await req(`/api/experiments/${exp.id}/resume`, { method: 'POST' });
    const dueResumed = await (await req('/api/internal/outbound-due', { headers: internal })).json();
    expect(dueResumed.due.some((m) => m.id === draft.id)).toBe(true);
  });

  it('parks a bounced lead (not a reply), cancels follow-ups, and unparks when the email is fixed', async () => {
    const { db, env, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: [flatRow(1)] },
    });
    const exp = await createExperiment(req);
    await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    await req('/api/settings', { method: 'PUT', body: { lsa_paused: 'false', dry_run: 'true' } });
    await prepareLsaBatch(db, env, { force: true, manual: true });
    const initial = await db
      .prepare("SELECT * FROM messages WHERE step = 'INITIAL' AND channel = 'EMAIL'")
      .first();
    await db
      .prepare("UPDATE messages SET status = 'SENT', sent_at = ?, smtp_message_id = '<out-bounce@test>' WHERE id = ?")
      .bind(new Date().toISOString(), initial.id)
      .run();
    const followUps = (
      await db.prepare("SELECT * FROM messages WHERE step IN ('FU_3D','FU_7D','FU_14D','FU_21D')").all()
    ).results;
    expect(followUps.length).toBeGreaterThan(0);
    expect(followUps.every((m) => m.status === 'DRAFT' && !m.cancelled_at)).toBe(true);

    const bounceRes = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: internal,
      body: {
        from_email: 'mailer-daemon@googlemail.com',
        subject: 'Delivery Status Notification (Failure)',
        body: '** Address not found **\nAction: failed\nStatus: 5.1.3\nDiagnostic-Code: smtp; The email account that you tried to reach does not exist.',
        in_reply_to: '<out-bounce@test>',
        inbound_message_id: '<dsn-1@test>',
      },
    });
    expect((await bounceRes.json()).bounced).toBe(true);

    const inbound = await db
      .prepare("SELECT * FROM messages WHERE direction = 'INBOUND' AND smtp_message_id = '<dsn-1@test>'")
      .first();
    expect(Number(inbound.is_bounce)).toBe(1);
    const afterInitial = await db.prepare('SELECT * FROM messages WHERE id = ?').bind(initial.id).first();
    expect(afterInitial.status).toBe('SENT');
    const company = await db
      .prepare('SELECT parked_at, park_reason FROM companies WHERE id = ?')
      .bind(initial.company_id)
      .first();
    expect(company.park_reason).toBe('BOUNCED');
    expect(company.parked_at).toBeTruthy();
    const afterFollowUps = (
      await db.prepare("SELECT * FROM messages WHERE step IN ('FU_3D','FU_7D','FU_14D','FU_21D')").all()
    ).results;
    expect(afterFollowUps.every((m) => Boolean(m.cancelled_at))).toBe(true);

    const report = (await (await req(`/api/experiments/${exp.id}`)).json()).experiment;
    expect(report.variants.find((v) => v.id === initial.variant_id).metrics.unique_replies).toBe(0);
    const leadsData = await (await req('/api/lsa/leads')).json();
    const lead = leadsData.leads.find((l) => l.company_id === initial.company_id);
    expect(lead.status).toBe('Parked');
    expect(lead.park_reason).toBe('BOUNCED');

    // Fixing the email unparks the lead and releases the bounced initial for retry.
    const contact = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? LIMIT 1')
      .bind(initial.company_id)
      .first();
    const patchRes = await req(`/api/contacts/${contact.id}`, {
      method: 'PATCH',
      body: { email: 'new-address@acme.com' },
    });
    expect(patchRes.status).toBe(200);
    const unparked = await db
      .prepare('SELECT parked_at, park_reason FROM companies WHERE id = ?')
      .bind(initial.company_id)
      .first();
    expect(unparked.parked_at).toBeNull();
    expect(unparked.park_reason).toBeNull();
    const released = await db.prepare('SELECT cancelled_at FROM messages WHERE id = ?').bind(initial.id).first();
    expect(released.cancelled_at).toBeTruthy();
  });

  it('cancels DRAFT follow-up slots on a genuine reply so they are never generated later', async () => {
    const { db, env, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: [flatRow(1)] },
    });
    await prepareLsaBatch(db, env, { force: true, manual: true });
    const initial = await db
      .prepare("SELECT * FROM messages WHERE step = 'INITIAL' AND channel = 'EMAIL'")
      .first();
    await db
      .prepare("UPDATE messages SET status = 'SENT', sent_at = ?, smtp_message_id = '<out-reply@test>' WHERE id = ?")
      .bind(new Date().toISOString(), initial.id)
      .run();
    const res = await req('/api/internal/inbound-reply', {
      method: 'POST',
      headers: internal,
      body: {
        from_email: 'lead1@acme.com',
        subject: 'Re: Your 2:00 am LSA Messages',
        body: 'Yes, send the video.',
        in_reply_to: '<out-reply@test>',
        inbound_message_id: '<reply-1@test>',
      },
    });
    const data = await res.json();
    expect(data.bounced).toBe(false);
    const slots = (
      await db.prepare("SELECT * FROM messages WHERE step IN ('FU_3D','FU_7D','FU_14D','FU_21D')").all()
    ).results;
    expect(slots.every((m) => Boolean(m.cancelled_at))).toBe(true);

    // Even if the campaign enters follow-up phase, cancelled slots are not regenerated/queued.
    const old = new Date(Date.now() - 86400000).toISOString();
    await db.prepare("UPDATE messages SET scheduled_send_at = ?, status = 'SENT' WHERE id = ?").bind(old, initial.id).run();
    const fu = await prepareLsaBatch(db, env, { force: true, manual: true });
    if (fu.phase === 'followups') {
      expect(fu.follow_ups?.generated?.length || 0).toBe(0);
    }
  });

  it('reports sent/replies per variant with reply cutoff and exposes the lead drilldown', async () => {
    const { db, req } = makeTestHarness();
    await req('/api/ingest/commit', {
      method: 'POST',
      body: { mode: 'LSA_FLAT', rows: [flatRow(1), flatRow(2), flatRow(3)] },
    });
    const exp = await createExperiment(req);
    await req(`/api/experiments/${exp.id}/start`, { method: 'POST' });
    const assignments = (
      await db.prepare('SELECT * FROM experiment_assignments ORDER BY variant_id').all()
    ).results;

    const sentAt = '2026-05-01T10:00:00.000Z';
    const a = assignments[0];
    const contactA = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? LIMIT 1')
      .bind(a.lead_id)
      .first();
    const msgId = insertInitial(db, { id: a.lead_id }, contactA, 'SENT', {
      sent_at: sentAt,
      created_at: sentAt,
      experiment_id: exp.id,
      variant_id: a.variant_id,
    });

    // Inbound before send must not count as a reply.
    db.prepare(
      `INSERT INTO messages (id, company_id, contact_id, cycle_number, channel, direction, step, status,
        subject, body, created_at) VALUES (?, ?, ?, 1, 'EMAIL', 'INBOUND', 'REPLY', 'REPLIED', 'r', 'b', ?)`
    )
      .bind(crypto.randomUUID(), a.lead_id, contactA.id, '2026-04-30T10:00:00.000Z')
      .run();

    let report = (await (await req(`/api/experiments/${exp.id}`)).json()).experiment;
    let stat = report.variants.find((v) => v.id === a.variant_id).metrics;
    expect(stat.assigned).toBe(1);
    expect(stat.sent).toBe(1);
    expect(stat.unique_replies).toBe(0);

    const replyAt = '2026-05-02T12:00:00.000Z';
    db.prepare(
      `INSERT INTO messages (id, company_id, contact_id, cycle_number, channel, direction, step, status,
        subject, body, created_at) VALUES (?, ?, ?, 1, 'EMAIL', 'INBOUND', 'REPLY', 'REPLIED', 'r', 'b', ?)`
    )
      .bind(crypto.randomUUID(), a.lead_id, contactA.id, replyAt)
      .run();
    await db
      .prepare("UPDATE messages SET status = 'REPLIED' WHERE id = ?")
      .bind(msgId)
      .run();

    report = (await (await req(`/api/experiments/${exp.id}`)).json()).experiment;
    stat = report.variants.find((v) => v.id === a.variant_id).metrics;
    expect(stat.unique_replies).toBe(1);
    expect(stat.reply_rate_pct).toBe(100);

    const leads = (
      await (await req(`/api/experiments/${exp.id}/leads?variant_id=${a.variant_id}`)).json()
    ).leads;
    expect(leads).toHaveLength(1);
    expect(leads[0].initial_status).toBe('REPLIED');
    expect(leads[0].reply_at).toBe(replyAt);

    // Completing stops variant resolution for unsent leads.
    await req(`/api/experiments/${exp.id}/complete`, { method: 'POST' });
    const other = assignments[1];
    const contactOther = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? LIMIT 1')
      .bind(other.lead_id)
      .first();
    const gen = await (
      await req(`/api/contacts/${contactOther.id}/generate-sequence`, { method: 'POST', body: {} })
    ).json();
    const initial = gen.messages.find((m) => m.channel === 'EMAIL' && m.step === 'INITIAL');
    expect(initial.experiment_id).toBeNull();
    expect(initial.variant_id).toBeNull();
  });
});
