# Milestone v1.0 Roadmap — Co-Ventech Leads Tracker

## Phase 1: Foundation, D1 Schema & Multi-Format Ingestion
- **Goal:** Establish plain JS monorepo (`worker/`, `mail-daemon/`, `frontend/`), Cloudflare D1 SQLite schema & Prisma setup, auth/settings API, and multi-format lead ingestion (`.csv`, `.xlsx`, `.json`, `.docx`) with root-domain skip-duplicate detection, `custom_context` packing, region classification, and `N`-persona contact mapping.
- **Requirements:** `INGEST-01`, `INGEST-02`, `INGEST-03`, `INGEST-04`, `INGEST-05`
- **Success Criteria:**
  1. D1 migrations (`companies`, `contacts`, `messages`, `message_events`, `app_settings`) initialize cleanly.
  2. Preview + Commit endpoints skip existing normalized root domains / exact company names and map `Slot 1..N` contacts without copying `company_phone` into `personal_phone`.
  3. Rare tracker fields (`Arabic`, `Coverage`, `Why`, `Signal`, `Angle`, `lsaConfidence`, `manualSeverity`, `volume`, `score`, `Runs`) persist in `custom_context`.

## Phase 2: 5-Stage Pipeline Workspace & Multi-Persona Lead UI
- **Goal:** Build the React + Vite + Tailwind UI with Kanban Board & High-Density Table toggle, Region/Sector/Tier/Search filters, manual stage transitions (`PIP` note & `CLOSED` outcome prompts), explicit "Start New Cycle", Slide-Over Company Drawer, Import Wizard Modal, and Settings Modal.
- **Requirements:** `PIPE-01`, `PIPE-02`, `PIPE-03`, `PIPE-04`, `PIPE-05`, `PIPE-06`
- **Success Criteria:**
  1. Users can import `.csv`, `.xlsx`, `.json`, `.docx` via the Import Wizard with schema mapping and duplicate preview.
  2. Users can filter, drag/move companies manually across all 5 stages, increment `current_cycle`, and edit `1..N` contacts.

## Phase 3: Gemini Full-Sequence Multi-Channel Draft Engine
- **Goal:** Implement single-call 4-step (`INITIAL`, `FU_7D`, `FU_14D`, `FU_21D`) × 3-channel (`EMAIL`, `LINKEDIN`, `SMS`) Gemini Structured Outputs generation, Zero Auto-Send (`DRAFT`), Personal Phone Guard (`SKIPPED_MISSING_DATA`), draft editor/regenerator, and assisted LinkedIn/WhatsApp dispatch.
- **Requirements:** `DRAFT-01`, `DRAFT-02`, `DRAFT-03`, `DRAFT-04`, `DRAFT-05`, `DISPATCH-01`
- **Success Criteria:**
  1. Generating a sequence creates 12 cycle-scoped step-channel records in `DRAFT` (or `SKIPPED_MISSING_DATA` when channel data is missing).
  2. `SMS` is strictly skipped if `personal_phone` is absent, even when `company_phone` is populated.
  3. Assisted LinkedIn and WhatsApp (`wa.me`) copy/open + "Mark as Sent" flows work cleanly.

## Phase 4: Outbound Queue, Warm-Up Throttler, 1x1 Pixel & Node.js SMTP/IMAP Daemon
- **Goal:** Implement daily warm-up cap & staggered jitter scheduler, `1x1` tracking pixel endpoint with Apple Proxy Prefetch filtering, and the standalone Node.js `nodemailer` + `imapflow` service communicating with the Worker via `INTERNAL_WORKER_KEY`.
- **Requirements:** `DISPATCH-02`, `DISPATCH-03`, `TRACK-01`, `TRACK-02`, `TRACK-03`
- **Success Criteria:**
  1. Approving an Email queues it with a valid `scheduled_send_at` adhering to daily limits and 60–120s jitter.
  2. Pixel hits within `<5s` or from Apple Proxy UAs log `APPLE_PROXY_PREFETCH` without incrementing `open_count`; real hits log `OPENED` and increment `open_count`.
  3. Node.js daemon injects tracking pixels, records `smtp_message_id`, and syncs IMAP replies matched by `In-Reply-To`/`References` back to `REPLIED` messages.
