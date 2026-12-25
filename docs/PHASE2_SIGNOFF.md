# Phase 2 release and permissions review

25 December 2026. Approved authentication commit `b9c76dd` and evaluation documentation commit
`df09d27` were pushed to GitHub main after all 211 tests (16 files) and the production build passed.

## Database access review

Read-only inspection of PostgreSQL 17.12 confirmed that the configured application connection
uses `postgres`, which owns all 14 application tables and `messages_id_seq` and bypasses RLS.
Both `anon` and `authenticated` are non-login roles without BYPASSRLS. `service_role` bypasses
RLS and the application uses its key for Supabase Auth administration. Application data access
runs through the backend's PostgreSQL connection. The browser and MCP clients use application
bearer tokens and Express endpoints.

| Table | Backend access purpose | Direct anon / authenticated access required |
| --- | --- | --- |
| users | Account and evaluation identity | None |
| auth_tokens | Issue, validate and revoke sessions | None |
| profiles | User settings and delivery data | None |
| restaurants, dishes | Catalogue lookup and seeding | None |
| carts, cart_items | Cart read/write and validation | None |
| order_confirmations | Preview and confirmation lifecycle | None |
| orders, order_items | Order placement, listing and tracking | None |
| order_status_history | Lifecycle history | None |
| conversations, messages | User chat history and state | None |
| rate_limits | Persistent request limits | None |
| messages_id_seq | Generate message identifiers | None |

All tables have RLS enabled, zero policies and no forced RLS. Read-only `SET LOCAL ROLE` queries
returned no visible rows across all 14 tables for both public roles. Prior testing with a real
authenticated test identity also returned zero rows. Each public role nevertheless has all eight
table privileges and all three sequence privileges (SELECT, UPDATE, USAGE), granted directly by
`postgres`, without grant options. The ordinary row permissions are ineffective under default-deny
RLS. TRUNCATE and REFERENCES are outside RLS, and sequence privileges allow sequence inspection or
manipulation when accessible through SQL. The unnecessary grants increase the consequences of any
future SQL execution path or erroneous RLS policy. No such public execution path was demonstrated.

## Proposed SQL for review

These statements are intentionally outside the migrations directory. They require separate approval.
They target the existing application-owned objects and public roles only. Preserve `postgres` and
`service_role` grants, Supabase Auth schemas, RLS and default privileges in this change.

```sql
BEGIN;
REVOKE ALL PRIVILEGES ON TABLE
  public.users, public.auth_tokens, public.profiles, public.restaurants, public.dishes,
  public.carts, public.cart_items, public.order_confirmations, public.orders, public.order_items,
  public.order_status_history, public.conversations, public.messages, public.rate_limits
FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON SEQUENCE public.messages_id_seq FROM anon, authenticated;
COMMIT;
```

Rollback restores the observed direct ACLs on PostgreSQL 17, without grant options. Execute as the
object owner (`postgres`) if rollback is needed.

```sql
BEGIN;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE
  public.users, public.auth_tokens, public.profiles, public.restaurants, public.dishes,
  public.carts, public.cart_items, public.order_confirmations, public.orders, public.order_items,
  public.order_status_history, public.conversations, public.messages, public.rate_limits
TO anon, authenticated;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.messages_id_seq TO anon, authenticated;
COMMIT;
```

After an approved permission change, verify table and sequence grants again and repeat the focused
production signup, login, logout, cart, user isolation and MCP checks. No permission SQL was applied.

## Render deployment

Open the service in the Render dashboard. If auto-deploy is enabled, monitor the deployment from
the GitHub push. Otherwise use Manual Deploy, Deploy latest commit, and select `b9c76dd` if choosing
a specific commit. Build command `npm ci --include=dev && npm run build`, start command `npm start`,
health endpoint `/api/health`. Existing environment variables are sufficient. Keep `PASSWORD_RESET`
and `REQUIRE_EMAIL_VERIFICATION` false. Verify the health endpoint reports `b9c76dd` and database true.

References: [Supabase API grants](https://supabase.com/docs/guides/api/securing-your-api),
[PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html),
[Render deploys](https://render.com/docs/deploys).

## Release status

GitHub `main` advanced to `d5febfd`, which includes both approved commits. Following the manual
deployment, Render health returned HTTP 200, database true and commit `d5febfd`.

The focused production API and MCP run completed with **43/43 checks passed**, zero failures.
Fresh signup and password login, blank-name rejection, disabled recovery endpoints (501), invalid
credentials, profile persistence, bearer revocation, evaluation-token creation, cross-user cart,
conversation, order confirmation, tracking and subscription isolation all passed. The SDK listed
all 10 MCP tools and rejected an invalid bearer. The test order was cancelled. Direct browser
navigation to `/reset-password` showed “Password reset unavailable” and a login link.

Authentication release verification is complete. Database permissions remain subject to separate
approval. No permission-changing SQL was executed. The earlier browser signup and session tests
were conducted on the predecessor build; this release's focused signup and login checks used REST.
