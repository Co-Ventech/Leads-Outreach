# Co-Ventech B2B Lead Enrichment, Multi-Channel Drafting & Pipeline System

## What This Is
A high-UX, human-in-the-loop B2B outreach and pipeline management platform for Co-Ventech. It ingests multi-format lead trackers (`.csv`, `.xlsx`, `.json`, `.docx`), preserves rare tracker columns in `custom_context`, supports `N`-persona contacts per company (`Slot 1: Pain Owner`, `Slot 2: Decision Maker`, `Slot 3+`), generates full 4-step (`INITIAL`, `FU_7D`, `FU_14D`, `FU_21D`) × 3-channel (`EMAIL`, `LINKEDIN`, `SMS`) outreach sequences via Google Gemini Structured Outputs, manages leads across a 5-stage pipeline (`NEW_LEADS`, `TARGETED`, `FOLLOW_UP`, `CLOSED`, `PIP`), dispatches approved emails with warm-up throttling and `1x1` pixel open tracking, and syncs inbound replies via IMAP.

## Core Value
100% human-in-the-loop accuracy and zero accidental sends: AI drafts every step and channel with rich company context while strictly blocking SMS without a personal mobile number and saving every generated message in `DRAFT` state until manually approved.

## Current Milestone: v1.0 — Full Platform Foundation & End-to-End Outreach Pipeline
**Goal:** Deliver all 6 core subsystems across 4 sequential phases using plain JavaScript (`.js`/`.jsx`), Cloudflare Workers (Hono + D1 + Prisma), a Node.js SMTP/IMAP daemon (`nodemailer` + `imapflow`), and a React + Vite + Tailwind UI.

## Key Architectural Decisions (Locked)
- **Backend & DB:** Cloudflare Workers (Hono, plain JS) + Cloudflare D1 (SQLite) + Prisma ORM (`@prisma/adapter-d1` + local SQLite compatibility).
- **Mail Daemon:** Standalone Node.js service (`nodemailer`, `imapflow`) communicating with the Worker via `Authorization: Bearer <INTERNAL_WORKER_KEY>`.
- **Language:** Strictly plain JavaScript (`.js` / `.jsx`).
- **Deduplication:** Skip duplicate companies on normalized root domain or exact case-insensitive `company_name`.
- **Contacts:** `N` contact slots per company (`persona_slot = 1, 2, 3...`); every slot can generate independent Email/LinkedIn/SMS drafts.
- **Drafting:** Single Gemini API call generates all 4 steps × 3 channels; missing channels save as `SKIPPED_MISSING_DATA`; SMS strictly requires `personal_phone` (never `company_phone`).
- **Pipeline:** Strictly manual stage transitions (`NEW_LEADS`, `TARGETED`, `FOLLOW_UP`, `CLOSED`, `PIP`); `current_cycle` increments only via explicit "Start New Cycle" action.
- **Throttling & Tracking:** Configurable daily email send cap + 60–120s jitter; `1x1` pixel classifies `<5s` or Apple proxy UAs as `APPLE_PROXY_PREFETCH` without inflating `open_count`.

## Evolution
This document evolves at phase transitions and milestone boundaries.
