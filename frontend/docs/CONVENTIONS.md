# Frontend conventions (read this before adding or changing a screen)

Next.js 15 (App Router) + React 19, plain CSS Modules driven by design tokens. JavaScript (JSX). No UI framework: the design
system lives in `src/components/ui` and mirrors the Figma file *TX-EVENTS → 05 — Admin UI (Hi-fi)*.

## Folder structure

```
src/
├─ app/            Next.js routes: (admin)/<url>/page.jsx (inside the console layout), (bare)/login/… (full screen),
│                  layout.jsx, nav.js (sidebar model), session.jsx (user + current event), providers.jsx
├─ components/
│  ├─ ui/          design-system primitives — Button, Card, Badge, DataTable, Field/Input/Select, Modal, Tabs, Toast…
│  ├─ layout/      AppShell, Sidebar, Topbar, PageHeader
│  └─ charts/      LineChart, BarChart, Donut (pure SVG, responsive)
├─ features/<feature>/      ONE FOLDER PER BUSINESS AREA — mirrors the backend modules
│  ├─ api.js                data access (mock now, real endpoint ready — see "Data")
│  ├─ mock.js               demo data (copy taken from the Figma frames)
│  ├─ <Name>Page.jsx + .module.css      screens
│  └─ components/           pieces used only by this feature
├─ lib/            api.js (http + mock switch), router.jsx (Link, useNavigate, useParams… — import routing helpers from here), hooks.js (useAsync, useMediaQuery…), format.js, cn.js
├─ styles/         tokens.css (colours/radii/spacing from Figma variables), base.css (reset + layout helpers)
public/            icons/*.svg (served as /icons/<name>.svg, used by <Icon name="…"/>), brand/ logos
```

Rules of the house
1. **Feature folders are self-contained.** A feature never imports another feature's files. Shared things move to `components/` or `lib/`.
2. **Reuse before you create.** Use `@/components/ui` (`Button, Card, Badge, DataTable, Field, Input, Select, Textarea, Checkbox, Radio, Toggle, Tabs, Segmented, Modal, ConfirmDialog, Banner, ProgressBar, EmptyState, Skeleton, StatCard, Pagination, SearchInput, Avatar, Icon, useToast`), `@/components/layout` (`PageHeader`) and `@/components/charts`. If a pattern is needed by 2+ screens and missing, add a NEW file in `components/ui` (or `components/…`) and append one export line to its `index.js`. Do not restyle existing primitives for one screen — add a prop or a feature-level class.
3. **Colours, radii, fonts only from tokens** (`var(--navy-900)`, `var(--radius-lg)`…, `tokens.css`). No hard-coded hex in feature CSS except chart/series colours that are data accents.
4. **Responsive by default.** Desktop design is 1440px. Everything must work from 360px to 1920px with no horizontal page scroll: use the grid helpers in `base.css` (`grid-kpi`, `grid-2`, `grid-3`, `grid-main-side`, `grid-auto`, `stack`, `row`), `DataTable` (scrolls inside its card, becomes cards under 640px), wrapping flex rows (`flex-wrap`), `min-width: 0` on flex/grid children. Wide editors (agenda grid, entitlement matrix, roles matrix) scroll **inside** their card (`overflow-x: auto`) with a sticky first column — never the page.
5. **RTL-ready:** use logical CSS properties (`margin-inline-start`, `inset-inline-end`, `padding-inline`) instead of left/right.
6. **Accessibility:** real `<button>`/`<a>`/`<label>`; icon-only buttons have `aria-label`; form fields go through `<Field>`; errors use `error` prop (red text + `aria-invalid`); dialogs use `Modal`/`ConfirmDialog`.
7. **Page anatomy:** `<PageHeader title subtitle breadcrumb actions/>` then content. Loading → `Skeleton`/`DataTable loading`; empty → `EmptyState`; failure → `EmptyState tone="error"` with a retry; no permission → `EmptyState icon="shield"`.
8. **Validation screens** (the Figma frames named “validation”) show the error state exactly as drawn: use `Field error="…"`, a `Banner tone="error"` summary, and real client-side validation so the error appears when the rule is broken (not only as a static picture).
9. **Dialogs** (`DLG · …` frames) are components opened from their screen (`Modal`/`ConfirmDialog`), not routes. Success confirmations use `useToast()` (`HF toasts` frame).
10. File size: a page file stays readable (< ~300 lines). Extract feature components into `features/<f>/components/`.

## Routes (the contract — keep these paths so links between features work)

