# Pharmy — Frontend Architecture & Product Blueprint

**Stack target:** React 18 + TypeScript + Vite
**Backend:** FastAPI (beta-ready, Phase 16). All endpoints below are extracted from the live API surface.
**Status:** Production-ready blueprint. No frontend implementation exists yet.

---

## 0. Executive Summary

Pharmy is a marketplace that connects **patients** who hold a prescription photo with **pharmacists** who can fulfil it. The core loop is intentionally simple and privacy-preserving:

1. A **patient** uploads a photo of a prescription and posts a time-boxed *request* (TTL, extendable once by 24h).
2. **Approved pharmacists** browse an anonymous feed and respond **YES / NO** (no patient identity is ever exposed to pharmacists; no pharmacist identity is exposed to patients).
3. The **patient** sees aggregated responses and accepts one → the request becomes `fulfilled`.
4. Unaccepted requests auto-`expire`; notifications fire at every meaningful transition.
5. **Admins** approve pharmacist registrations, moderate users, watch audit logs, and toggle maintenance mode.

This document defines the complete frontend: roles, sitemap, screen inventory, wireframe descriptions, navigation, authentication/onboarding/notification/lifecycle flows, responsive strategy, state & API architecture, folder structure, component system, accessibility, and an implementation roadmap.

---

## 1. User Roles

| Role | `role` value | Allowed `status` | Primary goal |
|------|--------------|------------------|--------------|
| **Patient** | `patient` | `active` | Post a prescription photo, receive pharmacist responses, accept one to fulfil. |
| **Pharmacist** | `pharmacist` | `pending` → `approved` / `rejected` (or `suspended`) | Browse the anonymous active feed, respond YES/NO, track history. Must be admin-approved before write access. |
| **Admin** | `admin` | `active` | Approve pharmacists, moderate users, monitor platform health via dashboard/audit logs, control maintenance mode. |

**Identity rules enforced by the backend (frontend must mirror in UX, never in security):**
- Pharmacists **never** see patient identity, `patient_id`, or raw `image_path`. They see `MedicationRequestPublicItem` (id, description, status, expires_at, extension_count, accepted_response_id, created_at).
- Patients **never** see pharmacist identity. Responses are `PatientResponseItem` (id, response_status, created_at).
- Images are served per-request via a signed/authenticated endpoint (`GET /requests/{id}/image`), not a public path.

---

## 2. Backend API Surface (source of truth)

All endpoints below are the contract the frontend integrates against. Base path `/`; JWT bearer token in `Authorization`.

### Auth
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| POST | `/auth/register` | public | Register patient or (simple) pharmacist. JSON `{name,email,password,role}`. |
| POST | `/auth/register/pharmacist` | public | Register pharmacist with proof document. **multipart/form-data**. Creates `pending` user + profile. |
| POST | `/auth/login` | public | `{email,password}` → `{access_token, token_type:"bearer"}`. |
| POST | `/auth/login/oauth` | public | OAuth2 form variant (Swagger). Hidden from schema. |
| POST | `/auth/logout-all` | any auth | Bumps `token_version`; invalidates all outstanding tokens. |

### Medication requests (`/requests`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| POST | `/requests` | patient (write) | Create request. **multipart**: `image` + `description`. |
| GET | `/requests` | approved pharmacist | Paginated feed (`page`, `page_size`). Anonymous items + signed `image_url`. |
| GET | `/requests/me` | patient | My active requests (full detail). |
| GET | `/requests/active` | approved pharmacist | Active list (privacy-safe). |
| GET | `/requests/search` | approved pharmacist | Search/filter: `search`, `status`, `created_after`, `created_before`, `limit`, `offset`. |
| GET | `/requests/history` | patient | Fulfilled/expired/cancelled, newest first. |
| GET | `/requests/{id}` | patient (owner) | Full detail of one request. |
| POST | `/requests/{id}/fulfill` | patient (write) | `{response_id}` → fulfil by accepting a response. |
| POST | `/requests/{id}/extend` | patient (write) | Extend TTL by 24h (once). Revives expired. |
| POST | `/requests/{id}/responses` | pharmacist (write) | `{response_status:"YES"|"NO"}`. |
| GET | `/requests/{id}/image` | patient(owner) or approved pharmacist | Serves the prescription image (FileResponse). |

### My requests (`/my-requests`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/my-requests/{id}/responses` | patient | Aggregated responses for one of my requests (privacy-safe, no pharmacist id). |

### Pharmacy responses (`/responses`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/responses/history` | approved pharmacist | Requests I responded to (any status). |
| POST | `/responses/{request_id}` | pharmacist (write) | Respond YES/NO. |
| GET | `/responses/request/{request_id}` | patient | List responses for a request (full items incl. request_id). |
| POST | `/responses/{response_id}/accept` | patient (write) | Accept a response → fulfils. Returns `{request_id,response_id,status}`. |

### Notifications (`/notifications`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/notifications` | any auth | List (newest), `limit`/`offset`. |
| GET | `/notifications/unread-count` | any auth | `{unread_count}`. |
| POST | `/notifications/{id}/read` | owner | Mark one read. |

### Dashboard (`/dashboard`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/dashboard/patient` | patient | `{active,fulfilled,expired,cancelled,total}_requests`. |
| GET | `/dashboard/pharmacist` | approved pharmacist | `{responses_sent, yes_responses, no_responses, active_requests_available}`. |

