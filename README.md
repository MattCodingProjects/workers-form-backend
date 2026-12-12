# Workers Form Backend

A self-hosted form backend on Cloudflare Workers, in the style of Web3Forms. Static websites point an HTML form at it; it stores every submission in D1, emails the site owner, filters spam, and optionally forwards leads to a downstream CRM. Each site owner manages their forms and submissions in a private dashboard.

> Public snapshot of a private repository. Internal planning docs, runbooks and deployment details were removed, and personal and client details were replaced with placeholders.

It served the contact and booking forms of several small business websites.

## What it does

- **Drop-in form endpoint**: `POST /api/submit` accepts any fields, as form-encoded or JSON. A hidden `access_key` identifies the form. Browsers get a 303 redirect (to a hosted thank-you page or a validated `redirect` URL); JSON callers get `{"success": true}`.
- **Store first, then notify**: the submission is written to D1 before the email is attempted, so a mail failure never loses data. The submitter's `email` becomes the notification's Reply-To.
- **Spam filtering** with three generic rules (honeypot field, links in any field, the same long text pasted into 3+ fields). Spam is stored and flagged, never deleted, never emailed or forwarded, and can be rescued from a Spam tab. The sender always sees success.
- **Booking forms**: forms listed in `BOOKING_ACCESS_KEYS` take a time slot (weekdays, 09:00 to 19:30 SAST, 30-minute steps, 2 hours to 31 days ahead). `GET /api/slots` returns taken slots; a clash returns `409`.
- **CRM forwarding**: per-form forwards, gated on access key and a configured secret, that map fields and POST them to a downstream CRM (one with a bearer token, one with a shared-secret header).
- **Dashboard** (vanilla JS SPA): create and delete forms, view, mark read, delete and spam-toggle submissions, export CSV.

## Architecture

```
 website <form> ──► POST /api/submit ──► detectSpam ──► D1 (submissions)
                         │                                   │
                         │   (non-spam only, via waitUntil)  │
                         ├──► SMTP notification (Gmail)      │
                         └──► CRM forward(s)                 │
                                                             │
 owner browser ──► static SPA (Workers assets) ──► /api/forms, /api/submissions (session cookie)
```

One Worker built on Hono (`src/index.ts`):

| Path | File | Purpose |
|---|---|---|
| `POST /api/submit` | `src/routes/submit.ts` | Public form endpoint (CORS `*`) |
| `GET /api/slots` | `src/routes/slots.ts` | Taken booking slots for a date |
| `POST /api/login`, `/api/logout`, `GET /api/me` | `src/routes/auth.ts` | Cookie sessions |
| `/api/forms...` | `src/routes/forms.ts` | Forms CRUD, scoped to the user |
| `/api/forms/:id/submissions[.csv]`, `/api/submissions/:id...` | `src/routes/submissions.ts` | List, mark read, spam toggle, delete, CSV |
| `GET /api/health` | `src/index.ts` | Health check |
| static | `public/` | Dashboard SPA and thank-you page |

Supporting modules: `src/auth.ts` (hashing, sessions), `src/spam.ts`, `src/booking.ts`, `src/email.ts`, `src/crm.ts`. Schema in `migrations/` (users, forms, submissions, plus spam columns).

## Stack

TypeScript, Cloudflare Workers, Hono 4, Cloudflare D1 (SQLite), Workers static assets, worker-mailer (SMTP over STARTTLS), Wrangler 4. Tests: Vitest 3 with `@cloudflare/vitest-pool-workers`.

## How it ran in production

- Deployed with `npm run deploy` (`wrangler deploy`) as a single Worker with a D1 binding and a static assets binding, configured in `wrangler.jsonc`.
- Schema changes applied with `wrangler d1 migrations apply`.
- Secrets set with `wrangler secret put`; non-secret form keys kept as `vars` in config so a deploy never drops them.
- Notifications sent through Gmail SMTP with an app password.
- No public signup: dashboard accounts were provisioned with `scripts/create-user.mjs`.

## Security and reliability

- **Passwords**: PBKDF2-SHA256, 100,000 iterations, random 16-byte salt, via WebCrypto.
- **Sessions**: HMAC-SHA256 signed tokens with an embedded expiry (30 days), in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie.
- **Tenant isolation**: every dashboard query is scoped by `user_id`, including writes on individual submissions.
- **Atomic bookings**: the availability check and the insert are one `INSERT ... SELECT ... WHERE NOT EXISTS` statement, so two simultaneous requests cannot both take a slot. Spam never holds a slot.
- **Failure isolation**: the email and each CRM forward run in their own `waitUntil` with their own `.catch`, so an SMTP or CRM outage never affects storage or the visitor's response.
- **Redirects** only follow `http` or `https` URLs; anything else falls back to the thank-you page.
- **Forward hygiene**: forwarded fields are validated (email and phone patterns, length caps) so one bad field does not get the whole lead rejected downstream.

## Testing

Vitest running inside the real Workers runtime (`@cloudflare/vitest-pool-workers`), with D1 migrations applied before each run. 12 test files in `test/` cover auth utilities and API, forms and submissions APIs, submit, spam, booking rules and booking submits, slots, email and CRM mapping.

```bash
npm test           # runs files serially
npm run test:watch
```

## Run it locally

```bash
npm install
npx wrangler d1 migrations apply form-submit --local
node scripts/create-user.mjs "<name>" <email> <password>    # local D1
npm run dev                                                  # http://localhost:8787
```

Put local secrets in `.dev.vars` (git-ignored). Variables:

- Secrets: `SESSION_SECRET` (required), `SMTP_USER`, `SMTP_PASS` (email is skipped when unset), `CRM_TOKEN`
- Vars in `wrangler.jsonc`: `CRM_ACCESS_KEY`, `BOOKING_ACCESS_KEYS`
- The second CRM forward has its own access-key var and secret; see the `Env` type in `src/index.ts`
- Binding: `DB` (D1)

Then point a form at it:

```html
<form action="http://localhost:8787/api/submit" method="POST">
  <input type="hidden" name="access_key" value="<form access key>">
  <input type="text" name="botcheck" style="display:none" tabindex="-1" autocomplete="off">
  <input name="name"> <input name="email" type="email"> <textarea name="message"></textarea>
  <button>Send</button>
</form>
```

Built by Matt Jacobson.
