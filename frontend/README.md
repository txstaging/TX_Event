# TX EVENTS — Admin console (frontend)

The organizer/admin web app of the TX EVENTS platform, implemented from the Figma file **TX-EVENTS → 05 — Admin UI (Hi-fi)**
(dashboard, events, agenda, speakers & exhibitors, registration, passes & orders, check-in, news, notifications, AI Copilot &
matchmaking, reports, team/roles/audit, settings, sign-in and platform-admin screens — 59 routes).
It talks to the REST API in [`../backend`](../backend/README.md).

**Stack:** Next.js 15 (App Router) · React 19 · CSS Modules + design tokens · no UI framework (the design system is in `src/components/ui`).
Responsive from 360 px to wide desktop (the sidebar becomes a drawer under 1024 px, tables become cards under 640 px) and RTL-ready.

## Quick start (with the real backend)

1. **Backend** — follow [`../backend/README.md`](../backend/README.md): PostgreSQL (UTF-8 database), then
   `npm install`, `npm run db:migrate`, `npm run db:seed`, `npm run dev` → http://localhost:4000
2. **Frontend**
   ```bash
   cd frontend
   npm install
   npm run dev          # http://localhost:5173
   ```
3. Open http://localhost:5173 and sign in with a seeded account (password `Demo-Passw0rd!`):

   | Account | Role |
   |---|---|
   | `sara@txevents.example` | organizer owner (everything) |
   | `omar@txevents.example` | event manager |
   | `lina@txevents.example` | finance (+ supervisor) |
   | `gate07@txevents.example` | gate staff (most screens show "No access") |
   | `platform.admin@txevents.example` / `ChangeMe-12345` | platform admin (organizations & all events) |

The browser calls `/v1/*` on the frontend's own origin and Next forwards it to `BACKEND_URL` (default `http://localhost:4000`,
see `.env.example`), so there is no CORS setup. Sessions use the backend's access + refresh tokens (refreshed automatically;
*Sign out* in the top-right menu revokes the session). What a user may do is decided by the backend role; screens a role cannot
use show a "No access" state.

**No backend at hand?** `cp .env.example .env.local` (PowerShell: `Copy-Item`) and set `NEXT_PUBLIC_DATA_SOURCE=mock`: every
screen then runs on built-in demo data and needs no sign-in.

Where the design shows something the backend cannot provide yet, the control is hidden or disabled — see
**[docs/BACKEND_GAPS.md](docs/BACKEND_GAPS.md)**.

| Script | What |
|---|---|
| `npm run dev` | dev server with hot reload (port 5173) |
| `npm run build` / `npm start` | production build / serve it (port 5173) |
| `npm run preview` | serve the production build on port 4173 (used by the QA scripts) |
| `node scripts/shot.mjs /dashboard --widths 1440,390 --login "sara@txevents.example:Demo-Passw0rd!" --base http://localhost:4173` | signs in through the backend, screenshots routes and reports horizontal overflow, console errors and failed API calls (needs Chrome/Edge) |
| `node scripts/login-check.mjs --base http://localhost:4173` | end-to-end check of sign-in, wrong password and sign-out |

## How it is organised

```
src/
├─ app/        Next.js App Router: (admin)/<route>/page.jsx = console screens inside the sidebar layout (behind the sign-in gate),
│              (bare)/login/… = full-screen sign-in flow · nav.js (sidebar model) · session.jsx · providers.jsx
├─ components/ ui/ (design system) · layout/ (shell, sidebar, top bar, auth gate, page header) · charts/
├─ features/   one folder per business area, mirroring the backend modules:
│              dashboard · events · agenda · directory · attendees · commerce · checkin · news · notifications · ai · reports · admin · auth · platform
│              each: pages + api.js (calls the backend and adapts its data to the screens) + mock.js (demo data)
├─ lib/        api.js (http client with token refresh), router.jsx, session helpers, adapters (txAdapt, tz, datetime, formErrors), hooks, format
└─ styles/     tokens.css (Figma variables) · base.css
public/        icons/*.svg (used by <Icon name="…"/>), brand/ logos
```
A route file is a one-liner that re-exports the screen from its feature (`export { default } from '@/features/events/EventsListPage'`),
so screens stay in feature folders and the URL structure is the folder structure.

Read **[docs/CONVENTIONS.md](docs/CONVENTIONS.md)** before changing anything: folder rules, route list, data layer, the
responsive/RTL/accessibility rules and the recipes (add a screen, add an icon, change a colour token).

## Where is screen X?

Screen ids from the prototype (`EV-01`, `TK-04`, `CI-02`…) are used in component comments; the same ids are mapped to backend
endpoints in [`../backend/docs/CHANGING_THE_PROTOTYPE.md`](../backend/docs/CHANGING_THE_PROTOTYPE.md).
