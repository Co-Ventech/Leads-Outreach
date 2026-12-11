# Co-Ventech B2B Lead Enrichment, Multi-Channel Drafting & Pipeline System — Implementation Plan

## 1. System Overview & Core Product Principles
Build a high-UX, human-in-the-loop B2B outreach and pipeline management web application for Co-Ventech. The platform ingests multi-format lead trackers (CSV, XLSX, JSON, DOCX), normalizes canonical and rare tracker fields, enforces a **2-contact-persona-per-company** data model, validates contact channels before generating tailored **Email**, **LinkedIn**, and **SMS/WhatsApp** drafts via the **Gemini API**, tracks outbound email opens via a `1x1` tracking pixel, syncs inbound email replies via **IMAP**, and manages leads across a 5-stage pipeline (`New Leads`, `Targeted Leads`, `Follow-Up`, `Closed`, `PIP`).

### Non-Negotiable Behavioral Guardrails
1. **Zero Auto-Send:** Every AI-generated initial message and follow-up must save in an explicit `DRAFT` state. Messages are dispatched *only* after manual human review and an explicit send action.
2. **Multi-Persona Per Company (`Slot 1`, `Slot 2`, `Slot 3+`):** Every company record maintains `Slot 1: Pain Owner`, `Slot 2: Economic Buyer / Decision Maker`, and supports `Slot 3+` additional contacts (`persona_slot >= 1`), each with independent channel details and separate, role-tailored message drafts.
3. **Personal Number Guard for SMS:** SMS/WhatsApp drafts must **only** be generated when a personal/direct mobile number is present for that contact persona. Company main/switchboard numbers are stored on the company profile for manual calling and **must never** trigger SMS draft generation.
4. **No Data Left Behind:** Rare or tracker-specific columns (`Arabic`, `Coverage`, `Why`, `Signal`, `Angle`, `lsaConfidence`, `manualSeverity`, `volume`, `score`, `Runs`) must be preserved in a `custom_context` JSON store, displayed in the UI, and injected into Gemini API prompts.
5. **Skip Duplicate Companies & Manual Stage Transitions:** Duplicate companies matched by normalized root domain or exact company name are skipped during import; pipeline stages (`NEW_LEADS`, `TARGETED`, `FOLLOW_UP`, `CLOSED`, `PIP`) transition manually, and `current_cycle` increments only on explicit user action.

---

## 2. Recommended Tech Stack

# Technology Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React.js, JavaScript, Tailwind CSS, shadcn/ui, Vite | High-speed board/list pipeline views, slide-over thread/draft modals, inline editing, and region filtering. |
| **Client File Parsing** | SheetJS (`xlsx`), PapaParse, `mammoth` | Parse `.csv`, multi-sheet `.xlsx`/`.xls`, `.json`, and `.docx` files with schema mapping preview. |
| **Backend & API** | Hono, JavaScript, Cloudflare Workers | Lightweight REST API, authentication middleware, request validation, business logic, and serverless deployment on Cloudflare Workers. |
| **Database & ORM** | Cloudflare D1 (SQLite), Prisma ORM | Relational storage (`companies`, `contacts`, `messages`, `message_events`), database schema management, migrations, and structured queries through Prisma Client. |
| **Background Jobs** | Cloudflare Queues, Cron Triggers | Asynchronous email dispatch, scheduled tasks, retry handling, daily inbox warm-up throttling, and background processing. |
| **Email & IMAP Worker** | Node.js Background Service (`nodemailer`, `imapflow`) | Outbound SMTP dispatch with `1x1` tracking pixel injection, continuous IMAP `INBOX` monitoring (`IDLE` + 3-minute fallback), and incoming reply synchronization. |
| **AI Drafting & Extraction** | Google Gemini API (`gemini-flash-lite-latest` / `gemini-flash-latest` with Structured Outputs) | Strict JSON-schema generation for role-specific Email, LinkedIn, and SMS drafts; structured lead extraction from unstructured `.docx` files. |

**Implementation Note:** Prisma supports Cloudflare D1 through its SQLite adapter and Cloudflare Workers integration. Verify the current Prisma adapter and deployment requirements before implementation.

Documentation: https://www.prisma.io/docs/orm/overview/databases/cloudflare-d1
---

## 3. Database Schema (Cloudflare D1 / SQLite via Prisma)

```sql
-- 1. Companies (Parent Entity)
CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  website TEXT, -- Normalized root domain for skip-duplicate checks
  sector TEXT NOT NULL,
  sub_sector TEXT,
  location_raw TEXT,
  region_bucket TEXT NOT NULL DEFAULT 'UNCLASSIFIED', -- 'UAE' | 'KSA' | 'MENA_OTHER' | 'US' | 'PAKISTAN' | 'UNCLASSIFIED'
  company_phone TEXT, -- Main switchboard / HQ line (Excluded from SMS generation)
  tier TEXT,
  signal_or_why TEXT,
  angle TEXT,
  arabic_name TEXT,
  custom_context TEXT NOT NULL DEFAULT '{}', -- JSON string: Coverage, manualSeverity, lsaConfidence, volume, score, Runs
  pipeline_stage TEXT NOT NULL DEFAULT 'NEW_LEADS', -- 'NEW_LEADS' | 'TARGETED' | 'FOLLOW_UP' | 'CLOSED' | 'PIP'
  current_cycle INTEGER NOT NULL DEFAULT 1,
  pip_note TEXT,
  closed_outcome TEXT, -- 'MEETING_BOOKED' | 'CLOSED_MANUAL'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Contacts (Multi-Persona per Company: Slot 1 = Pain Owner, Slot 2 = Decision Maker, Slot 3+ = Additional)
CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  persona_slot INTEGER NOT NULL CHECK (persona_slot >= 1),
  persona_label TEXT,
  full_name TEXT,
  role_title TEXT,
  email TEXT,
  linkedin_url TEXT,
  personal_phone TEXT, -- Direct mobile only (Required for SMS generation)
  has_email INTEGER NOT NULL DEFAULT 0,
  has_linkedin INTEGER NOT NULL DEFAULT 0,
  has_personal_phone INTEGER NOT NULL DEFAULT 0,
  UNIQUE (company_id, persona_slot)
);

-- 3. Messages & Threads (Cycle-Aware Drafts, Queued Warm-up, Sent Outbound & IMAP Inbound Replies)
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'LINKEDIN', 'SMS')),
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  step TEXT NOT NULL CHECK (step IN ('INITIAL', 'FU_7D', 'FU_14D', 'FU_21D', 'CUSTOM', 'REPLY')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'QUEUED', 'SENT', 'OPENED', 'REPLIED', 'SKIPPED_MISSING_DATA')),
  subject TEXT,
  body TEXT NOT NULL,
  secondary_body TEXT, -- For LinkedIn post-accept DM
  custom_prompt_used TEXT,
  smtp_message_id TEXT UNIQUE, -- Used to match IMAP In-Reply-To / References headers
  scheduled_send_at TEXT, -- Assigned by warm-up throttler
  open_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at TEXT,
  sent_at TEXT,
  replied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Pixel & IMAP Tracking Events
CREATE TABLE message_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('OPENED', 'APPLE_PROXY_PREFETCH', 'REPLIED')),
  ip_address TEXT,
  user_agent TEXT,
  raw_payload TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. Application Settings (Warm-up caps, Gemini model, internal daemon config)
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```