| Feature | Paths |
|---|---|
| dashboard | `/dashboard` |
| events | `/events`, `/events/new`, `/events/:eventId`, `/events/:eventId/edit` |
| agenda | `/agenda` (grid), `/agenda/sessions`, `/agenda/sessions/new`, `/agenda/sessions/:sessionId`, `/agenda/setup` (tracks, rooms, types) |
| directory | `/speakers`, `/speakers/new`, `/speakers/:speakerId`, `/exhibitors`, `/exhibitors/new`, `/exhibitors/:partnerId`, `/import` |
| attendees | `/attendees`, `/attendees/:attendeeId`, `/registration/forms`, `/registration/forms/:formId` |
| commerce | `/passes`, `/passes/new`, `/passes/:passTypeId`, `/orders`, `/orders/:orderId`, `/refunds` |
| checkin | `/check-in`, `/check-in/scans`, `/check-in/devices`, `/check-in/sync` |
| news | `/news`, `/news/new`, `/news/:newsId`, `/news/:newsId/versions` |
| notifications | `/notifications`, `/notifications/new`, `/notifications/:notificationId` |
| ai | `/ai/copilot`, `/ai/copilot/sources`, `/ai/copilot/faq`, `/ai/copilot/fallback`, `/ai/copilot/diagnostics`, `/ai/matchmaking`, `/ai/matchmaking/weights`, `/ai/matchmaking/analytics` |
| reports | `/reports`, `/reports/registrations` |
| admin (team/roles/audit/settings) | `/team`, `/roles`, `/audit`, `/settings` |
| auth (bare, no sidebar) | `/login`, `/login/reset`, `/login/first`, `/login/disabled`, `/login/choose` |
| platform | `/platform/organizations`, `/platform/events` |

The sidebar (`app/nav.js`) already links to the first path of each row. Add sub-paths there only if the design needs a new top-level item.

## Data

Screens never call `fetch`. Each feature has `api.js`:

```js
import { http, source } from '@/lib/api';
import { eventsMock } from './mock';
export const eventsApi = {
  list: source({ mock: eventsMock, api: (params) => http('/admin/events', { query: params }) }),
};
```

`NEXT_PUBLIC_DATA_SOURCE=api` (default) calls the backend (`../backend/docs/API_REFERENCE.md` lists every endpoint; `next.config.mjs` forwards `/v1` to `BACKEND_URL`).
Use `http`, `httpList`, `request`, `adminPath()` and `newIdempotencyKey()` from `lib/api.js`; token refresh and the sign-in redirect are handled there.
The feature's `api.js` is also the **adapter**: it translates backend shapes (lowercase enums, minor-unit money, UTC times, `{en,ar}` text) into what the screens display and back into request bodies; backend `422` details become field errors (`lib/formErrors.js`).
`NEXT_PUBLIC_DATA_SOURCE=mock` resolves to the demo data in `mock.js` with a short delay (so loading states are visible) and skips sign-in.
Things the backend cannot provide yet are listed in `docs/BACKEND_GAPS.md`; mark new ones in code with `// GAP:`.
Mutations (create/update/delete/publish…) also go through `api.js` and may update in-memory mock state so the UI behaves.
In screens: `const { data, loading, error, reload } = useAsync(() => eventsApi.list(), [])`.
Money is integer minor units (`formatMoney`), times are UTC strings; texts bilingual objects `{ en, ar }` when the API says so.

## Adding things

* **A screen:** build it as `features/<f>/XPage.jsx` (+ `.module.css`, data in `api.js`/`mock.js`), then expose it with a one-line route file: `src/app/(admin)/<url>/page.jsx` containing `'use client';` + `export { default } from '@/features/<f>/XPage';` (dynamic segments are folders like `[eventId]`; full-screen pages go under `(bare)`).
* **An icon:** drop `name.svg` into `public/icons` (it becomes `<Icon name="name"/>`, recoloured by `currentColor`).
* **A design token change:** edit `styles/tokens.css` only.
* **QA:** `npm run build && npm run preview`, then `node scripts/shot.mjs /events --widths 1440,768,390` (screenshots + horizontal-overflow check).

## Next.js notes
* Screens are **client components** (they use state/effects): every `.jsx` under `components/` and `features/` starts with `'use client'`. Keep that line on new files.
* Code that touches `window`/`document` goes in effects or event handlers (pages are also rendered on the server); portals need a mounted check (see `Toast.jsx`).
* Import routing helpers (`Link`, `NavLink`, `useNavigate`, `useParams`, `useSearchParams`, `useLocation`) from `@/lib/router`. `useSearchParams` makes a page render in the browser only — keep it to the few screens that really read the query string.
* Environment: `NEXT_PUBLIC_*` variables are readable in the browser; `BACKEND_URL` is server-side only.
