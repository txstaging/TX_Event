# TX EVENTS — Backend API

Multi-tenant **event management platform** for conferences, summits, exhibitions, startup competitions, investor meetings
and workshops. This repository is the backend that powers every client of the platform:

* the **attendee mobile app** (iOS/Android, Arabic-first) and public web — discover events, buy tickets, QR badge, agenda,
  networking & AI matches, news, AI Copilot;
* the **organizer admin console** — events, agenda, speakers/sponsors, pass types & entitlements, orders & refunds, check-in
  monitoring, news editorial queue, AI & matchmaking settings, notifications, reports, roles & audit;
* the **staff scanner** (online + offline gate check-in) and the **exhibitor/partner portal**;
* the **platform admin** (creates organizations, hides/deletes events, sets AI budgets).

It was designed from the Figma prototype (**TX-EVENTS**: *04 Mobile App UI*, *05 Admin UI*) and the SRS
*"Event Management Platform — Techne Benchmark + AI v1.0"*. One shared backend is the single source of truth for identity,
tickets, access rights, content, check-in and AI (SRS §3): clients never decide admission or payment status themselves.

**Stack:** Node.js ≥ 20 · Express 4 · PostgreSQL · Sequelize 6 (migrations) · zod · JWT access + refresh tokens · pino · node:test.

---

## Quick start

Prerequisites: **Node 20+** and **PostgreSQL 14+** installed on your machine (a UTF-8 database — Arabic content!).
**Docker is not required** — it is only an optional alternative (see the end of this section).

```powershell
# 1) create the database (UTF-8) in your local PostgreSQL — password = the one you chose at install
psql -U postgres -c "CREATE DATABASE tx_events ENCODING 'UTF8' TEMPLATE template0;"

# 2) configure and run
cd backend
Copy-Item .env.example .env     # macOS/Linux: cp .env.example .env
#    edit .env → DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/tx_events
npm install
npm run db:migrate              # create the schema
npm run db:seed                 # optional demo data from the prototype
npm run dev                     # http://localhost:4000   (health: /health, readiness: /health/ready)
```
(If `psql` is not on your PATH, create the database from pgAdmin: *Databases → Create → Database*, encoding `UTF8`.
If your password contains special characters such as `@` or `#`, URL-encode them in `DATABASE_URL`, e.g. `@` → `%40`.)

Optional — no local Postgres? `docker compose up -d` starts one on `localhost:5433` (user/pass/db = `tx_events`); use
`DATABASE_URL=postgres://tx_events:tx_events@localhost:5433/tx_events`.
(The **encoding** is what matters: a database created with a legacy Windows encoding such as `WIN1252` cannot store Arabic
and the API will fail with a 500 on the first Arabic insert. Check with `SELECT pg_encoding_to_char(encoding) FROM pg_database;`.)

After seeding, sign in at `POST /v1/auth/staff/login`:

| Who | E-mail | Password |
|---|---|---|
| Platform admin | `platform.admin@txevents.example` | `ChangeMe-12345` |
| Organizer owner | `sara@txevents.example` | `Demo-Passw0rd!` |
| Event manager | `omar@txevents.example` | `Demo-Passw0rd!` |
| Finance (+ supervisor) | `lina@txevents.example` | `Demo-Passw0rd!` |
| Gate staff | `gate07@txevents.example` | `Demo-Passw0rd!` |

Attendees use e-mail OTP (`POST /v1/auth/otp/request` → `/otp/verify`); with `EXPOSE_DEV_SECRETS=true` the code is returned
in the response as `devCode`. Try `ahmed.samir@mail.example` (has a Business ticket).

```bash
TOKEN=$(curl -s localhost:4000/v1/auth/staff/login -H 'content-type: application/json' \
  -d '{"email":"sara@txevents.example","password":"Demo-Passw0rd!"}' | node -pe "JSON.parse(require('fs').readFileSync(0)).data.accessToken")
curl -s localhost:4000/v1/admin/events -H "authorization: Bearer $TOKEN"
```

## Authentication in one minute

