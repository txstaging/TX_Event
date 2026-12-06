# Where the design asks for more than the backend offers

The console runs on the real API. These are the places where a screen in the Figma design shows something the backend
cannot provide yet. In each case the UI hides the control or shows a read-only/disabled state — it never invents data.
Build the backend piece, then switch the UI element back on (search the code for `GAP:` or the feature named below).

## Needs a new backend endpoint or field
| Screen | Missing in the backend |
|---|---|
| Dashboard (DB-01) | AI Copilot / Matchmaking on-off flags in the dashboard payload · offline devices, queued scans and conflicts counts · Declined / Cancelled meeting counts · all-time purchases total |
| Reports (RP-01/02) | xlsx and pdf exports (only CSV) · report tabs Overview / Funnel / Sources / Days are decorative (single report payload) |
| Events (EV-0x), Settings (ST-01) | image/logo upload endpoint · support e-mail, country and data-retention fields on the organization · legal defaults on the event |
| Platform (PA-0x) | reason stored when an event is hidden · resend-invite for an organizer (UI offers Disable/Enable instead) |
| Team (US-0x) | "create account" sends an invite (no password is set by the admin, the dialog asks for the full name instead) · Platform-admin column in the roles matrix |
| Agenda (AG-0x) | link between rooms and tracks (grid headers show only the room) · sessions import/export · author names (only `createdBy` id) |
| Speakers / exhibitors (SP, EX) | photo/logo upload · partner contact e-mail · "Categories & booths" management (booths exist only as a partner field) · speaker/partner export and preview |
| Attendees (AT-0x) | meetings in the attendee payload (Meetings tab shows an empty state) |
| Passes / orders (TK-0x) | invoice PDF · pass export and preview · `GET pass` does not return its entitlement rules (matrix save replaces the whole rule set) · pass venue/workshop fields |
| Refunds (TK-07) | gateway confirmation is completed by the payment webhook (shown read-only) |
| Check-in (CI-0x) | assigning a *session* to a device from the UI (API supports `sessionId`) · revoke/delete device |
| Notifications (NT-0x) | audience filters by registration status, language, checked-in state · `kind` and text search on the list (applied client-side) |
| News (NH-0x) | delete/discard endpoint · queue export · category list (fixed in the UI) |
| AI (AIC-0x) | reason text on a budget-change request (backend stores only the cap) · an AI budget cap is not set in the seed, so the usage bar is empty |

## Behaviour worth knowing
* **Refund approval is owner-only** on the backend (`refunds.approve`): finance + supervisor can request but not approve.
* The seeded registration form has unpublished changes and empty consent purposes, so *Publish* is blocked until each purpose text is filled in (the design's "purpose missing" rule).
* News publishing runs submit → approve → publish; urgent/alert items additionally need the `news.alert` permission.
* The AI provider is `none` (deterministic) by default, so AI draft assist and Copilot answers are rule-based until a provider is configured on the backend.
