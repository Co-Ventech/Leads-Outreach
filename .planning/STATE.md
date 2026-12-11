---
milestone: v1.0
name: Full Platform Foundation & End-to-End Outreach Pipeline
status: complete
---

# Project State

## Current Position
Phase: 4 of 4 (Outbound Queue, Warm-Up Throttler, 1x1 Pixel & Node.js SMTP/IMAP Daemon)
Plan: Milestone v1.0 complete and verified
Status: All 4 phases implemented and tested

## Key Decisions Locked
- Plain JavaScript (`.js` / `.jsx`) across Worker, Mail Daemon, and React Frontend
- Cloudflare Workers (Hono) + Cloudflare D1 (SQLite) + Prisma ORM
- Standalone Node.js `nodemailer` + `imapflow` daemon bridged via Bearer `INTERNAL_WORKER_KEY`
- Skip duplicate companies on normalized root domain or exact company name
- `N` contact persona slots per company (`Slot 1..N`), independent drafting per slot
- Single Gemini call generates full 4-step (`INITIAL`, `FU_7D`, `FU_14D`, `FU_21D`) × 3-channel (`EMAIL`, `LINKEDIN`, `SMS`) sequence
- Strictly manual pipeline stage transitions & explicit cycle increments
