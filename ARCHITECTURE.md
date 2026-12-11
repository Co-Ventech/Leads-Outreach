# Architecture

This repository uses an adapted MVC layout.

## Models
- `worker/src/models/` — domain data access and safe serialization
- `worker/src/db/client.js` — D1/SQLite adapter and hydration helpers
- `worker/prisma/schema.prisma` + `worker/migrations/` — persisted schema

## Controllers
- `worker/src/controllers/` — request orchestration and business rules
- Auth and Settings are split into controllers to keep route files thin.
- Other domain route modules currently act as both router and controller and can
  be migrated into the same controller structure incrementally.

## Routes
- `worker/src/routes/` — HTTP route definitions and middleware boundaries
- `worker/src/index.js` mounts the route modules.

## Views
- `frontend/src/components/` — React views and workspace screens
- `frontend/src/lib/api.js` — frontend API service boundary

## Services
- `worker/src/utils/` — Gemini, normalization, warm-up, and pixel services
- `mail-daemon/src/` — standalone SMTP/IMAP daemon and config service

## Configuration
- `.env` / `.env.example` at the repository root are the single local
  configuration source for the Worker, mail daemon, and Vite frontend.
