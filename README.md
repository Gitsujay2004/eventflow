# EventFlow – QR Event Management

One QR per participant -> entry, food, certificate, kit scanning. Works for any number of participants (300 or 30,000) and any number of days.

## Stack
React + Vite | Node.js + Express | PostgreSQL | JWT auth

## Quick start (Docker)
1. Copy `backend/.env.example` to `backend/.env` and edit JWT_SECRET, ADMIN_PASSWORD, EVENT_TIMEZONE, and the SMTP values
2. `docker compose up --build`
3. Open http://localhost:4000 and login with the admin from .env. The container runs the idempotent seed on startup, including the two sample events.

## Quick start (manual)
- Postgres 14+ running, create DB `eventflow`
- `cd backend && cp .env.example .env && npm i && npm run seed && npm start`
- `cd frontend && npm i && npm run dev` (http://localhost:5173)

## Windows setup

Run these commands in PowerShell from the project root (`D:\eventflow\eventflow`). The backend `.env` must contain:

```env
DATABASE_URL=postgres://eventflow:eventflow@localhost:5432/eventflow
JWT_SECRET=change-this
ADMIN_USERNAME=admin
ADMIN_PASSWORD=admin@123
EVENT_TIMEZONE=Asia/Kolkata
```

### Option A – Docker (Postgres only)

Start just the development database:

```powershell
docker compose -f docker-compose.dev.yml up -d
docker compose -f docker-compose.dev.yml ps
```

If port 5432 is already in use, stop the other service or container first:

```powershell
docker ps
docker stop <container-name>
# or, if a native PostgreSQL service is using the port:
Get-Service postgresql*
Stop-Service postgresql-x64-18
```

Then install, seed, and start the backend and frontend:

```powershell
cd backend
npm install
npm run seed
npm run dev
```

Leave that terminal open and start the frontend in a second PowerShell window:

```powershell
cd D:\eventflow\eventflow\frontend
npm install
npm run dev
```

Open http://localhost:5173 and log in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.

To stop the database later:

```powershell
docker compose -f docker-compose.dev.yml down
```

### Option B – Native PostgreSQL

1. Install PostgreSQL 16 (or 14+) from https://www.postgresql.org/download/windows/ and remember the `postgres` superuser password.
2. Open a new PowerShell window (so the updated `PATH` is loaded) and create the user and database:

```powershell
psql -U postgres
```

At the `postgres=#` prompt:

```sql
CREATE USER eventflow WITH PASSWORD 'eventflow';
CREATE DATABASE eventflow OWNER eventflow;
\q
```

If `psql` is not found, add `C:\Program Files\PostgreSQL\16\bin` to `PATH`, or run it with the full path.

Start the PostgreSQL service if it is stopped:

```powershell
Get-Service postgresql*
Start-Service postgresql-x64-16
```

Then run `npm run seed`, `npm run dev`, and `npm run dev` in `frontend` as shown in Option A. If the backend cannot reach the database, it prints:

```text
PostgreSQL is not reachable at localhost:5432. Start the database and check DATABASE_URL
```

and exits with code 1 instead of repeating a stack trace.

## Email setup

QR pass emails are sent with `nodemailer`. Copy `backend/.env.example` to `backend/.env` and fill in the SMTP values. Never commit real credentials.

| Variable | Example | Notes |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.gmail.com` | SMTP server hostname |
| `SMTP_PORT` | `587` | `465` for implicit TLS, `587` for STARTTLS |
| `SMTP_SECURE` | `false` | Set `true` only when using port `465` |
| `SMTP_USER` | `youraddress@gmail.com` | SMTP login |
| `SMTP_PASS` | `your-app-password` | SMTP password or API key |
| `MAIL_FROM` | `EventFlow <youraddress@gmail.com>` | Sender shown in the inbox |
| `EVENT_NAME` | `TechFest 2026` | Event name shown in the email subject and template |

Optional queue settings: `EMAIL_CONCURRENCY` (default `3`, max `5`), `EMAIL_DELAY_MS` (default `300`), and `EMAIL_RETRY_BASE_MS` (default `1000`).

If SMTP is missing or wrong, the import still succeeds. Emails are marked `failed`, the error is logged without the QR token or credentials, and the admin can retry from the Participants tab.

### Send QR emails from the admin UI

1. Open **Participants** for the selected event.
2. Choose **Pending only**, **Retry failed**, or **Resend to all** and click **Send QR emails**.
3. Confirm how many recipients will be emailed. The API responds immediately with `{ "queued": N }`; delivery continues in a background in-memory queue.
4. Watch the live progress bar (polled every 2 seconds) for sent / failed / pending counts. The **Email status** column and per-row **Resend** button update when the run finishes.
5. Use **Send test email** to verify SMTP before a large send.

The queue uses 3 concurrent workers, waits about 300ms between messages, and retries temporary SMTP/network failures up to 3 times with exponential backoff. Each participant's `email_status`, `email_sent_at`, `email_error`, and `email_attempts` are updated as the run progresses. Participants without a valid email are marked `failed` with the reason `no email`.

Starting a second batch while one is running returns HTTP 409. If the server restarts mid-run, the in-memory queue is lost, but pending and failed rows can be re-run safely from the UI (or automatically for pending rows on startup).

### Gmail App Password (testing)

1. Turn on **2-Step Verification** for the Google account.
2. Open https://myaccount.google.com/apppasswords.
3. Create an app password named `EventFlow` and copy the 16-character password.
4. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_USER=your address`, and `SMTP_PASS=<the app password>`.

Gmail has a sending limit of about 500 recipients per day, which is not enough for large events. Use it only for testing.

### Brevo (recommended for events)

Brevo's free plan includes **300 emails per day**, which is enough for many small events. For larger events, upgrade the plan or use a dedicated transactional provider.

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-brevo-login
SMTP_PASS=your-brevo-smtp-key
MAIL_FROM="EventFlow <verified-sender@yourdomain.com>"
EVENT_NAME=Your Event Name
```

Verify the sender or domain in the Brevo dashboard before sending at scale.

### Avoid spam folders: SPF, DKIM and DMARC

- Send from a domain you own (for example `noreply@yourdomain.com`) instead of a free mailbox.
- Add the **SPF** TXT record recommended by your provider (Brevo/SendGrid) to your domain's DNS. It authorizes the provider to send on your behalf.
- Enable **DKIM** signing in the provider dashboard and publish the DKIM DNS record it generates. This proves the message was authorized by your domain.
- Add a **DMARC** record, starting with `v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com`, then tighten the policy after reviewing reports.
- Keep the `MAIL_FROM` address aligned with the authenticated domain and warm up a new domain gradually instead of sending thousands of messages at once.

### SendGrid example

```env
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=your-sendgrid-api-key
MAIL_FROM="EventFlow <verified-sender@yourdomain.com>"
EVENT_NAME=Your Event Name
```

With Brevo/SendGrid, verify the sender/domain in their dashboard before sending at scale.

## Usage
1. `npm run seed` runs the idempotent migrations, creates the admin account, and seeds two sample events (**TechFest 2026** and **Design Summit 2026**) with checkpoints, attendees, volunteers, and a few scans. Running it again does not duplicate data.
2. Log in as admin and open **Events** (first tab). Click **Create Event** and complete the wizard: basics, entry window, meals per day, certificate day, kit and custom checkpoints. The review step previews every checkpoint that will be generated.
3. Activate the event. Only active events can be scanned.
4. Select the event in the global event switcher, then open **Participants (attendees)** and upload a CSV (columns: name,email,phone,certificate_eligible[true/false]) – see sample-participants.csv. Imports are scoped to the selected event, and phone/email uniqueness is per event.
5. Each valid email gets a QR pass automatically; invalid or missing emails are imported but marked Skipped.
6. Open **Staff (volunteers)**, create volunteer accounts, and tick the checkpoints each one handles. Checkpoints are grouped by day and type, with a select-all shortcut for each day.
7. Open **QR Cards** to print participant passes.
8. Volunteers log in on a phone, choose a checkpoint (the selector shows the event name and checkpoint), then scan.
9. Open **Dashboard** to see `<Event name> - Overview`, day/meal progress bars, and **Export Excel** for the selected event.

Sample volunteer logins from the seed: `tech.staff / volunteer@123` and `design.staff / volunteer@123`.

## Multi-event data model
- `events` stores `id`, `name`, `venue`, `start_date`, `end_date`, `days`, `status` (`draft` | `active` | `closed`), and `created_at`.
- `event_settings` stores optional entry, food, certificate, and kit configuration.
- `participants` (attendees only) and `checkpoints` have a required `event_id`; deleting an event cascades to its data.
- Participant phone is unique per event: `UNIQUE(event_id, phone)`. Email is unique per event, case-insensitively, when present.
- `scan_logs` keeps `UNIQUE(participant_id, checkpoint_id)`, so a participant can scan each checkpoint only once.
- `staff` holds admin and volunteer accounts; `volunteer_assignments` links staff to checkpoints.
- `qr_audit_logs` records every QR token regeneration with timestamp, staff ID, old token, new token, and reason.
- Scanning a participant at a checkpoint from another event returns `wrong_event` and does not create a scan log.

The authoritative, idempotent migrations are:
1. `backend/src/migrations/001_multi_event.sql`: multi-event tables and scoping.
2. `backend/src/migrations/002_email_queue.sql`: email status and retry attempts.
3. `backend/src/migrations/003_qr_audit.sql`: per-event uniqueness constraints, audit log table, and foreign key relations.

`npm run seed` applies all migrations in order automatically. To apply them manually:

```powershell
psql "$env:DATABASE_URL" -f backend/src/migrations/001_multi_event.sql
psql "$env:DATABASE_URL" -f backend/src/migrations/002_email_queue.sql
psql "$env:DATABASE_URL" -f backend/src/migrations/003_qr_audit.sql
```

Legacy `users`/`user_checkpoints` tables, global email/phone uniqueness, and `completed` event statuses are migrated automatically. Legacy participants and checkpoints with no `event_id` are attached to a **Default Event**.

---

## Signed QR Architecture & Verification

EventFlow replaces random UUID tokens with cryptographically signed, event-scoped QR codes.

### 1. QR Payload Format
The QR payload is compact JSON signed with HMAC-SHA256:
```
<base64url(payload)>.<base64url(signature)>
```

Payload structure:
```json
{
  "v": 1,
  "eid": 12,
  "en": "TechSummit 2026",
  "pid": 104,
  "pn": "Jane Doe",
  "em": "jane@example.com",
  "ph": "9876543210"
}
```

The signature is computed over `base64url(payload)` using `QR_SECRET` and verified using constant-time string comparison (`crypto.timingSafeEqual`) to prevent timing attacks.

### 2. QR Modes: `signed` vs `id-only` Trade-offs
Configure `QR_MODE` in `backend/.env`:

| Mode | Payload Contents | Advantages | Trade-offs |
| --- | --- | --- | --- |
| **`signed`** *(default)* | `v, eid, en, pid, pn, em, ph` | Self-contained attendee pass; allows immediate display of attendee metadata on scanner UI before DB round-trip; human-inspectable in troubleshooting. | String length is ~220–280 characters; contains basic attendee details. |
| **`id-only`** | `v, eid, pid` | **Privacy-first**: no personal data (name, email, phone) is embedded in the barcode; minimal QR string length (~80–110 characters) produces cleaner, less dense QR patterns that scan faster on low-end cameras. | Scanner displays "Unknown" until database lookup resolves participant details. |

### 3. Error Correction Level M
All QR codes are generated with **Error Correction Level `M`** (~15% recovery):
- **Why Level M?** Level `L` (7%) is fragile against smudges or glares on mobile screens, while Level `Q` (25%) and Level `H` (30%) produce significantly denser matrix modules that require higher-resolution cameras and sharp focus. Level `M` is the optimal industry standard for event badges and mobile screens.
- **Payload Size Guard:** EventFlow warns in server logs whenever a generated QR string exceeds 400 characters, ensuring barcode density remains scan-friendly.

### 4. Scan Validation Flow & Statuses
When a QR code is scanned (`POST /api/scan`):
1. **Signature Verification:** Verified via HMAC-SHA256. Invalid signatures return `status: "invalid_qr"`.
2. **Backward Compatibility:** If `QR_ACCEPT_LEGACY=true` (default), valid legacy UUID tokens are accepted via database fallback lookup.
3. **Database Load:** Attendee record is always loaded from PostgreSQL by `pid`. The backend **never trusts client or payload claims** for authorization decisions.
4. **Event Scoping:** If the participant's `event_id` or QR payload `eid` does not match the checkpoint's event, the scan is rejected with `status: "wrong_event"`.
5. **Time Window & Eligibility:** Checkpoint scanning hours and certificate eligibility flags are checked (`status: "outside_time"`, `status: "not_eligible"`).
6. **Duplicate Check:** Duplicate scans are rejected with `status: "duplicate"`.
7. **Success:** Valid check-ins return `status: "ok"`.

Responses include:
```json
{
  "status": "ok",
  "eventName": "TechSummit 2026",
  "participantId": 104,
  "name": "Jane Doe",
  "phone": "98XXXXX210",
  "checkpointName": "Main Entry",
  "at": "2026-11-04T10:15:30Z",
  "message": "Success"
}
```
Phone numbers are consistently masked (`98XXXXX210`) for privacy.

### 5. Admin QR Endpoints
- `GET /api/events/:eventId/participants/:id/qr.png` — Single participant QR PNG (400x400).
- `GET /api/events/:eventId/qr-cards` — All QR card images (Base64 data URLs) for the event.
- `GET /api/events/:eventId/qr-cards.pdf` — Printable A4 PDF sheet (8 badges per page via PDFKit), displaying Event Name, Participant Name, Pass ID, QR image, and phone/email.
- `GET /api/events/:eventId/qr-cards.zip` — ZIP archive of all participant QR codes in PNG format.
- `POST /api/events/:eventId/qr/regenerate` — Re-issues a new QR token after participant details change, recording an entry in `qr_audit_logs`.

## Scaling / changing size
- Participants: import more at any time; no code change.
- Events: create as many events as needed. Each has its own participants, checkpoints, and scan history.
- Days and meals: edit the event configuration later. Checkpoints without scans are regenerated; checkpoints with scans are kept and deactivated so history is never lost.
- Duplicate prevention is a DB UNIQUE(participant_id, checkpoint_id), so parallel scans are safe.
- Time windows use server time in `EVENT_TIMEZONE` (default `Asia/Kolkata`).

## Manual test plan

1. Configure `backend/.env` (including `EVENT_TIMEZONE` and SMTP), then run `npm run seed` and `npm run dev` in `backend`, and `npm run dev` in `frontend`.
2. Log in as admin and confirm the **Events** tab is first. Confirm the two sample events exist; create another event if you want a clean test.
3. Create a 3-day event with 3 meals per day, entry enabled from `08:00` to `12:00`, certificate on day 3, kit enabled, and a custom **T-shirt** checkpoint on day 2.
4. Open the event review/details and verify the generated checkpoints: Day 1–3 Entry, Breakfast/Lunch/Dinner for each day, Day 3 Certificate, Gift / Kit, and T-shirt on day 2.
5. Activate the event, select it in the event switcher, then import `sample-participants.csv`.
6. Confirm the import summary and that participants only appear under the selected event. Re-import the same CSV and confirm duplicates are reported for that event.
7. Create a volunteer, assign Day 1 checkpoints with the select-all shortcut, and log in as that volunteer. Confirm the checkpoint selector shows the event name and checkpoint.
8. Scan a valid participant inside the entry time window (e.g. between 08:00 and 12:00) and confirm success. Scan the same participant/checkpoint again and confirm duplicate prevention still works.
9. Scan outside the entry time window and confirm the result is **Outside time** with the configured window and server time in the message.
10. Re-import the CSV with an invalid email such as `not-an-email`; confirm the row is imported as **Skipped** and no email is sent.
11. Edit the event after scans exist: change the number of days or a meal name. Confirm checkpoints without scans are regenerated/deleted, while checkpoints with scans are kept and shown as inactive. History and exports still include the old scans.
12. Create a second event, import different participants, assign a volunteer, and scan. Confirm participants, checkpoints, dashboard stats, QR cards, and Excel exports are isolated by event. Scan a participant from the first event at a checkpoint in the second event and confirm **Wrong event** is shown.
13. Try deleting an event with scans: it should be blocked and offer **Close** instead. Events without scans can be deleted after confirmation.
14. Duplicate an event and confirm the copy is created as a Draft with the same configuration and fresh checkpoints.
15. Export Excel from the dashboard and confirm the workbook has **Summary**, **Participants**, **Scan Logs**, and **Volunteer Activity** sheets containing only the selected event's data.
16. Use **Send test email** with a real inbox and confirm the sample QR pass arrives. Temporarily set a wrong `SMTP_PASS`, import a new valid row, and confirm the row becomes **Failed** with the error shown in the drawer; restore the password and use **Send QR emails → Retry failed**. Confirm the live progress bar updates, then click **Resend** on one participant and confirm only that participant receives another email. Try starting a second batch while one is running and confirm the API returns 409.

## Deploy
Render, Railway, Fly.io, or any VPS using the root [Dockerfile](Dockerfile) (or the included [render.yaml](render.yaml) Blueprint) + managed PostgreSQL (Render, Neon, Supabase).

Required production environment variables:
- `NODE_ENV=production`
- `DATABASE_URL` (set `DATABASE_SSL=true` for managed Postgres providers)
- `JWT_SECRET` and `QR_SECRET` (strong random secrets, at least 16+ characters; startup fails in production if missing or using placeholder defaults)
- `ADMIN_USERNAME` and `ADMIN_PASSWORD` (strong password used on first migration if no admin exists yet)
- Optional: `TRUST_PROXY=1`, `CORS_ORIGIN=https://your-domain.com`, `EVENT_TIMEZONE=Asia/Kolkata`

Production commands & endpoints:
- `npm run migrate` runs idempotent SQL migrations and initializes the admin account without inserting demo sample events (used automatically by the production `Dockerfile`).
- `npm run seed` seeds sample events and volunteer accounts for development (`SEED_DEMO=true` required if forcing demo data in production).
- Health checks: `GET /healthz` (verifies database connectivity, returns `200` or `503`) and `GET /livez`.
- Always serve over **HTTPS** so mobile volunteer cameras can access `getUserMedia`.

---

## Modern Frontend Design System (Linear / Stripe / Vercel style)

The frontend has been completely redesigned with a modern SaaS aesthetic, clean component architecture, and zero-compromise responsive behavior across light and dark modes.

### 1. Design Tokens (`frontend/src/styles.css`)

- **Color Palette**:
  - **Brand Primary**: Indigo/Violet 10-step scale (`--color-brand-50` through `--color-brand-900`, plus `--color-brand-rgb: 79, 70, 229` for soft translucency).
  - **Neutral Greys**: Slate/Zinc scale (`--color-neutral-50` through `--color-neutral-950`).
  - **Semantic States**: Success (Emerald), Warning (Amber), Danger (Rose/Red), Info (Sky/Blue) with 50, 100, 200, 500, 600, 700 tokens.
- **Light & Dark Theme**:
  - Root `:root` maps clean light canvas (`--color-bg: #f8fafc`, `--color-surface: #ffffff`, `--color-border: #e2e8f0`, `--color-text: #0f172a`).
  - `[data-theme='dark']` dynamically re-maps variables to an obsidian slate palette (`--color-bg: #090d16`, `--color-surface: #111827`, `--color-border: #1e293b`, `--color-text: #f8fafc`).
  - Zero `!important` declarations are used. Theme preference persists in `localStorage` (`ef_theme`) and honors OS `prefers-color-scheme` automatically.
- **Typography & Grid**:
  - **Font**: Inter via Google Fonts with `font-display: swap` and system font fallback.
  - **Type Scale**: `--type-xs` (11px) to `--type-4xl` (36px).
  - **Spacing Scale**: 4px baseline grid (`--space-1` to `--space-16`).
  - **Radius Scale**: `--radius-xs` (4px) to `--radius-full` (9999px).
  - **Elevation Scale**: Multi-layered crisp shadow scale (`--shadow-xs` to `--shadow-2xl`).
- **Accessibility & Interactions**:
  - Minimum 44px touch targets on buttons and input fields.
  - Visible focus rings (`:focus-visible` with 2px solid brand color and 2px offset).
  - WCAG AA compliant contrast ratios in both light and dark themes.
  - Respects `prefers-reduced-motion: reduce` by disabling transitions and animations.

### 2. Multi-Device Layout System

- **Desktop (≥ 1024px)**: Fixed left sidebar (`256px`) with brand header, event switcher, navigation links with active indicators, and user profile card with logout. Main content offset with `1200px` content max-width. Sticky topbar displays active event status badge and theme toggle. Hamburger toggle and bottom tab bar are hidden.
- **Tablet (768px – 1023px)**: Compact icon-only sidebar (`72px`) with tooltips on hover. Main content offset with `72px`. Navigation stays uncluttered while maximizing screen real estate.
- **Mobile (< 768px)**: Sidebar shifts to an offscreen slide-in drawer with blur backdrop triggered by topbar hamburger button. Bottom tab bar stays fixed for single-tap navigation between the 5 primary admin views.
- **Small Mobile (< 480px / 320px)**: Stacked single-column layouts, fluid padding, zero horizontal scroll on all screens.

---

## Responsive & Theme Verification Checklist

| Screen / Page | Mobile (320px / 375px) | Tablet (768px) | Desktop (1024px / 1440px) | Light Mode | Dark Mode |
| --- | :---: | :---: | :---: | :---: | :---: |
| **Login** | [x] Full-width form card, mobile brand mark, show/hide password, touch-friendly submit | [x] Centered form container with theme toggle | [x] Split layout with branded gradient showcase & feature pills | [x] Crisp white cards, rich brand gradients | [x] Obsidian panel, high-contrast inputs |
| **Admin Dashboard** | [x] 1-2 col KPI cards, stacked collapsible days, live activity feed | [x] 2 col KPI grid, side-by-side dashboard layout | [x] 4 col KPI grid, side-by-side checkpoint progress and live feed, scan volume bar chart | [x] Soft neutral cards, emerald/amber progress indicators | [x] Deep slate elevation, glowing pulsing live indicator |
| **Events (Manage)** | [x] Stacked event cards, touch actions | [x] 2-col responsive event grid | [x] Multi-column grid with metrics, activate/edit/duplicate/close actions | [x] Clean status badges (Draft / Active / Closed) | [x] High-visibility status chips and borders |
| **Event Wizard** | [x] Horizontal scroll stepper, single-col fields, sticky footer | [x] Clean 2-col form grid, live preview | [x] 6-step wizard, 3-col form grid, categorized live checkpoint preview | [x] Clear active step highlighting | [x] Accessible step indicators & contrast |
| **Participants** | [x] Stacked participant cards (no table overflow), search bar, filter chips | [x] Data table with sticky header, compact spacing | [x] Full data table with avatar, contact cell, status badge, resend/history actions | [x] Zebra hover rows, crisp email badges | [x] Dark hover states, clear badge text |
| **CSV Import & Drawer**| [x] Drag/drop zone with choose button, bottom sheet history drawer | [x] Responsive dropzone, slide-over timeline drawer | [x] Full dropzone with upload progress bar, side drawer with scan timeline | [x] Dashed border, emerald completion bar | [x] High-contrast dropzone & timeline dots |
| **Staff (volunteers)** | [x] Day groups with select-all chips, volunteer cards, confirm modal | [x] 2-col volunteer cards, compact selector | [x] 3-col volunteer cards, clean assignment form, custom ConfirmDialog | [x] Selected chips highlight in indigo tint | [x] Selected chips glow in brand indigo |
| **QR Cards** | [x] Single-column card preview, print button | [x] 2-column card preview | [x] 3-column card preview (12 per A4 sheet) | [x] Crisp QR codes on white cards | [x] Passcards retain white QR box for legibility |
| **QR Cards Print** | [x] UI chrome hidden | [x] UI chrome hidden | [x] Clean 3x4 print grid, 12 per page, zero headers/footers | [x] Optimized for PDF / A4 print | [x] Always forces black-on-white print output |
| **Volunteer Scanner** | [x] Mobile-first viewfinder, corner brackets, animated laser line, bottom sheet result | [x] Centered scanner shell, landscape-ready | [x] Centered scanner card, manual token entry | [x] Green/amber/red result cards with vibration | [x] High-contrast camera frame and bottom sheet |