### Analytics (`/analytics`)
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/analytics/patient` | patient | Aggregate lifetime stats. |
| GET | `/analytics/pharmacist` | approved pharmacist | Aggregate lifetime stats (incl. `fulfilled_requests`). |

### Admin (`/admin`)
| Method | Path | Purpose |
|--------|------|---------|
| GET | `/admin/dashboard` | `{total_users,total_patients,total_pharmacists,pending_pharmacists,active_requests,fulfilled_requests}` |
| GET | `/admin/pharmacists/pending` | Pending queue (oldest first). |
| POST | `/admin/pharmacists/{id}/approve` | Approve. |
| POST | `/admin/pharmacists/{id}/reject` | Reject. |
| GET | `/admin/pharmacists/{id}/document` | Serve proof document (FileResponse). |
| GET | `/admin/audit-logs` | Paginated, newest first. |
| GET | `/admin/users` | List w/ filters `role`, `status`, `limit`, `offset`. |
| GET | `/admin/users/{id}` | Detail incl. license number for pharmacists. |
| POST | `/admin/users/{id}/suspend` | Suspend (not self). |
| POST | `/admin/users/{id}/reactivate` | Reactivate. |
| GET | `/admin/maintenance/status` | `{enabled}`. |
| POST | `/admin/maintenance/enable` | Enable maintenance. |
| POST | `/admin/maintenance/disable` | Disable maintenance. |

### Health (infra)
`GET /health/live`, `GET /health/ready`, `GET /health`.

### Domain enumerations (from backend)
- **MedicationRequest.status**: `active` · `fulfilled` · `expired` · `cancelled`
- **PharmacyResponse.response_status**: `YES` · `NO`
- **User.role**: `patient` · `pharmacist` · `admin`
- **User.status**: `active` · `pending` · `approved` · `rejected` · `suspended`
- **Notification.type**: `response_received` · `request_fulfilled` · `request_expired` (plus admin-action variants: approved/rejected/suspended/reactivated)
- **Error envelope**: `{ detail: string, request_id?: string }`; 503 ⇒ maintenance mode.

---

## 3. Sitemap

```
PUBLIC
├── /                        Landing / marketing + role chooser
├── /login                   Login (email + password)
├── /register/patient        Patient registration
└── /register/pharmacist     Pharmacist registration (with proof upload)

AUTHED — PATIENT (status active)
├── /app/dashboard           Summary counts + quick actions
├── /app/requests/new        Create request (upload photo + description)
├── /app/requests            My active requests
├── /app/requests/:id        Request detail → view responses → accept → fulfil/extend
├── /app/history             Fulfilled / expired / cancelled
├── /app/analytics           Lifetime analytics
├── /app/notifications       Inbox
└── /app/settings            Profile + security (logout-all)

AUTHED — PHARMACIST
├── (pending) /app/pending   “Awaiting approval” gate screen
├── (rejected) /app/rejected “Application rejected” dead-end screen
├── (approved) /app/feed                  Anonymous active-request feed (browse/search)
├── (approved) /app/feed/:requestId       Request detail (view image, respond YES/NO)
├── (approved) /app/history               My responses history
├── (approved) /app/analytics             Lifetime analytics
├── (approved) /app/notifications         Inbox
└── (approved) /app/settings              Profile + security

AUTHED — ADMIN
├── /admin/dashboard         Platform stats + maintenance toggle
├── /admin/pharmacists       Pending approvals queue + proof viewer
├── /admin/users             User directory (filter role/status, suspend/reactivate)
├── /admin/users/:id         User detail
├── /admin/audit-logs        Immutable audit trail
└── /admin/settings          (maintenance status mirror, sign-out)