* **Access token** — JWT, 15 minutes, sent as `Authorization: Bearer …`.
* **Refresh token** — opaque, 7 days (staff) / 30 days (attendees), **rotated on every use**; reusing an old one revokes the whole
  session (theft detection). Logout is immediate.
* Staff: e-mail + password (5 failures → 15-minute lock). Attendees: passwordless e-mail OTP.
* Roles are **per event** (owner, event manager, finance, gate staff, + extra permissions such as supervisor). A user from another
  tenant gets **404**, not 403, for an event they do not belong to.

Details, flows and curl examples: **[docs/AUTHENTICATION.md](docs/AUTHENTICATION.md)**.

## Project structure

```
backend/
├─ src/
│  ├─ app.js · server.js · routes.js     bootstrap (rarely touched)
│  ├─ config/                            all environment parsing
│  ├─ database/                          Sequelize instance, migrations/, seed.js
│  ├─ shared/                            kernel: errors, http helpers, constants & state machines, permissions,
│  │                                     middleware (auth, guard, validate, idempotency…), audit, analytics, bus, scheduler
│  └─ modules/                           ONE FOLDER PER BUSINESS AREA (auto-discovered)
│     ├─ auth  identity  platform        sign-in & tokens · organizations/team/roles · audit/analytics tables
│     ├─ events  agenda  directory       event lifecycle · sessions & booking · speakers/partners/FAQ/import
│     ├─ commerce                        passes, entitlements, forms, orders, payments, tickets, refunds, attendees
│     ├─ checkin                         scanner API, offline bundles/sync, conflicts, devices, override
│     ├─ networking  news  ai            matchmaking & meetings · News Hub · Copilot & knowledge index
│     └─ notifications  reports  audit   broadcasts & inbox · dashboard & exports · audit-log API
│        each module:  models.js · routes.js · *.service.js · *.validation.js · listeners.js? · jobs.js?
├─ tests/                                integration tests against a real PostgreSQL (≈170 tests)
├─ docs/                                 documentation (see below)
├─ scripts/                              list-routes, reset-db
├─ docker-compose.yml · .env.example · .sequelizerc
```

Rules of the house: *routes → service → models*; modules talk through **domain events** (`shared/bus.js`), not imports;
every query is scoped by `eventId`; enums and state machines live in `shared/constants.js`; what a role may do lives only in
`shared/permissions.js`. **[docs/CONVENTIONS.md](docs/CONVENTIONS.md)** is the contract for adding or changing anything.

## npm scripts

| Script | What it does |
|---|---|
| `npm run dev` | start with auto-reload |
| `npm start` | start (production) |
| `npm run db:migrate` / `db:migrate:undo` / `db:migrate:status` | migrations |
| `npm run db:migration:new -- add-something` | create a new migration file |
| `npm run db:seed` | demo data (idempotent, refuses to run in production) |
| `npm run db:reset -- --seed` | **dev only**: drop everything, migrate, seed |
| `npm run routes` | list every route (`-- --md` for Markdown) |
| **`npm run docs`** | **one command that updates every generated document** after a change to routes or validation: `docs/API_ROUTES.md`, `docs/API_REFERENCE.md`, the Postman collection + environment, `docs/api-map.html`, and the endpoint counts quoted in the READMEs. Needs no database |
| `npm run docs:api` · `docs:postman` · `docs:html` | the single steps of `npm run docs` (reference · Postman · HTML map) |
| `npm test` | run all integration tests (needs a database whose name contains `test`, see below). Includes a check that fails when the generated docs are stale |
| `npm run test:db` | the same, without exporting `DATABASE_URL`: uses the server in `.env`, creates + migrates `tx_events_test` (or `TEST_DB=…`) and runs the tests (`-- tests/10-commerce.test.js` for one file) |

## Tests

Tests hit a **real PostgreSQL** (no mocks for the database) and truncate all tables, so they refuse to run unless the database
name contains `test`:

