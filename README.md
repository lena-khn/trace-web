# Trace Web App

The full Trace dashboard in the browser. It's a standalone Vite + React + TypeScript site with
its own repository and its own deployment (Vercel, `https://tracemoney.app`).

The Web App doesn't have its own backend. It uses the **existing Trace Supabase project**: the same
Auth (Google sign-in), database, row-level security, Edge Functions and Gmail scanning as the phone
app and the Trace Chrome extension. One Trace login works in all three.

## What's in it

| Page | Route | Plan |
| --- | --- | --- |
| Overview: spending, next 7 days, savings | `#/overview` | Free |
| Subscriptions: search, sort, Active / Unconfirmed / Ended / All, inbox filter | `#/subscriptions` | Free |
| Subscription detail, Cancel (verified route) or Review, "I've cancelled it" | `#/subscriptions/<id>` | Free |
| Upcoming charges | `#/upcoming` | Free |
| Free trials | `#/trials` | Free |
| Payments and bank charges | `#/payments` | Free |
| Alerts (Gmail problems, failed payments, cancellations; renewal / trial / price alerts are Paid) | `#/alerts` | Free + Paid |
| Gmail accounts: connect, reconnect, disconnect | `#/accounts` | Free = 1 inbox, Paid = more |
| Savings history + CSV export | `#/savings` | Paid |
| Plans (prices and limits read from the server) | `#/plans` | – |

Plans and limits are **enforced by the backend** (`plan_limits`, `plan_prices`, `get_my_plan`,
`can_connect_gmail`, row-level security), not by this site. **There's no checkout yet.** No web
payment provider is connected, so the Plans page shows Paid without a buy button.

## Project layout

| Path | What it is |
| --- | --- |
| `src/App.tsx`, `src/pages/` | The site: layout, sidebar, pages |
| `src/*.ts` | Web-only logic: routing, sign-in, Gmail connect, plans, payments, savings, alerts |
| `src/supabase.ts` | Supabase client (PKCE, session in this site's storage) |
| `src/shared/` | Trace design system (`styles/tokens.css`, `styles/app.css`, `components/ui.tsx`, `Icon`) and data code, copied from the Trace Chrome extension so both look and count the same |
| `src/appLib/` | Two pure helpers copied from the Trace phone app (`activity.ts`, `failedPayments.ts`) |
| `public/` | Icons |
| `tests/` | Vitest tests |
| `preview.html`, `src/preview.tsx` | Dev-only layout preview with labelled SAMPLE DATA. It isn't part of the build |
| `vercel.json` | Vercel build settings, SPA fallback (needed for `/gmail-connected`), security headers |

`src/shared` and `src/appLib` are **copies**. If you change the design or data rules in the
extension, copy the change here too (and the other way round).

## Setup

Requirements: Node 22+ and npm.

```bash
npm ci
cp .env.example .env      # then fill in the two public values
npm run dev               # http://localhost:8082
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server on port 8082 |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serves `dist/` on port 8082 |
| `npm run typecheck` | TypeScript |
| `npm test` | Vitest |
| `npm run check` | typecheck + test + build |

### Environment variables

| Name | Value | Secret? |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL | No (public) |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable / anon key | No (public; RLS protects data) |
| `VITE_TRACE_EXTENSION_ID` | The Trace Chrome extension's ID, for **Continue as** on the sign-in page (development ID `bdmdbdgnidbjhfleaiaaihdbpgjhpedn`; use the Chrome Web Store ID once published). Unset = no Continue as | No (public) |
| `VITE_GOOGLE_CLIENT_ID` | Trace's Gmail Connector OAuth client ID, for **Continue with Google** in one window (sign in + connect that Gmail). Needs this site in the client's Authorized JavaScript origins. Unset = two-step sign-in | No (public) |

**Continue as:** when the Trace extension is installed and signed in, the sign-in page offers
"Continue as <email>". The extension asks the backend's `web-handoff` function for a single-use,
short-lived code, and this site exchanges it for its own session. No token is put in a link. It
only works if the extension's manifest lists this site in `externally_connectable` (the extension
build does this for `https://tracemoney.app`).

All values are built into the JavaScript that every visitor downloads. **Never** put the
`service_role` key, a Google client secret, Gmail tokens or any other secret in a `VITE_` variable.
`.env` is git-ignored. Only `.env.example` is committed.

## Deploy to Vercel on tracemoney.app

1. Vercel → **Add New… → Project** → import this GitHub repository.
   Vercel reads `vercel.json` (framework Vite, `npm ci`, `npm run build`, output `dist`).
2. **Settings → Environment Variables** (Production and Preview): add `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY` and `VITE_TRACE_EXTENSION_ID`. Then deploy (or redeploy after changing
   them: values are built in).
3. **Settings → Domains**: add `tracemoney.app` (and `www.tracemoney.app` redirecting to it).
   The domain uses third-party nameservers, so add the DNS records Vercel shows at your DNS provider
   (an `A` record for `@` and a `CNAME` for `www`), or switch the nameservers to Vercel. Wait until
   Vercel shows the certificate as valid.
4. Check that `https://tracemoney.app/` loads, that **Sign in with Google** returns to the site, and
   that `https://tracemoney.app/gmail-connected` loads instead of returning a 404.

### Backend allow lists (shared Trace backend, one-time)

Google sign-in and Gmail connect only return to addresses the backend allows:

- Supabase → Authentication → URL Configuration → **Redirect URLs** must include
  `https://tracemoney.app/**`.
- Edge Function secret **`GMAIL_APP_RETURN_URLS`** (comma-separated) must include
  `https://tracemoney.app/gmail-connected`. Setting this secret replaces the whole list, so keep
  every existing entry (app, extension, localhost).

If you also serve a `www.` address or another domain, add it to both lists the same way.

## One-step Google sign-in

**Continue with Google** opens one Google window that asks for sign-in and read-only Gmail together.
The page gets a one-time code (Google Identity Services popup), the backend's `google-signin`
function exchanges it and returns Google's ID token (signed in with `signInWithIdToken`) plus a
single-use handle, and `gmail-account { action: 'link_signin' }` connects that inbox under the
plan's rules (Free: that one inbox; Pro: more under Gmail accounts). Google's access and refresh
tokens never reach the browser. If Gmail is unticked, the user is signed in and sees Connect Gmail.

## How it shares one account with the Chrome extension

Both projects sign in to the same Supabase project with Google, so a user is the same `auth.users`
row everywhere. Gmail inboxes (`gmail_accounts`), subscriptions and plans belong to that user, so
whatever the extension connects shows here, and the other way round. The extension's
**Open Full Dashboard** button opens `https://tracemoney.app/#/overview`.

## Security

- Gmail OAuth tokens never reach the browser. They stay in the backend (`gmail-oauth-callback`).
- Sign-in uses PKCE. No tokens are ever put in a link.
- Every read goes through row-level security, so a user only ever sees their own rows.