SHARED / SYSTEM
├── /maintenance             503 banner / full-screen maintenance state
├── /403                     Forbidden (role/status mismatch)
├── /404                     Not found
└── *                        Catch-all
```

**Route guards** (see §6) ensure role- and status-based access. A pharmacist with `status=pending` is forced onto `/app/pending` for all `/app/*` except settings/notifications.

---

## 4. Screen Inventory

Legend: **P**=Patient, **Ph**=Pharmacist, **A**=Admin.

### 4.1 Public (5 screens)
| # | Screen | Key elements |
|---|--------|--------------|
| 1 | Landing `/` | Hero, “How it works” (3 steps), role CTAs (I need medicine / I’m a pharmacist), trust badges, login link. |
| 2 | Login `/login` | Email, password, show/hide, “Forgot?” (placeholder), submit, link to register. Lockout messaging. |
| 3 | Register patient `/register/patient` | Name, email, password (live strength), confirm. |
| 4 | Register pharmacist `/register/pharmacist` | Name, email, password, **pharmacy_name, pharmacy_address, proof_document upload**. Sets expectation: “Approval required before you can respond.” |
| 5 | Maintenance `/maintenance` | Full-screen 503 state. |

### 4.2 Patient (8 screens)
| # | Screen | Purpose |
|---|--------|---------|
| 6 | Dashboard `/app/dashboard` | Stat cards (active/fulfilled/expired/cancelled/total), CTA “New request”, recent activity, unread badge. |
| 7 | New request `/app/requests/new` | Photo capture/upload (with preview + client validation), optional description, TTL notice, submit. |
| 8 | My requests `/app/requests` | Active request cards: thumbnail, status pill, countdown to expiry, response count, “extend” affordance (if available). |
| 9 | Request detail `/app/requests/:id` | Full image, description, status timeline, list of anonymous responses (YES/NO + time), accept button → fulfil. Extend button. Cancel/expire indicators. |
| 10 | History `/app/history` | Past requests (fulfilled/expired/cancelled), filterable. |
| 11 | Analytics `/app/analytics` | Lifetime counts; simple bar/donut (fulfilment rate). |
| 12 | Notifications `/app/notifications` | Inbox list, mark-read, deep-link to source. |
| 13 | Settings `/app/settings` | Email, name, logout-all (invalidates all sessions), sign-out. |

### 4.3 Pharmacist (8 screens)
| # | Screen | Purpose |
|---|--------|---------|
| 14 | Pending gate `/app/pending` | “Application under review.” Shows submitted pharmacy info, expected SLA note, sign-out. |
| 15 | Rejected gate `/app/rejected` | “Application not approved.” Contact/support placeholder, sign-out. |
| 16 | Feed `/app/feed` | Anonymous cards: description, created/expires, status pill, extension badge; search bar + filters (status, date range); paginate/infinite scroll. No patient info. |
| 17 | Feed detail `/app/feed/:requestId` | Signed image, description, my-response state (not-responded / YES / NO), respond buttons. Cannot see other pharmacists or patient. |
| 18 | History `/app/history` | Requests I responded to, with my response + final outcome. |
| 19 | Analytics `/app/analytics` | Responses sent, YES/NO split, fulfilments attributed. |
| 20 | Notifications `/app/notifications` | e.g. request I responded to got fulfilled. |
| 21 | Settings `/app/settings` | Pharmacy info (read-only after approval), logout-all, sign-out. |

### 4.4 Admin (6 screens)
| # | Screen | Purpose |
|---|--------|---------|
| 22 | Dashboard `/admin/dashboard` | KPIs (users/patients/pharmacists/pending/active/fulfilled), maintenance toggle, quick links. |
| 23 | Approvals `/admin/pharmacists` | Queue of pending pharmacists; per-row: pharmacy name/address/email/submitted-at, **view proof document** (modal/inline), Approve/Reject. |
| 24 | Users `/admin/users` | Table: email, role, status, created; filters role/status; pagination; row actions suspend/reactivate. Cannot suspend self. |
| 25 | User detail `/admin/users/:id` | Full profile, license/proof link, status change log (from audit), suspend/reactivate. |
| 26 | Audit logs `/admin/audit-logs` | Table: time, actor, action, entity, details; pagination; filter/search. |
| 27 | Maintenance `/admin/settings` (or dashboard) | Maintenance status + enable/disable + confirmation. |

**Total: 27 primary screens** (+ modal states: proof viewer, fulfil-confirm, suspend-confirm, maintenance-confirm, response-detail drawer).

---

## 5. Navigation Structure

### 5.1 Shell strategy
Three distinct **app shells**, one per role, switched by the role of the authenticated user:

- **PatientShell** — mobile-first bottom-tab; desktop top bar.
- **PharmacistShell** — left rail (desktop) / bottom-tab (mobile), feed-centric.
- **AdminShell** — always left rail (admin is desktop-first; mobile is a degraded but functional read-mostly view).

A `<RoleShell>` wrapper chooses the shell from `useAuth().user.role`.

### 5.2 Patient nav
- **Bottom tabs (mobile) / top bar (desktop):** Home · New (+) · History · Inbox · Settings
- FAB “+” for new request on mobile (thumb-reachable, primary action).

### 5.3 Pharmacist nav (approved)
- **Items:** Feed · History · Analytics · Inbox · Settings
- Badge on Inbox = unread count; badge on Feed = new-since-last-visit (client flag).
- Pending/Rejected pharmacists: nav collapses to **Settings + Sign out** only; main area shows the gate screen.

### 5.4 Admin nav
- **Items:** Dashboard · Approvals (badge = pending count) · Users · Audit logs · Settings
- Maintenance indicator (amber dot) in the header when enabled.

### 5.5 Global chrome
- **Top bar:** product wordmark, notifications bell (with unread count), user menu (name, role, settings, sign out).
- **Breadcrumbs** on detail pages (`Requests › {id short}`).
- **Skip-to-content** link for a11y.

---

## 6. Authentication Flow

### 6.1 Token model
- Bearer JWT in `Authorization: Bearer <token>`. Short-lived (server `ACCESS_TOKEN_EXPIRE_MINUTES=15`).
- **No refresh token exists in the backend.** When the token expires, the client must re-authenticate. The frontend will implement a graceful “session expired” re-login flow (see 6.5) rather than silent refresh.

### 6.2 Login sequence
```
[Login form] → POST /auth/login
  ├─ 200 {access_token}  → store token (httpOnly cookie via BFF OR memory+sessionStorage)
  │                       → fetch /dashboard/{role} → hydrate user → redirect to role home
  ├─ 401 invalid creds   → inline error “Email or password incorrect”
  ├─ 403 suspended       → route to /app/suspended (explain + sign-out)
  └─ 429 / lockout msg   → inline “Too many attempts. Try in N min.” (backend lockout seconds)
```
The backend’s brute-force limiter returns lockout messaging; surface remaining time if provided.

### 6.3 Storage decision
- **Recommended (production):** token in an **httpOnly, Secure, SameSite=Lax cookie** set by a thin BFF/proxy so JS cannot read it (defends against XSS token theft). The SPA sends credentials via `withCredentials`.
- **Acceptable (MVP / dev):** token in **memory** (`AuthContext`) + `sessionStorage` fallback for survive-refresh; **never** `localStorage` for the token given XSS exposure and the platform’s health-data sensitivity.
- The plan supports both via a single `tokenStore` adapter.

### 6.4 Session boot
On app load (`App.tsx`):
1. Read token from store.
2. If present, call a lightweight **`/dashboard/{role}`** (or a dedicated `/auth/me`-equivalent) to (a) validate the token and (b) load role/status. **Note:** there is no `/auth/me`; use the role-scoped dashboard endpoint as the bootstrap call (it 401s if invalid).
3. On 401 ⇒ clear token → public area. On 403 (suspended) ⇒ suspended screen. On 503 ⇒ maintenance screen.

### 6.5 Token expiry & `logout-all`
- Any 401 with expired-token semantics ⇒ global interceptor shows a **non-blocking modal** “Your session ended. Sign in again.” → preserves attempted URL → re-login returns user to it.
- `POST /auth/logout-all` (in Settings) bumps server `token_version`; all other devices are invalidated. UI must then clear local token.

### 6.6 Role/status routing matrix (guard logic)
| Condition | Allowed destinations |
|-----------|----------------------|
| No token | `/`, `/login`, `/register/*`, `/maintenance` |
| `role=patient`, `status=active` | `/app/*` |
| `role=pharmacist`, `status=pending` | `/app/pending`, `/app/notifications`, `/app/settings` |
| `role=pharmacist`, `status=rejected` | `/app/rejected`, `/app/settings` |
| `role=pharmacist`, `status=approved` | `/app/*` (pharmacist scope) |
| `role=pharmacist`, `status=suspended` | `/app/suspended`, `/app/settings` |
| `role=admin`, `status=active` | `/admin/*` |
| Maintenance ON + non-admin | `/maintenance` (read-only) |

Implemented by a `<RequireRole>` / `<RequireStatus>` route component tree and a global 503 handler.

---

## 7. Onboarding Flow

### 7.1 Patient onboarding (frictionless)
1. Register (3 fields) → auto-login → `/app/dashboard`.
2. **Empty-state coaching** on dashboard: “Post your first request” CTA, 3-step illustration.
3. First-time `New request` shows a one-time tooltip: photo tips (good lighting, full prescription in frame).
4. After first fulfilment: a confirmation micro-celebration + link to history.

### 7.2 Pharmacist onboarding (gated)
1. Register with proof → **status `pending`**, auto-login → `/app/pending`.
2. `/app/pending` explains: “An admin reviews submissions, usually within 1 business day. You’ll get a notification.” Sets expectations; only Settings + Sign-out reachable.
3. Admin approves ⇒ backend fires a notification (`type` approved) ⇒ on next poll/visit, status flips to `approved` ⇒ **redirect to `/app/feed`** with a welcome banner + a 30-second feature tour (feed → detail → respond → history).
4. Admin rejects ⇒ `/app/rejected` with support contact; account remains but unusable.
5. Optional: a one-time **pharmacy info confirmation** step on first approved login.

### 7.3 Admin onboarding
- Admins are provisioned (not self-registered). First login lands on `/admin/dashboard` with a one-time tooltip tour: approvals queue → users → audit logs → maintenance.

---

## 8. Notification Flow

### 8.1 Channels
- **In-app** (primary): `GET /notifications`, bell badge from `/notifications/unread-count`.
- **No push/Email** in backend today. The frontend implements in-app only, architected so push can be slotted in later (service-worker hook stub).

### 8.2 Polling strategy (no websocket in backend)
- **Unread count:** poll `/notifications/unread-count` every **30s** when the app is foregrounded (pause on `visibilitychange=hidden`).
- **Inbox list:** fetched on screen mount + after a bell click; refetch on count-increase.
- **Mark-read:** optimistic decrement on open; `POST /notifications/{id}/read`; rollback on error.

### 8.3 Notification → deep-link map
| `type` | Shown to | Title (example) | Deep-link target |
|--------|----------|-----------------|------------------|
| `response_received` | patient | “A pharmacist responded to your request” | `/app/requests/:requestId` |
| `request_fulfilled` | patient | “Your request was fulfilled” | `/app/requests/:requestId` |
| `request_expired` | patient | “Your request expired” | `/app/history` |
| (pharmacist approved) | pharmacist | “You’re approved — start browsing” | `/app/feed` |
| (pharmacist rejected) | pharmacist | “Your application wasn’t approved” | `/app/rejected` |
| (response fulfilled) | pharmacist | “A request you responded to was fulfilled” | `/app/history` |
| (suspended/reactivated) | any | status change | `/app/settings` |

> The notification carries a generic `message`; the client infers the target route from `type` + parsing the request id when present. Where the id isn’t in the payload, fall back to the relevant list screen.

### 8.4 UI behaviour
- Bell badge: number if ≤9, “9+” if more.
- Toast for high-signal types (fulfilled, approved) on active sessions; others go silently to the inbox.
- Inbox: unread rows bold + dot; click marks read + navigates.

---

## 9. Request Lifecycle UI (Patient perspective)

State machine mirrored from backend: **active → (fulfilled | expired | cancelled)**; `active` may be **extended** once.

### 9.1 Lifecycle touchpoints & UI
| Transition | Trigger | UI effect |
|------------|---------|-----------|
| (none) → `active` | Patient POSTs `/requests` | Success toast, card appears at top of `/app/requests`, live countdown starts. |
| `active` + response arrives | Pharmacist responds | Card badge “N responses”, bell ping, detail list grows (anonymous YES/NO rows). |
| `active` → `fulfilled` | Patient accepts via `/requests/{id}/fulfill` or `/responses/{id}/accept` | Confirm modal → optimistic status pill → confetti micro-animation → move card to History after 3s. |
| `active` → `active` (extended) | Patient POSTs `/requests/{id}/extend` | Extend button disabled after use; countdown resets +24h; “Extended” badge. |
| `active` → `expired` | Server scheduler (TTL) | Notification `request_expired`; card greys out, moves to History; “Extend” CTA shown (extend revives expired). |
| `active` → `cancelled` | (backend supports status; no explicit cancel endpoint today) | Render as terminal in History; no cancel CTA unless a future endpoint exists. |

### 9.2 Countdown component
- `<Countdown expiresAt>` ticks every second client-side; colour escalates green (>6h) → amber (<6h) → red (<1h). Pauses when tab hidden; resyncs from `expires_at` on refocus to avoid drift.

### 9.3 Fulfilment interaction
- On `/app/requests/:id`, responses render as cards with **Accept**. Clicking Accept opens a confirmation modal (“Accept this response? Your request will be marked fulfilled and other responses will be closed.”) → POST accept → optimistic update.

---

## 10. Pharmacist Approval Workflow UI

### 10.1 Two-sided, privacy-preserving
The pharmacist **approval workflow** spans two roles:

**A. Pharmacist side (registration → gate)**
- `/register/pharmacist` multipart form (§4.1 #4): capture pharmacy name/address + proof document (PDF/JPG/PNG, client-side size/type validation mirroring backend limits).
- Submit → `status=pending` → land on `/app/pending` (gate). Gate screen is the only non-settings surface; any `/app/feed` attempt is blocked by the guard and redirected.

**B. Admin side (review → decision)**
- `/admin/pharmacists` queue lists `GET /admin/pharmacists/pending` (oldest first). Each row: name, email, **pharmacy_name, pharmacy_address, submitted-at**.
- **View proof** opens a modal/inline viewer that hits `GET /admin/pharmacists/{id}/document` (FileResponse). Viewer supports image + PDF.
- **Approve** (`POST .../approve`) and **Reject** (`POST .../reject`) are action buttons with a confirmation step (Reject optionally requires nothing today, but UI reserves a reason field for future). Optimistic removal from the queue; toast confirms.
- Decision fires a notification to the pharmacist; if the pharmacist is online, the status guard redirects them from `/app/pending` → `/app/feed` (approve) or `/app/rejected` (reject) on next poll.

### 10.2 Rejection / re-application
- Rejected pharmacists see a dead-end screen; re-registration requires a new email (backend creates a new `pending` user). The UI should make this clear and offer a “Register again” link.

---

## 11. Admin Dashboard UI

### 11.1 Layout (`/admin/dashboard`)
- **Top KPI row** (from `GET /admin/dashboard`): Total users · Patients · Pharmacists · **Pending approvals** (clickable → approvals queue) · Active requests · Fulfilled requests.
- **Maintenance panel:** status indicator + Enable/Disable toggle with a confirm modal (disruptive action) → `POST /admin/maintenance/{enable|disable}`.
- **Quick actions:** “Review N pending” button (if pending > 0), “View audit logs”.

### 11.2 Approvals queue (`/admin/pharmacists`)
- Filterable table; each row expandable to show full pharmacy details + proof viewer.
- Bulk-select is **not** supported by the API (single approve/reject only); UI stays single-row actions.

### 11.3 Users directory (`/admin/users`)
- Filters: role (patient/pharmacist/admin), status (active/pending/approved/rejected/suspended). Pagination via `limit`/`offset`.
- Row actions context-dependent: Suspend (if active/approved), Reactivate (if suspended). **Self-row:** actions disabled with tooltip “You can’t suspend yourself”.

### 11.4 Audit logs (`/admin/audit-logs`)
- Read-only, paginated table: timestamp, actor (email resolved client-side via a user cache or shown as id), action, entity_type, entity_id, details (JSON pretty-printed).
- Search/filter client-side over the loaded page; full server search not available (pagination only).

### 11.5 Admin is desktop-first
- Dense tables; on mobile, tables collapse to stacked cards, and destructive actions (maintenance, suspend) require an extra confirmation step to avoid fat-finger errors.

---

## 12. Responsive Mobile-First Design

### 12.1 Principles
- **Author mobile-first**, progressively enhance to tablet/desktop.
- Breakpoints (Tailwind-aligned): `sm 640 · md 768 · lg 1024 · xl 1280`.
- Target devices: phones (360–430px) primary; tablets secondary; desktop for admin/analytics.

### 12.2 Layout per breakpoint
| Surface | Mobile | Tablet | Desktop |
|---------|--------|--------|---------|
| Patient shell | Bottom tabs + FAB | Bottom tabs | Top bar + content max-w `xl` |
| Pharmacist shell | Bottom tabs | Bottom tabs | Left rail (240px) + content |
| Admin shell | Stacked cards, simplified | Compact tables | Left rail + dense tables |
| Feed | Single column cards | 2-col | 2–3-col masonry |
| Tables | Card list | Condensed table | Full table w/ sticky header |
| Modals | Bottom-sheet | Centered modal | Centered modal |

### 12.3 Touch & input
- Min tap target **44×44px**. Primary actions in thumb zone (bottom). 
- Image capture on `/app/requests/new`: `<input type="file" accept="image/*" capture="environment">` to invite the camera on mobile; drag-drop zone on desktop.
- Offline-tolerant reads: show last-known list with a “reconnecting” banner; writes queue with a “you’re offline” guard (no silent failures).

---

## 13. State Management Architecture

### 13.1 Tiered model
| Layer | Tool | Owns |
|-------|------|------|
| **Server cache** | **TanStack Query (React Query) v5** | All GET data (feed, lists, dashboards, analytics, notifications, admin tables). Caching, dedup, background refetch, pagination, mutations + optimistic updates. |
| **Auth/client state** | React Context (`AuthProvider`) + `useReducer` | Current user, token, role/status, session lifecycle. |
| **UI/local state** | React `useState`/`useReducer` + URL state | Modals, filters, form state, sort order. |
| **URL state** | `react-router` + search params | Pagination, filters, selected tab — shareable/bookmarkable. |
| **Global ephemeral** | Zustand (optional) | Toasts/notifications queue, theme. Only if Context becomes unwieldy. |

**Rationale:** the app is fundamentally **server-state-heavy** (lists, feeds, dashboards). TanStack Query removes the need for hand-rolled Redux/RTK for 90% of state; a single `AuthContext` handles identity. This keeps the bundle small and the mental model simple.

### 13.2 React Query design
- One **query key factory** (`@/api/keys`) centralising keys: `['requests','me']`, `['requests','feed',{page,search,status}]`, `['admin','users',{role,status,offset}]`, etc.
- **Mutation invalidation map**: after `POST /requests` → invalidate `['requests','me']`, `['dashboard','patient']`; after accept/fulfil → invalidate request detail + history + dashboard.
- **Optimistic updates** for accept/respond/mark-read with rollback.
- **Stale times:** dashboards 60s, feeds 30s, notifications 15s, audit logs 5min.
- **Retry:** 3 retries on 5xx; **no retry on 401/403** (handled by interceptors).

### 13.3 Auth context shape
```ts
type AuthState =
 | { phase: 'loading' }
 | { phase: 'anonymous' }
 | { phase: 'authed'; user: User; token: string };
```
`useAuth()` exposes `{ state, login, logout, logoutAll, refreshUser }`.

---

## 14. API Integration Architecture

### 14.1 HTTP client
- **`axios`** with a single configured instance (`@/api/client.ts`).
- Base URL from `VITE_API_BASE_URL` (default `/api/v1` proxy in dev → backend). **Note:** backend currently has no `/api` prefix; the Vite dev proxy maps `/api/*` → backend root. Keep a single `API_BASE` constant to allow a future versioning prefix.
- Request interceptor: attach `Authorization: Bearer <token>` from the token store.
- Response interceptor:
  - **401** → if not the login call: clear token, publish `session-expired` event (AuthContext shows re-login modal), reject.
  - **403** with `Account suspended` → route to suspended screen.
  - **403** with `Pharmacist account not approved` → route to pending gate.
  - **503** maintenance → route to `/maintenance` (non-admins).
  - **5xx** → surface generic toast with `request_id` for support.
- Attach a client-generated `X-Request-ID` per request (echoed by backend on errors) for support correlation.

### 14.2 Typed API layer (`@/api`)
- One module per resource (`auth.ts`, `requests.ts`, `responses.ts`, `notifications.ts`, `dashboard.ts`, `analytics.ts`, `admin.ts`), each exporting typed functions returning the DTO types from §15.2.
- **Multipart helpers** for `/auth/register/pharmacist` and `/requests` (FormData).
- **Image URL builder** for signed endpoints (`/requests/{id}/image`) — returns a URL that includes the bearer via an axios-backed fetch → blob → object URL, so `<img>`/`<PDF>` can render authenticated media without leaking the token into the DOM.

### 14.3 DTO ↔ domain mapping
- Keep API DTOs in `@/api/types`; map to UI models in `@/domain` (e.g. derive `isExpiringSoon`, `timeLeftLabel`). UI never imports raw DTOs directly — isolates the frontend from backend shape drift.

### 14.4 Error envelope contract
```ts
type ApiError = { detail: string; request_id?: string };
```
A normalized `toMessage(error): { title; body; requestId? }` helper feeds toasts and inline errors.

---

## 15. Folder Structure

```
frontend/
├─ index.html
├─ vite.config.ts            # dev proxy /api → backend, env handling
├─ tsconfig.json
├─ tailwind.config.ts        # design tokens (§16)
├─ .env, .env.example        # VITE_API_BASE_URL, VITE_APP_NAME
└─ src/
   ├─ main.tsx               # ReactDOM root + providers
   ├─ App.tsx                # router + bootstrap (session boot §6.4)
   ├─ api/                   # ---- integration layer ----
   │  ├─ client.ts           # axios instance + interceptors
   │  ├─ keys.ts             # React Query key factory
   │  ├─ types.ts            # DTO types (mirror §2 schemas)
   │  ├─ auth.ts
   │  ├─ requests.ts
   │  ├─ responses.ts
   │  ├─ notifications.ts
   │  ├─ dashboard.ts
   │  ├─ analytics.ts
   │  ├─ admin.ts
   │  └─ media.ts            # authenticated image/file URL helpers
   ├─ domain/                # ---- pure logic / mappers ----
   │  ├─ enums.ts            # status/response_status/role/type unions
   │  ├─ mappers.ts          # DTO → UI model
   │  ├─ status.ts           # lifecycle helpers, labels, colours
   │  └─ time.ts             # countdown / formatting
   ├─ auth/                  # ---- identity ----
   │  ├─ AuthContext.tsx
   │  ├─ tokenStore.ts       # storage adapter (memory/sessionStorage/BFF)
   │  └─ guards.tsx          # <RequireRole>, <RequireStatus>, <RequireAuth>
   ├─ routes/                # ---- routing ----
   │  ├─ index.tsx           # route tree
   │  ├─ public.tsx
   │  ├─ patient.tsx
   │  ├─ pharmacist.tsx
   │  ├─ admin.tsx
   │  └─ shells/             # RoleShell, PatientShell, PharmacistShell, AdminShell
   ├─ features/              # ---- feature modules (screens + local hooks) ----
   │  ├─ landing/
   │  ├─ auth/               # login + both register flows + form hooks
   │  ├─ patient/
   │  │  ├─ dashboard/
   │  │  ├─ requests-new/
   │  │  ├─ requests-list/
   │  │  ├─ request-detail/
   │  │  ├─ history/
   │  │  └─ analytics/
   │  ├─ pharmacist/
   │  │  ├─ pending/
   │  │  ├─ rejected/
   │  │  ├─ feed/
   │  │  ├─ feed-detail/
   │  │  ├─ history/
   │  │  └─ analytics/
   │  ├─ admin/
   │  │  ├─ dashboard/
   │  │  ├─ approvals/
   │  │  ├─ users/
   │  │  ├─ user-detail/
   │  │  └─ audit-logs/
   │  └─ notifications/      # shared inbox + bell
   ├─ components/            # ---- reusable component system (§16) ----
   │  ├─ ui/                 # primitives
   │  ├─ data/               # table, pagination, empty-state, skeleton
   │  ├─ feedback/           # toast, modal, banner, confirm-dialog
   │  ├─ forms/              # input, file-drop, password-strength
   │  └─ layout/             # container, stack, sidebar, tabs
   ├─ hooks/                 # ---- cross-cutting hooks ----
   │  ├─ useNotifications.ts
   │  ├─ useCountdown.ts
   │  ├─ usePoll.ts
   │  └─ usePermissions.ts
   ├─ lib/                   # ---- third-party config ----
   │  ├─ queryClient.ts
   │  └─ i18n.ts             # (future) locale
   ├─ styles/
   │  └─ tokens.css          # CSS variables from design tokens
   ├─ types/                 # global ambient types
   └─ utils/                 # cn(), formatters, constants
```

**Convention:** each `features/<area>` folder is self-contained (its own components, hooks, queries, index barrel). Cross-feature reuse goes to `components/`. No feature imports another feature’s internals—only via `components/` or shared hooks.

---

## 16. Reusable Component System

### 16.1 Foundations
- **Styling:** Tailwind CSS + a token layer (`tailwind.config.ts` → CSS vars) for theme-able colours, spacing, radii, shadows.
- **Primitives:** built on **Radix UI** (headless, accessible) + **Tailwind** styling. Avoid heavy ready-made kits (keeps bundle lean, matches the “own the UX” requirement). Icons: `lucide-react`.
- **Forms:** `react-hook-form` + `zod` schemas (shared with backend-style validation: email, min length 8).

### 16.2 Primitive library (`components/ui`)
| Component | Notes |
|-----------|-------|
| `Button` | variants: primary/secondary/ghost/danger; sizes sm/md/lg; loading state; icon support. |
| `Input`, `Textarea`, `PasswordInput` (w/ show-toggle), `Label`, `FieldError` | a11y label association, aria-invalid. |
| `FileDrop` | drag-drop + click; client validation (type/size); camera capture on mobile; preview thumbnails. |
| `Select`, `Checkbox`, `Switch` | Radix-based. |
| `Badge`, `Pill` | status pills (mapped from domain `status.ts`). |
| `Card` | surface container; `CardHeader/Body/Footer`. |
| `Avatar` | initials fallback (no profile images in backend). |
| `Spinner`, `Skeleton` | loading states; `Skeleton` shapes per surface. |
| `Countdown` | live TTL display (§9.2). |
| `EmptyState` | illustration + heading + CTA. |
| `StatCard` | KPI tile (label, value, delta, icon). |
| `Tabs` | Radix tabs; URL-synced variant. |

### 16.3 Data components (`components/data`)
- `DataTable` (column defs, sticky header, responsive collapse, row actions).
- `Pagination` (page/size or offset/limit variants matching each endpoint).
- `FilterBar` (composable filter chips).
- `InfiniteList` (for the feed).
- `AsyncBoundary` (loading/error/empty wrapper around query results).

### 16.4 Feedback (`components/feedback`)
- `Toaster` (toast queue, role=`status`/`alert`).
- `Modal`/`Dialog` + `ConfirmDialog` (focus trap, ESC, return focus).
- `Banner` (maintenance, offline, session-expired).
- `AlertDialog` for destructive confirms (suspend, maintenance enable).

### 16.5 Layout (`components/layout`)
- `AppShell`, `TopBar`, `BottomTabs`, `Sidebar`, `PageHeader`, `Breadcrumbs`, `Container`.

### 16.6 Domain components (in `features/*` but reusable cross-screen)
- `<StatusPill status>` — colours/labels from `domain/status.ts`.
- `<ResponseList>`, `<RequestCard>`, `<FeedItem>`, `<ProofViewer>`.

---

## 17. Accessibility Requirements (WCAG 2.1 AA target)

1. **Semantics:** landmark roles (`header/nav/main/aside/footer`), one `<h1>` per view, logical heading order.
2. **Keyboard:** 100% keyboard operable; visible focus ring (never `outline:none` without replacement); logical tab order; no keyboard traps (modals trap focus but restore on close).
3. **Forms:** every input has a `<label>` (or `aria-label`); errors via `aria-invalid` + `aria-describedby` to inline message; required fields marked.
4. **Images:** the prescription image gets a descriptive `alt` derived from the request description (or “Prescription image”); decorative icons `aria-hidden`.
5. **Colour & contrast:** text ≥ 4.5:1, UI components ≥ 3:1; status conveyed by **label + icon**, never colour alone (e.g. status pill has text).
6. **Motion:** respect `prefers-reduced-motion` (disable confetti/countdown pulses).
7. **Dynamic content:** toasts use `role="alert"`; live countdown announced sparingly (announce at thresholds, not every tick — avoids aria-live spam); infinite list loads announce via `aria-live="polite"` region summary.
8. **Auth & errors:** login errors are announced (not just visually); session-expired modal is keyboard-focusable and traps focus.
9. **Documents/proof viewer:** PDF/image viewer must be keyboard-navigable; provide a download link with descriptive label.
10. **Zoom:** layout remains usable at 200% zoom (reflow, no horizontal scroll at 320px).
11. **Language:** `<html lang>` set; strings externalised ready for i18n.
12. **Testing:** integrate `@axe-core/playwright`/`jest-axe` in CI; lint with `eslint-plugin-jsx-a11y`.

---

## 18. Wireframe Descriptions

*(ASCII — mobile portrait unless noted; `█` = primary, `░` = secondary, `▣` = image)*

### 18.1 Login (`/login`)
```
┌─────────────────────┐
│      Pharmy     │
│   Find your medicine│
│                     │
│  Email              │
│  ┌───────────────┐  │
│  │               │  │
│  └───────────────┘  │
│  Password       👁  │
│  ┌───────────────┐  │
│  │               │  │
│  └───────────────┘  │
│                     │
│  ┌───────────────┐  │
│  │   Sign in  ██ │  │
│  └───────────────┘  │
│                     │
│  New here? Register │
└─────────────────────┘
```

### 18.2 Patient Dashboard (`/app/dashboard`)
```
┌─────────────────────┐
│ ≡  Pharmy  🔔③  │
├─────────────────────┤
│ Hi, Amal 👋         │
│                     │
│ ┌─────┐ ┌─────┐     │
│ │  2  │ │  7  │     │
│ │Active│ │Fulfil│   │
│ └─────┘ └─────┘     │
│ ┌─────┐ ┌─────┐     │
│ │  1  │ │  0  │     │
│ │Expir │ │Cancld│   │
│ └─────┘ └─────┘     │
│                     │
│ ┌─────────────────┐ │
│ │ ＋ New request █│ │
│ └─────────────────┘ │
│                     │
│ Recent activity     │
│ ▣ Amoxicillin… 2 rsp│
│ ▣ Insulin…     fulfilled│
├─────────────────────┤
│ 🏠 ➕ 🕘 🔔 ⚙        │
└─────────────────────┘
```

### 18.3 New Request (`/app/requests/new`)
```
┌─────────────────────┐
│ ← New request       │
├─────────────────────┤
│ ┌─────────────────┐ │
│ │                 │ │
│ │   ▣ drag/tap    │ │
│ │   to add photo  │ │
│ │                 │ │
│ └─────────────────┘ │
│ Description (opt.)  │
│ ┌─────────────────┐ │
│ │                 │ │
│ └─────────────────┘ │
│ ⏱ Stays live 24h.   │
│   Extend once.      │
│                     │
│ ┌─────────────────┐ │
│ │  Post request ██│ │
│ └─────────────────┘ │
└─────────────────────┘
```

### 18.4 Request Detail — Patient (`/app/requests/:id`)
```
┌─────────────────────┐
│ ← Request #a1b2     │
├─────────────────────┤
│ ┌─────────────────┐ │
│ │      ▣ image    │ │
│ └─────────────────┘ │
│ ● Active   ⏱ 18h 24m│
│ “Amoxicillin 500mg” │
│                     │
│ Responses (2)       │
│ ┌─────────────────┐ │
│ │ ● YES  · 5m ago │ │
│ │          Accept │ │
│ └─────────────────┘ │
│ ┌─────────────────┐ │
│ │ ○ NO   · 9m ago │ │
│ └─────────────────┘ │
│ ⏱ Extend (+24h)     │
└─────────────────────┘
```

### 18.5 Pharmacist Feed (`/app/feed`)
```
┌─────────────────────┐
│ Feed        🔍 ⚙ 🔔 │
│ [Search…]  [Status▾]│
├─────────────────────┤
│ ┌─────────────────┐ │
│ │ ▣  “Paracetamol”│ │
│ │ ● Active ⏱ 6h   │ │
│ │           Respond│ │
│ └─────────────────┘ │
│ ┌─────────────────┐ │
│ │ ▣  “Insulin”    │ │
│ │ ● Active ⏱ 45m  │ │
│ │  ✓ You: YES     │ │
│ └─────────────────┘ │
│      Load more      │
└─────────────────────┘
```
> No patient name/email/photo-of-person — image is the prescription only.

### 18.6 Admin Approvals (`/admin/pharmacists`)
```
┌─────────────────────┬──────────────────────┐
│ ▣ Dashboard         │ Approvals (3)        │
│ ▶ Approvals ③       │ ┌──────────────────┐ │
│ ▣ Users             │ │ Sara · Pharma Plus│ │
│ ▣ Audit logs        │ │ 12 Oak St        │ │
│ ▣ Settings          │ │ [View proof]      │ │
│                     │ │ [Approve][Reject]│ │
│ 🟡 Maintenance OFF  │ └──────────────────┘ │
│                     │ ┌──────────────────┐ │
│                     │ │ Ali · Care Rx    │ │
│                     │ │ ...              │ │
│                     │ └──────────────────┘ │
└─────────────────────┴──────────────────────┘
```

### 18.7 Proof Viewer (modal)
```
┌───────────────────────────┐
│ Verification document  ✕  │
├───────────────────────────┤
│  ┌─────────────────────┐  │
│  │  ▣ PDF / image      │  │
│  │  (license / permit) │  │
│  └─────────────────────┘  │
│  [Download]               │
└───────────────────────────┘
```

### 18.8 Maintenance banner / full screen
- Non-admins on a 503: amber full-screen “We’ll be back shortly.” Admins see an amber banner but keep working.

---

## 19. Cross-Cutting Concerns

- **i18n readiness:** all strings via a `t()` adapter (start with `en`, structure for `ar`/`fr` later).
- **Dark mode:** token-driven; respect `prefers-color-scheme`, user toggle in Settings.
- **Performance:** route-level code splitting (`React.lazy` per feature), image lazy-loading, virtualised long lists (`@tanstack/react-virtual` for feed/history/audit), bundle budget enforced in CI.
- **Security:** never log tokens; sanitise user-entered description before rendering (React escapes by default; no `dangerouslySetInnerHTML`); CSP headers in `index.html`/server; rotate `FRONTEND_URL` allowlist in backend.
- **Observability:** forward `X-Request-ID` to error boundaries; optional Sentry integration behind a flag; client-side error boundary per shell.

---

## 20. Implementation Roadmap

Phased to deliver a usable vertical slice first, then expand. Each phase is independently demoable.

### Phase F1 — Foundations (Week 1)
- Vite + React + TS + Tailwind + Radix scaffold.
- `api/client.ts` (axios + interceptors), `tokenStore`, `AuthContext`, session boot.
- React Query setup + key factory.
- Design tokens, primitive library (`Button`, `Input`, `Card`, `Modal`, `Toaster`, `Skeleton`, `EmptyState`).
- Routing skeleton with `<RequireAuth>`/`<RequireRole>`/`<RequireStatus>` guards; all three shells.
- CI: lint, typecheck, build, `jest-axe` smoke.

**Exit:** a user can log in as any role and land on an empty (but correct) shell. 401/403/503 handling works.

### Phase F2 — Auth & Onboarding (Week 1–2)
- Landing, Login, Patient register, **Pharmacist register (multipart + proof)**.
- Pending/Rejected/Suspended gate screens.
- logout-all + session-expired re-login modal.
- Empty-state coaching on first visit.

**Exit:** end-to-end registration for all roles with correct post-registration routing.

### Phase F3 — Patient Loop (Week 2–3)  *(core value)*
- Dashboard (stat cards), New request (photo + description), My requests list, Request detail (responses + accept → fulfil + extend), History, Patient analytics.
- `<Countdown>`, status pills, notifications bell + inbox for patient types.
- Optimistic fulfil/extend; invalidation map.

**Exit:** a patient can post, watch, fulfil, and review a request end-to-end.

### Phase F4 — Pharmacist Loop (Week 3)
- Feed (search/filter/paginate), Feed detail (authenticated image + YES/NO respond), History, Analytics.
- Privacy-safe rendering enforced (no patient data surfaces).
- Notifications: fulfilled/suspended/reactivated.

**Exit:** an approved pharmacist can browse and respond; pending pharmacists are correctly gated.

### Phase F5 — Admin Console (Week 4)
- Admin dashboard (KPIs + maintenance toggle), Approvals queue with proof viewer, Users directory (filters + suspend/reactivate), User detail, Audit logs.
- Self-suspend guard, destructive confirms, desktop-dense tables with mobile collapse.

**Exit:** admins can run the platform (moderation + ops).

### Phase F6 — Hardening (Week 4–5)
- Accessibility audit pass (axe + manual), keyboard sweeps, reduced-motion.
- Performance: code-split, virtualisation, bundle budget, Lighthouse ≥ 90.
- i18n adapter + string extraction; dark mode polish.
- Error/empty/loading states across every surface.
- E2E (Playwright) covering the three role happy paths + the gated transitions.

**Exit:** beta-ready frontend matching the backend’s Phase-16 maturity.

### Phase F7 — Optional Enhancements (post-beta)
- Push notifications (service worker) once backend supports it.
- Refresh-token or silent-renew if backend adds it.
- Offline queue for request creation.
- Advanced analytics charts (trends over time — needs backend time-series endpoints).

---

## 21. Open Questions / Assumptions

1. **No `/auth/me` endpoint.** Assumption: use the role-scoped dashboard endpoint (`/dashboard/{role}`) as the session-bootstrap call to validate the token and load role/status. If a lightweight `/auth/me` is added later, swap it in.
2. **No server-side cancel.** `cancelled` status exists but no patient cancel endpoint is present; the UI treats `cancelled` as a terminal display state only (no CTA). Confirm whether a cancel endpoint is planned.
3. **No refresh token.** Token lifetime is 15 min. UX uses re-login on expiry. Confirm acceptable, or plan a backend refresh mechanism.
4. **Notification payload** may not include the target entity id for all types. The client maps `type` → default screen; deep-link precision depends on the payload — recommend the backend include `entity_id`/`entity_type` in notification `details`.
5. **Audit-log actor resolution** to email requires a user lookup not provided by `/admin/audit-logs`. Assumption: show `actor_user_id` (short) and optionally hydrate via `/admin/users` cache. A backend join would be cleaner.
6. **Token storage.** Recommendation is httpOnly-cookie via a BFF. If the deployment is a static SPA behind the FastAPI directly, fall back to in-memory + sessionStorage; never localStorage. Confirm deployment topology.

---

*End of blueprint. This document is the single source of truth for frontend implementation; it should be versioned alongside the backend and updated whenever the API contract (§2) changes.*
