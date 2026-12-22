import { Hono } from 'hono';
import { getAppSettings } from '../db/client.js';
import { extractLeadsWithAi } from '../utils/ai.js';
import {
  classifyPipStage,
  computeChannelFlags,
  evaluateLeadCompleteness,
  isFlatLsaRows,
  normalizeCompanyRows,
  normalizeFlatLeadRows,
  sanitizeField,
} from '../utils/normalizer.js';
import { saveGeneratedSequence } from './drafts.js';

export function createIngestRouter() {
  const app = new Hono();

  /**
   * Extract structured lead rows from raw DOCX text using Gemini (or deterministic fallback).
   */
  app.post('/extract-docx', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const text = String(body.text || '').trim();
    if (!text) {
      return c.json({ error: 'DOCX text content is required' }, 400);
    }

    const settings = await getAppSettings(c.env.DB, c.env);

    const extracted = await extractLeadsWithAi({ settings, text });
    return c.json(extracted);
  });

  /**
   * Preview normalized companies & 1..N contacts, flagging existing domain/name duplicates as SKIP_DUPLICATE.
   */
  app.post('/preview', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    const columnOverrides = body.columnOverrides || {};
    const flat = body.mode === 'LSA_FLAT' || isFlatLsaRows(rawRows);

    // Query existing domains, names, and emails in D1
    const { results: existingRows } = await c.env.DB.prepare(
      'SELECT company_name, website FROM companies'
    ).all();
    const { results: existingContacts } = await c.env.DB.prepare(
      'SELECT email FROM contacts WHERE email IS NOT NULL'
    ).all();

    const existingDomains = new Set();
    const existingNames = new Set();
    const existingEmails = new Set();
    for (const row of existingRows || []) {
      if (row.website) existingDomains.add(row.website.toLowerCase().trim());
      if (row.company_name) existingNames.add(row.company_name.toLowerCase().trim());
    }
    for (const row of existingContacts || []) {
      if (row.email) existingEmails.add(row.email.toLowerCase().trim());
    }

    if (flat) {
      const normalized = normalizeFlatLeadRows(rawRows);
      const previewItems = normalized.map((lead) => {
        const email = String(lead.contacts?.[0]?.email || '').toLowerCase().trim();
        const duplicate = Boolean(email && existingEmails.has(email));
        return {
          ...lead,
          import_action: duplicate ? 'SKIP_DUPLICATE' : 'INSERT',
          duplicate_reason: duplicate ? `Matched existing lead email: ${email}` : null,
        };
      });
      return c.json({
        mode: 'LSA_FLAT',
        total_companies: previewItems.length,
        insert_count: previewItems.filter((i) => i.import_action === 'INSERT').length,
        skip_count: previewItems.filter((i) => i.import_action === 'SKIP_DUPLICATE').length,
        items: previewItems,
      });
    }

    const normalized = normalizeCompanyRows(rawRows, columnOverrides).map(
      evaluateLeadCompleteness
    );

    const previewItems = normalized.map((company) => {
      const domainDup = company.website && existingDomains.has(company.website.toLowerCase());
      const nameDup = existingNames.has(company.company_name.toLowerCase().trim());
      const duplicate = Boolean(domainDup || nameDup);
      return {
        ...company,
        import_action: duplicate ? 'SKIP_DUPLICATE' : 'INSERT',
        duplicate_reason: domainDup
          ? `Matched existing domain: ${company.website}`
          : nameDup
            ? `Matched existing company name: ${company.company_name}`
            : null,
      };
    });

    const insertCount = previewItems.filter((i) => i.import_action === 'INSERT').length;
    const skipCount = previewItems.filter((i) => i.import_action === 'SKIP_DUPLICATE').length;

    return c.json({
      total_companies: previewItems.length,
      insert_count: insertCount,
      skip_count: skipCount,
      items: previewItems,
    });
  });

  /**
   * Re-evaluate normalized import items after inline repair.
   */
  app.post('/evaluate', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const items = Array.isArray(body.items) ? body.items : [];
    return c.json({ items: items.map(evaluateLeadCompleteness) });
  });

  /**
   * Commit non-duplicate companies and their 1..N contacts into D1.
   * mode=PIPELINE: complete leads -> NEW_LEADS + immediate drafts.
   * mode=PIP: incomplete leads -> PIP + missing-field history, no drafts.
   */
  app.post('/commit', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    const preparedItems = Array.isArray(body.items) ? body.items : null;
    const columnOverrides = body.columnOverrides || {};
    const isFlat = body.mode === 'LSA_FLAT' || (!preparedItems && isFlatLsaRows(rawRows));
    const mode = isFlat ? 'LSA_FLAT' : body.mode === 'PIP' ? 'PIP' : 'PIPELINE';

    const candidates = isFlat
      ? preparedItems || normalizeFlatLeadRows(rawRows)
      : (preparedItems || normalizeCompanyRows(rawRows, columnOverrides)).map(
          evaluateLeadCompleteness
        );

    const { results: existingRows } = await c.env.DB.prepare(
      'SELECT website, company_name FROM companies'
    ).all();
    const { results: existingContactRows } = await c.env.DB.prepare(
      'SELECT email FROM contacts WHERE email IS NOT NULL'
    ).all();

    const existingDomains = new Set();
    const existingNames = new Set();
    const existingEmails = new Set();
    for (const r of existingRows || []) {
      if (r.website) existingDomains.add(r.website.toLowerCase().trim());
      if (r.company_name) existingNames.add(r.company_name.toLowerCase().trim());
    }
    for (const r of existingContactRows || []) {
      if (r.email) existingEmails.add(r.email.toLowerCase().trim());
    }

    let nextImportOrder = 0;
    if (isFlat) {
      const maxRow = await c.env.DB.prepare(
        'SELECT MAX(import_order) AS max_order FROM companies WHERE is_flat_lead = 1'
      ).first();
      nextImportOrder = Number(maxRow?.max_order || 0) + 1;
    }

    const inserted = [];
    const skipped = [];
    const now = new Date().toISOString();
    const pipStatements = [];
    const totalDraftsGenerated = 0;

    for (const company of candidates) {
      const domainNorm = company.website ? company.website.toLowerCase().trim() : null;
      const nameNorm = String(company.company_name || '').toLowerCase().trim();
      const primaryEmail = String(company.contacts?.[0]?.email || '').toLowerCase().trim();
      if (!nameNorm) continue;

      if (isFlat) {
        if (!primaryEmail) continue;
        if (existingEmails.has(primaryEmail)) {
          skipped.push({
            company_name: company.company_name,
            email: primaryEmail,
            reason: 'DUPLICATE_EMAIL',
          });
          continue;
        }
        existingEmails.add(primaryEmail);
      } else if ((domainNorm && existingDomains.has(domainNorm)) || existingNames.has(nameNorm)) {
        skipped.push({
          company_name: company.company_name,
          website: company.website,
          reason: domainNorm && existingDomains.has(domainNorm) ? 'DUPLICATE_DOMAIN' : 'DUPLICATE_NAME',
        });
        continue;
      }

      if (!isFlat) {
        if (domainNorm) existingDomains.add(domainNorm);
        existingNames.add(nameNorm);
      }

      const companyId = company.id || crypto.randomUUID();
      const pipelineStage = isFlat
        ? 'NEW_LEADS'
        : mode === 'PIP'
          ? classifyPipStage(company)
          : 'NEW_LEADS';
      const importStatus = mode === 'PIP' ? 'INCOMPLETE_PIP' : 'COMPLETE';
      const pipNote =
        mode === 'PIP'
          ? pipelineStage === 'PIP_GENERAL'
            ? 'Imported as PIP (General Reach) — only company line / general inbox / WhatsApp available'
            : 'Imported as PIP (Missing Data) — essential fields missing and no reach channel'
          : null;
      const importOrder = isFlat ? nextImportOrder++ : null;

      const companyStmt = c.env.DB.prepare(
        `INSERT INTO companies (
          id, company_name, website, sector, sub_sector, location_raw, region_bucket,
          company_phone, tier, signal_or_why, angle, arabic_name, custom_context,
          pipeline_stage, current_cycle, pip_note, missing_fields_log, import_status,
          created_at, updated_at, city, state, country, timezone, lead_source,
          is_flat_lead, import_order, lead_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        companyId,
        company.company_name,
        domainNorm,
        company.sector || 'Technology',
        company.sub_sector || null,
        company.location_raw || null,
        company.region_bucket || 'UNCLASSIFIED',
        sanitizeField(company.company_phone),
        company.tier || null,
        company.signal_or_why || null,
        company.angle || null,
        company.arabic_name || null,
        JSON.stringify(company.custom_context || {}),
        pipelineStage,
        1,
        pipNote,
        JSON.stringify(company.missing_fields || []),
        importStatus,
        now,
        now,
        company.city || null,
        company.state || null,
        company.country || null,
        company.timezone || null,
        company.lead_source || (isFlat ? 'LSA' : 'GENERIC'),
        isFlat ? 1 : 0,
        importOrder,
        company.lead_source === 'LSA' || isFlat ? 'LSA' : 'GENERAL'
      );

      if (mode === 'PIP' || mode === 'PIPELINE' || mode === 'LSA_FLAT') {
        pipStatements.push(companyStmt);
      } else {
        await companyStmt.run();
      }

      const contacts = Array.isArray(company.contacts) ? company.contacts : [];
      const insertedContacts = [];
      for (let idx = 0; idx < contacts.length; idx++) {
        const contact = contacts[idx];
        const slot = Number(contact.persona_slot || idx + 1);
        const contactId = contact.id || crypto.randomUUID();
        const email = sanitizeField(contact.email);
        const linkedinUrl = sanitizeField(contact.linkedin_url);
        const personalPhone = sanitizeField(contact.personal_phone);
        const fullName = sanitizeField(contact.full_name);
        const personaLabel =
          contact.persona_label ||
          (slot === 1 ? 'Pain Owner' : slot === 2 ? 'Decision Maker' : `Stakeholder ${slot}`);
        const flags = computeChannelFlags({
          email,
          linkedin_url: linkedinUrl,
          personal_phone: personalPhone,
        });

        const contactStmt = c.env.DB.prepare(
          `INSERT INTO contacts (
            id, company_id, persona_slot, persona_label, full_name, role_title,
            email, linkedin_url, personal_phone, has_email, has_linkedin, has_personal_phone
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          contactId,
          companyId,
          slot,
          personaLabel,
          fullName,
          contact.role_title || null,
          flags.email,
          flags.linkedin_url,
          flags.personal_phone,
          flags.has_email ? 1 : 0,
          flags.has_linkedin ? 1 : 0,
          flags.has_personal_phone ? 1 : 0
        );

        if (mode === 'PIP' || mode === 'PIPELINE' || mode === 'LSA_FLAT') {
          pipStatements.push(contactStmt);
        } else {
          await contactStmt.run();
        }

        insertedContacts.push({
          ...contact,
          id: contactId,
          persona_slot: slot,
          persona_label: personaLabel,
          full_name: fullName,
          email: flags.email,
          linkedin_url: flags.linkedin_url,
          personal_phone: flags.personal_phone,
          has_email: flags.has_email,
          has_linkedin: flags.has_linkedin,
          has_personal_phone: flags.has_personal_phone,
        });
      }

      inserted.push({
        id: companyId,
        company_name: company.company_name,
        contacts_count: contacts.length,
        pipeline_stage: pipelineStage,
        import_status: importStatus,
        is_flat_lead: isFlat,
        lead_email: isFlat ? company.contacts?.[0]?.email || null : null,
        drafts_generated: 0,
      });
    }

    if ((mode === 'PIP' || mode === 'PIPELINE' || mode === 'LSA_FLAT') && pipStatements.length > 0) {
      if (typeof c.env.DB.batch === 'function') {
        for (let i = 0; i < pipStatements.length; i += 80) {
          await c.env.DB.batch(pipStatements.slice(i, i + 80));
        }
      } else {
        for (const stmt of pipStatements) {
          await stmt.run();
        }
      }
    }

    return c.json({
      mode,
      inserted_count: inserted.length,
      skipped_count: skipped.length,
      drafts_generated: totalDraftsGenerated,
      inserted,
      skipped,
    });
  });

  return app;
}