```bash
createdb tx_events_test   # or via docker exec / psql, UTF-8
DATABASE_URL=postgres://tx_events:tx_events@localhost:5433/tx_events_test npm run db:migrate
DATABASE_URL=postgres://tx_events:tx_events@localhost:5433/tx_events_test npm test
```
PowerShell: `$env:DATABASE_URL="postgres://…/tx_events_test"; npm run db:migrate; npm test`.
Tests are named after SRS requirement/UAT ids (e.g. *UAT-02 unsigned payment callbacks issue no ticket*). `tests/90-e2e-journey.test.js`
runs the whole phase-1 journey: browse → register → pay → ticket → agenda access → gate scan → refund → denied scan.

## Documentation

| Doc | Read it to… |
|---|---|
| [docs/CHANGING_THE_PROTOTYPE.md](docs/CHANGING_THE_PROTOTYPE.md) | map **every prototype screen to its module/endpoints** and learn the recipe for a business or design change |
| [docs/CONVENTIONS.md](docs/CONVENTIONS.md) | code conventions, shared kernel, how to add endpoints/modules/permissions/states |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | layers, tenancy, concurrency-critical paths, security summary |
| [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md) | access/refresh tokens, login flows, RBAC |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | tables, state machines, migration rules |
| **[docs/MOBILE_APP.md](docs/MOBILE_APP.md)** | **mobile app (Figma v3 design): every screen → the endpoints it calls**, guest mode, booking / pay-later / refund rules |
| **[docs/api-map.html](docs/api-map.html)** | **the whole API as a web page** — open it in a browser: filter by client (web / mobile / scanner), search by path or by mobile screen id (`M-09c`), «new in v3» filter, fields and rules per endpoint (generated: `npm run docs`) |
| **[docs/API_REFERENCE.md](docs/API_REFERENCE.md)** | **complete reference of all 279 endpoints** — auth, permissions, path/query/body fields, rules and error codes (generated from the code: `npm run docs`) |
| **[docs/postman/](docs/postman/README.md)** | **Postman collection (279 requests) + environment** — import and call the API in two minutes (generated: `npm run docs`) |
| [docs/API.md](docs/API.md) · [docs/API_ROUTES.md](docs/API_ROUTES.md) | API conventions and main flows · plain route list |
| [docs/SRS_TRACEABILITY.md](docs/SRS_TRACEABILITY.md) | requirement id → implementation, and what is deferred |

## Configuration

Everything comes from environment variables (see `.env.example`, parsed only in `src/config/index.js`). Notable settings:
`DATABASE_URL`, `JWT_ACCESS_SECRET`, `PAYMENT_PROVIDER` / `PAYMENT_WEBHOOK_SECRET`, `SCAN_BUNDLE_SECRET`, `AI_PROVIDER`
(`none` = deterministic, no external calls), `MAIL_TRANSPORT`, `ENABLE_SCHEDULER`.
In production the server **refuses to start** with default/weak secrets, and dev shortcuts (`EXPOSE_DEV_SECRETS`, the mock payment
simulator) are disabled.

## Before going to production

- [ ] Generate strong, distinct secrets (`JWT_ACCESS_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `SCAN_BUNDLE_SECRET`); set `NODE_ENV=production`.
- [ ] Implement the real **payment provider** (`src/modules/commerce/payments/providers/`) — `createCheckout`, `verifyWebhook`, `refund` — and the real **e-mail / push / SMS** transports (`shared/services/mailer.js`, notifications delivery).
- [ ] Add **MFA** for owners/finance/supervisors (SRS §10.1) and Apple/Google sign-in if wanted (`auth.service.js`).
- [ ] TLS termination, `trust proxy`, CORS origins, database backups/RPO, secrets manager, log shipping/metrics.
- [ ] Run load tests against SRS §11 targets; review jurisdiction/data-residency (Egypt/KSA/UAE) decisions (DEC-08/DEC-10).
- [ ] Decide the open items of the SRS decision log (§15); several map to a single setting (see *Changing the prototype*).
- [ ] The in-process scheduler is fine for one or a few instances; move jobs to a queue if volumes require it.

## Status

All SRS **P0** modules are implemented and covered by integration tests; selected P1 items were built early (seat booking).
Deferred items (promo codes, lead scanning, learning-to-rank, RSS ingestion, badge printing, real vendors…) are listed with reasons in
[docs/SRS_TRACEABILITY.md](docs/SRS_TRACEABILITY.md).
