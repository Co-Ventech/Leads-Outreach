# Milestone v1.0 Requirements

## Ingestion & Normalization (`INGEST`)
- [x] **INGEST-01**: User can upload `.csv`, multi-sheet `.xlsx`/`.xls`, `.json`, and `.docx` files and preview parsed rows with a schema column mapper.
- [x] **INGEST-02**: System extracts structured company and contact records from unstructured `.docx` text via Gemini Structured Outputs (with deterministic fallback).
- [x] **INGEST-03**: System normalizes root domains, classifies `region_bucket` (`UAE`, `KSA`, `MENA_OTHER`, `US`, `PAKISTAN`, `UNCLASSIFIED`), and skips duplicate companies matching existing normalized domains or company names.
- [x] **INGEST-04**: System preserves all rare/custom columns (`Arabic`, `Coverage`, `Why`, `Signal`, `Angle`, `lsaConfidence`, `manualSeverity`, `volume`, `score`, `Runs`, etc.) inside `custom_context` JSON.
- [x] **INGEST-05**: System auto-maps wide single-row (`Contact 1..N`) and stacked multi-row company contacts into `persona_slot = 1, 2, 3...` while never copying `company_phone` into `personal_phone`.

## Pipeline & Contact Management (`PIPE`)
- [x] **PIPE-01**: User can toggle between a 5-stage Kanban Board (`NEW_LEADS`, `TARGETED`, `FOLLOW_UP`, `CLOSED`, `PIP`) and a High-Density Table view.
- [x] **PIPE-02**: User can filter companies by `region_bucket`, `sector`, `tier`, `pipeline_stage`, and free-text search.
- [x] **PIPE-03**: User can manually move companies across the 5 stages via drag-and-drop or dropdown, enforcing `pip_note` on `PIP` and `closed_outcome` on `CLOSED`.
- [x] **PIPE-04**: User can inspect and inline-edit company fields, view `custom_context` badges, and explicitly increment `current_cycle` via "Start New Cycle".
- [x] **PIPE-05**: User can view, add, and edit `N` contact persona slots (`Slot 1: Pain Owner`, `Slot 2: Decision Maker`, `Slot 3+`) with automatic channel availability flags.
- [x] **PIPE-06**: Single-tenant admin login and Settings modal allow configuring Gemini model/API key, SMTP/IMAP credentials, and daily warm-up limits.

## Gemini Multi-Channel Drafting (`DRAFT`)
- [x] **DRAFT-01**: User can generate the full 4-step sequence (`INITIAL`, `FU_7D`, `FU_14D`, `FU_21D`) × 3 channels (`EMAIL`, `LINKEDIN`, `SMS`) for any contact slot in a single Gemini API call.
- [x] **DRAFT-02**: Gemini prompt injects company profile, `signal_or_why`, `angle`, `arabic_name`, all `custom_context` fields, and contact persona role.
- [x] **DRAFT-03**: Every AI-generated draft is saved strictly in `DRAFT` status with `sent_at = null` (Zero Auto-Send).
- [x] **DRAFT-04**: Personal Phone Guard strictly sets `SMS` steps to `SKIPPED_MISSING_DATA` unless `contact.has_personal_phone === true`, never falling back to `company_phone`. Missing email/LinkedIn similarly record `SKIPPED_MISSING_DATA`.
- [x] **DRAFT-05**: User can inline-edit draft `subject`, `body`, `secondary_body` (LinkedIn post-accept DM) or regenerate individual messages with a custom prompt.

## Dispatch, Warm-Up, Pixel & IMAP Sync (`DISPATCH` & `TRACK`)
- [x] **DISPATCH-01**: User can click "Copy Note/Message + Open Profile / `wa.me`" and explicitly "Mark as Sent" for LinkedIn and SMS/WhatsApp drafts.
- [x] **DISPATCH-02**: User can click "Approve & Queue Email" to move an `EMAIL` draft to `QUEUED` with a warm-up `scheduled_send_at` timestamp respecting daily cap and 60–120s staggered jitter.
- [x] **DISPATCH-03**: Standalone Node.js `nodemailer` daemon polls `/api/internal/outbound-due`, injects the `1x1` tracking pixel, sends email, captures `smtp_message_id`, and updates status via `/api/internal/outbound-sent`.
- [x] **TRACK-01**: `GET /api/pixel/:messageId.gif` serves a transparent `1x1` GIF with `no-store` headers.
- [x] **TRACK-02**: Pixel endpoint classifies hits within `<5s` of `sent_at` or matching Apple proxy signatures as `APPLE_PROXY_PREFETCH` without incrementing `open_count`; genuine hits log `OPENED` and increment `open_count`.
- [x] **TRACK-03**: Standalone Node.js `imapflow` daemon monitors `INBOX` (`IDLE` + 3-min fallback), matches `In-Reply-To`/`References` against `smtp_message_id`, and posts inbound replies to `/api/internal/inbound-reply` to mark messages `REPLIED`.

## Traceability
| Requirement | Phase |
| :--- | :--- |
| INGEST-01 .. INGEST-05 | Phase 1 |
| PIPE-01 .. PIPE-06 | Phase 2 |
| DRAFT-01 .. DRAFT-05, DISPATCH-01 | Phase 3 |
| DISPATCH-02 .. DISPATCH-03, TRACK-01 .. TRACK-03 | Phase 4 |
