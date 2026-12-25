# Phase 2 authentication and security audit

## Scope and evidence

Production was checked at `https://accio-india-openai.onrender.com/` on 25 December 2026. Health
reported commit `6025ca1`, which also matched GitHub `main` at inspection. Local `main` was
`df09d27` before the corrections below. No production configuration, SQL, credentials or deployment
was changed. Tests used synthetic accounts and evaluation users only. The simulated order was cancelled.

## Production and browser verification

- Browser signup completed with a new synthetic account without email verification. Loading states
  disabled the submit button. The app navigated to the signed-in home page.
- A separate API registration returned 201. A read-only query matched its application profile to a
  confirmed Supabase Auth user. Duplicate registration returned a generic 400. Invalid email, short
  password and missing fields returned 400.
- Valid password login succeeded in the browser and API. Wrong password and unknown email returned
  the same 401 message. The browser showed the friendly error. Empty and malformed login inputs
  returned 400. Production rate limits were not stress-tested.
- Browser logout returned to login. Direct navigation to the protected profile redirected to login;
  logging back in returned to the requested profile. Profile values survived a browser refresh.
- All four diets, profile validation and preference settings were checked through the API. Changing
  a profile from non-veg to veg produced a cart warning and a 409 `DIET_CONFLICT` on preview.
  Suggestions respected the updated diet, peanut exclusion and budget.
- Two fresh evaluation tokens represented separate users. A client-supplied user ID did not change
  the other profile. Cart, conversation, confirmation, order and tracking access were isolated.
  Cross-user tracking subscriptions returned 404. Valid MCP authentication listed all 10 tools,
  while an invalid bearer returned 401. Logged-out application tokens were rejected.
- The bounded API audit recorded 42 successful checks and one broad-grant finding. The browser
  verification covered one account. Account switching in the browser and live token expiry were not
  forced. Expiry, revocation, session limits and rate limiting were exercised locally.

## Sessions and recovery

The browser stores an opaque application bearer in `localStorage`. The database stores its SHA-256
hash and expiry. Logout revokes the current token; other sessions remain valid. Password recovery,
when enabled, revokes all application sessions. JavaScript can access localStorage, so an XSS could
steal a token. No storage redesign was made.

Production reported `password_reset=false` and `email_verification=false`; login showed no reset
link. Direct `/reset-password` displayed a missing/expired-link message. The local correction shows
the unavailable state when disabled and gates the recovery endpoints on the same flag. Recovery
remains available when explicitly enabled with Supabase. No email was sent during the audit.

## Supabase read-only findings

The configured database matched the newly registered production test user. All 14 public application
tables had RLS enabled and zero policies. Public-key REST access returned an empty test-profile
result. A read-only transaction using the `authenticated` role and the test user's claim also saw
zero rows. No public security-definer functions were found. The server uses its database connection
and server-side service-role key for privileged operations.

Both `anon` and `authenticated` retained table grants for SELECT, INSERT, UPDATE, DELETE, TRUNCATE,
REFERENCES, TRIGGER and MAINTAIN. RLS blocked the tested row reads. TRUNCATE is outside RLS, although
ordinary PostgREST table endpoints do not offer TRUNCATE. No destructive operation was attempted.
The Supabase advisor was unavailable through a connected MCP tool.

Recommend removing unnecessary direct grants on the application tables after reviewing the
backend's database role and any future direct-client needs. Proposed SQL for review only, never
executed during this audit.

```sql
REVOKE ALL PRIVILEGES ON TABLE
  public.users, public.auth_tokens, public.profiles, public.restaurants, public.dishes,
  public.carts, public.cart_items, public.order_confirmations, public.orders, public.order_items,
  public.order_status_history, public.conversations, public.messages, public.rate_limits
FROM anon, authenticated;
```

Review default privileges for the actual table-creating role separately. No migration or production
SQL was applied. Obtain approval and verify backend access before applying any grant changes.

## Credentials and code corrections

The public Git history reachable from local refs, including GitHub `main`, was scanned for current
environment secrets and common credential formats. No matches were found in the scanned text blobs
or current frontend bundle. `.env` is ignored and untracked. The Vite configuration uses its default
environment prefix. Server keys remain in server configuration. Public Supabase keys are distinct
from the service-role key. Render logs and historical credentials no longer present in `.env` were
not independently inspected. No credential rotation is indicated by this scan.

Local corrections require a nonblank signup name, enforce the disabled recovery flag, and suppress
raw provider error bodies in logs. Database error logging now uses redaction, including Google key
patterns. These changes are unshipped. Tests were added for name validation, disabled recovery and
log redaction. Existing test account fixtures were updated with names.

Changed files include `backend/src/auth/auth.ts`, `backend/src/agent/llm.ts`,
`backend/src/security/log.ts`, `backend/src/database/db.ts`, `backend/src/index.ts`,
`frontend/src/pages/Auth.tsx`, and the related authentication, security, commerce, MCP and reliability
tests. No environment variables or migrations changed.

## Regression and sign-off

All 211 tests passed across 16 files, with zero failed or skipped. Backend and frontend type checks
and the production build passed. No lint command is configured. Supabase Auth regression tests
use a local fake provider; production signup and login were independently checked as described.

- [x] Fresh production signup and login
- [x] Logout, refresh and protected-route redirect in browser
- [x] Profile persistence and API isolation
- [x] Invalid tokens and MCP authentication
- [x] Evaluation token generation and disabled reset UI availability
- [x] Local tests and production build
- [ ] Review broad database grants and approve any remediation
- [ ] Approve deployment of the local corrections and recheck production

Phase 2 production sign-off remains pending those reviews. No browser cross-account switch or live
expiry test was performed. Synthetic accounts remain in production for audit purposes.
