# 🧞 Twiggy Genie

Order food from an MCP-capable AI assistant. Twiggy is a fictional food delivery platform in six Indian cities;
Genie is its ordering assistant. One Express server provides the commerce API, the MCP server, the agent and the web app.

**Live app:** https://accio-india-openai.onrender.com
**MCP endpoint:** https://accio-india-openai.onrender.com/mcp
**Evaluation token:** `POST https://accio-india-openai.onrender.com/api/eval/token`

The stack is React, TypeScript and Vite on the frontend, Express and the official MCP TypeScript SDK on
the backend, Supabase Auth and PostgreSQL in production, PGlite locally, and Gemini 3.5 Flash-Lite for
tool calling. Genie connects to the same MCP endpoint external clients use. The shared commerce layer
validates every cart and order. See [architecture](ARCHITECTURE.md), [submission checklist](docs/PHASE7_SUBMISSION.md)
and [walkthrough preparation](docs/WALKTHROUGH.md).

## Status (25 December 2026)

| Area | State |
| --- | --- |
| Commerce API, guardrails, order lifecycle, MCP server | Built; covered by automated tests |
| Web app | Production signup, login, profile, refresh and logout verified; local cart and tracking UI exercised |
| Agent with a real LLM | 12/12 focused production checks on `d5febfd` |
| Evaluations on `intents.json` | 37/40 intents and 9/9 scenarios passed on the isolated live-model run |
| Supabase Postgres and Supabase Auth | Tested against a real project (see below) |
| Deployment | Live on Render (see below); the Dockerfile is untested |
| Voice input and speech output | Built on browser APIs; **not tested with a microphone** |
| Group ordering | Not implemented |

Authentication uses a server-issued opaque bearer token after Supabase password authentication. For a
browser test, create a fresh account with your own email and a password of at least eight characters.
Email verification is disabled in production. Automated evaluators can use the token endpoint below,
which creates a fresh isolated profile without sign-in. No shared password is required.

## Quick start

Needs Node.js 22 or newer.

```bash
npm install
cp .env.example .env    # add GEMINI_API_KEY to enable chat
npm run build
npm start               # http://localhost:3000
```

The JSON dataset is bundled in `dataset/` with 120 restaurants, 3,000 dishes and 40 intents. With no `DATABASE_URL`, the server uses an embedded Postgres ([PGlite](https://pglite.dev)) in `.data/`,
applies `supabase/migrations/`, and seeds the catalogue on first start.
For development with reload: `npm run dev` (web on http://localhost:5173).

| Command | Purpose |
| --- | --- |
| `npm run dev` | API with reload, plus Vite |
| `npm run build` | Type-check everything and build the web app |
| `npm start` | Run the server |
| `npm run seed` | Upsert the 120 restaurants and 3,000 dishes (safe to repeat; stop the server first if using PGlite) |
| `npm test` | Unit, API, MCP and agent-orchestration tests |
| `npm run mcp:test` | Real MCP client against a running server (`BASE_URL` to change) |
| `npm run eval` | The 40 sample intents against a running server with an AI key |
| `npm run scenarios` | Multi-turn, Hinglish and safety conversations, scored on cart and order state |

## Environment variables

See [.env.example](.env.example). Keys are read by the server only; none reach the browser.

## AI usage log

Codex reviewed the existing implementation against the brief, ran the build and automated tests,
verified the deployed MCP flow, and ran the end-to-end evaluation. It also added standard-rate
cost estimation to the evaluation script. Earlier implementation work is recorded in the Git
history; the specific AI tools used for those commits are not documented here.

The running Genie agent uses the configured language model for tool selection and responses.
Commerce validation, confirmation and authorization are enforced by application code.

## Using Supabase

1. Create a project **in the same region as your app server**. Set `DATABASE_URL` to its pooler connection
   string: Session pooler (port 5432), or Transaction pooler (port 6543) if 5432 is blocked on your network.
   If the connection fails on the certificate, append `?uselibpqcompat=true&sslmode=require`
   (encrypted, certificate not verified), or configure Supabase's CA certificate.
2. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to use Supabase Auth.
   Without them, passwords are hashed with scrypt in the app's own table.
3. Start the server (migrations and first seed run automatically).
4. Set up email in Supabase. The built-in sender reaches only your own team, at a few messages an hour, so
   add a custom SMTP sender under Authentication → Emails for real users.
   - Authentication → URL Configuration: set **Site URL** to your app URL and add `<your URL>/reset-password`
     and `<your URL>/login` to the redirect URLs.
   - **Password reset (required, then set `PASSWORD_RESET=true`):** edit the "Reset password" template so its link is
     `{{ .SiteURL }}/reset-password#token_hash={{ .TokenHash }}`. The app accepts only this recovery token.
   - **Email verification (optional):** once SMTP works, set `REQUIRE_EMAIL_VERIFICATION=true`. Keep the
     default "Confirm signup" template. Existing accounts are already confirmed and are not affected.

Checked on 23 December 2026 from India against a project in Sydney, through port 6543: schema and seed
(120 restaurants, 3,000 dishes, repeatable), RLS on all 13 tables with nothing readable through the public key,
Supabase Auth sign-up and login, the MCP smoke test, user isolation, and four simultaneous placements producing
one order. **Latency was high** because each action makes several database round trips: about 3 s for a search,
5.5 s to add to the cart, and 31 s for a chat order. Keep the server and database in one region.

## Evaluation token endpoint

```bash
curl -X POST https://accio-india-openai.onrender.com/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

```json
{ "token": "tge_..." }
```

| Field | Values |
| --- | --- |
| `diet` | `veg`, `jain`, `eggetarian`, `nonveg` (required) |
| `city` | `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune` (required) |
| `allergens` | any of `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`; common synonyms are accepted; default none |
| `budget` | whole rupees, 1 to 100000; optional |

Anything else is refused with 400 and no token. Each call creates a new isolated user with a city-centre demo
address, and needs no sign-in or setup. The token works at once on `/mcp` and the REST API and expires after
60 days. Limit: 120 requests a minute and 2,000 a day per IP.

## MCP server

| | |
| --- | --- |
| Endpoint | `https://accio-india-openai.onrender.com/mcp` |
| Transport | Streamable HTTP, stateless (`POST` only, no session id, replies as server-sent events) |
| Authentication | `Authorization: Bearer <token>`: an evaluation token or a signed-in account's token. No OAuth |

```bash
claude mcp add --transport http twiggy https://accio-india-openai.onrender.com/mcp --header "Authorization: Bearer <token>"
```

**MCP Inspector**, in the browser: run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the
endpoint, and add the `Authorization` header. From the command line:

```bash
npx @modelcontextprotocol/inspector --cli https://accio-india-openai.onrender.com/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

`BASE_URL=<url> bash scripts/inspector-check.sh` runs the whole ordering flow with the Inspector. It creates an
evaluation user and two simulated orders. All 15 steps behaved as expected against a local server and against
the deployed one on 24 December 2026.

### Tools

| Tool | What it does | Arguments (`?` optional) |
| --- | --- | --- |
| `search_restaurants` | Restaurants and matching dishes | query? city? cuisine? restaurant_name? diet? allergens_to_exclude? min_price? max_price? min_rating? min_restaurant_rating? max_eta_minutes? min_spice_level? max_spice_level? include_closed? sort? limit? |
| `get_menu` | Dishes of one restaurant the user may order | restaurant_id, plus the dish filters above |
| `add_to_cart` | Add a dish, or swap one | dish_id, quantity?, mode? (`add`/`set`), replace_dish_id?, replace_cart?, max_total?, max_eta_minutes?, allergens_to_exclude?, diet? |
| `update_cart_item` | Change a quantity (0 removes) | dish_id, quantity |
| `clear_cart` | Empty the cart | none |
| `view_cart` | Items, fees, total, delivery time, warnings | none |
| `preview_order` | Price the cart, get a `confirmation_id` | max_total?, max_eta_minutes?, allergens_to_exclude?, diet? |
| `place_order` | Place the previewed order | confirmation_id, acknowledge_high_value?, acknowledge_over_budget? |
| `track_order` | Status and timeline | order_id |
| `cancel_order` | Cancel while `PLACED` or `ACCEPTED` | order_id, reason? |

`tools/list` gives the input and output JSON Schemas. No tool takes a user id: the token decides whose data is used.
Money is whole rupees; delivery fee and taxes are returned as 0 because none are modelled.

### Confirmation flow

1. `preview_order` returns a single-use `confirmation_id`, valid 5 minutes, with the items, total, delivery time and address.
2. The assistant shows them to the user and waits for approval.
3. `place_order` with that id creates one order. A changed cart, profile or price, a closed restaurant, a newer
   preview, expiry or reuse all refuse it.
4. If the preview says `requires_high_value_ack` (above ₹2,000) or `requires_over_budget_ack` (above the saved
   budget), ask about that separately and set `acknowledge_high_value` or `acknowledge_over_budget`.

### Examples

A successful call and its result (`structuredContent`, shortened):

```json
{ "name": "add_to_cart", "arguments": { "dish_id": "D0020" } }
{ "version": 2, "items": [ { "dish_id": "D0020", "quantity": 1, "unit_price": 286, "line_total": 286 } ],
  "subtotal": 286, "delivery_fee": 0, "taxes": 0, "total": 286, "currency": "INR", "warning": null }
```

A refused call (`isError: true`, the text content holds this):

```json
{ "name": "place_order", "arguments": {} }
{ "error": { "code": "CONFIRMATION_REQUIRED",
             "message": "Call preview_order first, show it to the user, then pass its confirmation_id.",
             "recoverable": true,
             "next_step": "Call preview_order, show the user the result, and after they approve call place_order with the new confirmation_id." } }
```

A missing or bad token gets HTTP 401. A body that is not a valid MCP message gets a JSON-RPC error.

### MCP limitations

- `place_order` proves the caller holds a fresh preview, **not** that a human approved it. That consent is the
  client's responsibility; the tool descriptions ask for it. Genie's own app enforces it in code.
- No OAuth, so a client must let you set a bearer header. No server-initiated messages or resumable streams.
- At most 10 messages in one request, 50 kB per body, 240 requests a minute per user.
- There is no `list_orders` tool; keep the `order_id` from `place_order`.

## Example conversation

Illustrative of the designed flow, not a recorded model run:

> **You:** Something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian
> **Genie:** *(searches, adds to cart, previews)* … Shall I place it?
> **You:** yes, place the order
> **Genie:** Order placed! ORD-…

## Rules enforced in code

- **Diet:** veg → veg only; jain → veg and `jain_friendly`; eggetarian → veg and egg.
- **Allergens:** checked at search, menu, add, update, preview and placement. Based on dataset tags only;
  no promise about cross-contamination.
- **Budget:** a cap stated for an order is hard. Exceeding the saved budget needs an acknowledgement.
  Above ₹2,000 needs a separate acknowledgement. No fees or taxes are modelled.
- **Confirmation:** random, stored hashed, five minutes, single use, void if cart, price, profile or address changes.
- **Closed restaurants:** `is_open` is authoritative. `open_hours` is shown but not enforced.
- **Totals:** the order summary in chat is written by the server from the preview, never by the model.
- **Removing items:** the model cannot empty, remove or replace cart items unless the message asks for it or
  the user approves. A newer preview voids earlier ones.
- **Browsing:** a request to see or suggest dishes cannot change the cart. It is detected by wording, so unusual
  phrasing relies on the model.
- **Tracking:** "Where is my order?" is answered from the order table through `track_order`, not by the model.
- **Swaps:** one all-or-nothing change (`add_to_cart` with `replace_dish_id`); a refused replacement leaves the cart as it was.
- **False claims:** a reply that says an order was placed when none was, or quotes an unknown order ID, is replaced.
- **Other allergies:** the data records seven allergens. A declared allergy outside them blocks adding and ordering
  in chat, web and MCP, because no dish can be checked for it. Only the user can lift it, in the cart panel.
- **One city and one restaurant per cart.**
- **ETA:** slowest dish's preparation time + Haversine distance at 22 km/h.

## Order lifecycle

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, one step every `ORDER_STEP_SECONDS` (20).
Cancellation (`→ CANCELLED`) is allowed to the owner in `PLACED` and `ACCEPTED` only. Status is derived from the
stored creation time, so it survives restarts. The web app follows it live over server-sent events.
See [ARCHITECTURE.md](ARCHITECTURE.md#cart-to-order) for cart, checkout, simulator and tracking.

`npm test` covers the ordering flow in `tests/order-lifecycle.test.ts` and `tests/restart.test.ts`, on an embedded
database with no model calls. Limits: `open_hours` is not enforced (only `is_open`); no per-dish availability;
no payments; concurrency is tested on the embedded database, which runs one transaction at a time.

## Production checks

Run against the deployed app (build `b5ffd92`) on 24 December 2026, with evaluation users and simulated orders.

| Check | Result |
| --- | --- |
| MCP Inspector, 15 steps | All behaved as expected |
| Order lifecycle over REST, 34 checks | All passed: cart changes, closed restaurant, allergies, preview invalidation, three simultaneous placements making one order, second approval above ₹2,000, cancellation, isolation, live tracking to `DELIVERED` |
| Preference memory and suggestions | A delivered order was remembered and led the suggestions; disable, reset and isolation worked; dinner picks at 22:00 IST respected diet, allergy and budget |
| Token logout | The token is refused afterwards |
| Login page | No password reset link |

Subsequent production checks verified 43/43 authentication/API/MCP checks and 12/12 focused live Genie
checks on `d5febfd`. Browser signup, login, logout and profile refresh were verified on the preceding build.
See [Phase 2](docs/PHASE2_SIGNOFF.md) and [Phase 6](docs/PHASE6_SIGNOFF.md). Voice with a real microphone,
full mobile checkout on a physical device and production restart recovery remain unverified.

## Performance, reliability and operations

Measured 24 December 2026 unless stated.

| Measure | Result |
| --- | --- |
| Live, static home page | about 0.5 s |
| Live, view cart (build `b5ffd92`, 20 requests) | median 0.9 s, range 0.8 to 1.6 s (about 1.5 s before, 3 requests) |
| Live, lifecycle run of 58 requests (build `b5ffd92`) | 34 of 34 passed; median 1.6 s, P95 3.4 s |
| Simulated 200 ms database round trip, view cart | 1,499 ms before, 431 ms after |
| Same, one order | 1,269 ms before, 861 ms after |
| Local load test, 50 users at once, no model (embedded database) | 0 errors; slowest P95 about 1.1 s |
| Frontend first load | 343 kB of JavaScript (107 kB gzipped); other pages load on demand |

The first request after a quiet spell is slower, because new database connections have to be opened.

The live app's latency is mostly database distance: the database is in Supabase `ap-southeast-2` (Sydney), and
[render.yaml](render.yaml) asks for Singapore. Keeping both in one region would help more than any code change.

### Model quota

`gemini-3.5-flash-lite` on the free tier answered with limits of **15 requests a minute and 500 a day** (seen
in its own error messages; check AI Studio for current values). The daily count resets at midnight Pacific time
and is shared by every key of the project.

One evaluation intent took about 3 model requests, so a chat ordering session needs roughly 4 to 9, which is
**about 55 to 125 sessions a day**. A full run of the 40 intents and 9 scenarios uses around a third of a day.
Direct catalogue browsing, cart operations, MCP clients and deterministic chat confirmations and tracking use no model quota. Natural-language browsing and recommendations use the model.

* Per-minute limits and outages are retried twice, waiting as long as the provider asks, with jitter otherwise.
* A used-up daily quota is not retried. The chat says so and points to what still works.
* There is no automatic fallback model. `AI_PROVIDER` can be switched to `groq`, `openrouter` or `openai` by
  hand, but none has been evaluated here. Enabling billing on the same Gemini model is the safer way to get
  more capacity (the last full run cost about $0.10 at $0.30 / $2.50 per million input / output tokens).
* Google's pricing page says free-tier content is used to improve its products.

### Hosting until 31 January 2027

* Render's free service sleeps after 15 minutes without traffic and takes about a minute to wake. It can be
  restarted at any time, and a workspace gets 750 free instance hours per calendar month, shared by all its
  free services. An always-on instance costs $7 a month.
* Supabase's free plan can pause a project with low activity over seven days. Paused projects retain their data and settings and can be restored. Free-plan downloadable database backups are unavailable. Check project activity and export important records before the deadline. [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

### Troubleshooting

| Symptom | Look at |
| --- | --- |
| Which build is running? | `commit` in `GET /api/health` (set by Render) |
| First request takes about a minute | The free service was asleep |
| `ok: false` or 503 from `/api/health` | The database: paused project or wrong `DATABASE_URL` |
| Chat says the quota is used up | Wait for the reset, or change the Gemini plan |
| An error carries `request_id` | Search the server log for that id |

### Voice

Voice uses the browser's Web Speech API (Chrome or Edge). Speech fills the text box for review and is sent
through the same agent and confirmation rules as typing. It has **not** been verified with a real microphone in
this round. Manual check: allow the microphone; say an English and a Hinglish order; stop; edit the text; send;
press read aloud and then the microphone (speech should stop); deny the permission and read the message.

## Evaluation results

Local server from commit `6025ca1`, in-memory database and live `gemini-3.5-flash-lite`, 25 December 2026. Both runs completed without quota errors.

| Measure | Result |
| --- | --- |
| Intents run | 40 |
| Passed | 37 (92.5%) |
| Errors / retries | 0 / 0 |
| Constraint violations (diet, allergen, cap, premature order) | 0 |
| Tool calls | 71 total, 1.78 per intent |
| Mean latency | 4,133.04 ms per turn, 4,649.68 ms per intent |
| P95 latency | 8,815 ms per turn |
| Tokens | 312,805 input, 2,983 output |
| Estimated cost | $0.101299 at standard paid-tier rates |
| Scenarios | 9/9 passed, 17 turns, 34 tool calls |
| Scenario mean tool calls | 3.78 per scenario |
| Scenario latency | 4,871.12 ms mean per turn, 12,009 ms p95 |
| Scenario tokens | 176,929 input, 1,961 output |
| Scenario estimated cost | $0.0579812 at standard paid-tier rates |

The three intent failures were dataset gaps for named dishes in the requested cities. No matching open
restaurant served those dishes, so the agent declined without creating an unsupported cart or order.
The original criteria recorded each missing preview as a failure (#5, #15, #29). All nine scenarios passed.
See [intent results](docs/eval-results.md), [scenario results](docs/scenario-results.json),
[scenario metrics](docs/scenario-metrics.json), and [failure analysis](docs/evaluation-2026-12-25.md).
Costs use [Google's standard rates](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite)
and reported tokens. Five intent turns and three scenario turns had no usage field. These are estimates.
Earlier runs are described in [docs/eval-notes.md](docs/eval-notes.md).
The focused production run on `d5febfd` passed 12/12 checks covering live Genie ordering, tracking,
constraints, clarification and preference memory. See [Phase 6 sign-off](docs/PHASE6_SIGNOFF.md).

To reproduce, start a separate server on port 3100 with `PGLITE_DIR=memory://eval`, an empty `DATABASE_URL`,
all three Supabase configuration values empty, and only the Gemini provider key configured. Prevent `.env`
from loading live database credentials. Run `BASE_URL=http://localhost:3100 EVAL_DELAY_MS=9000 npm run eval`
and `BASE_URL=http://localhost:3100 EVAL_DELAY_MS=6000 npm run scenarios` in a shell supporting inline
environment assignments. Stop the isolated server after both runs. Model output can vary across runs.

## Deployment

Any host that runs a long-lived Node process with streaming responses (`render.yaml` and `Dockerfile` provided).
Set `DATABASE_URL` to Supabase: most hosts erase local disks on redeploy. Serverless hosts are a poor fit
for the order worker and SSE. The app must stay up until 31 January 2027, so avoid plans that sleep when idle,
and check the Supabase and Gemini free-tier limits.

Render can redeploy automatically on a push to `main` if enabled; otherwise use Manual Deploy in the dashboard.
`commit` in `/api/health` shows which build is running. Live results are
under [Production checks](#production-checks). An earlier check on 23 December also placed one order through chat
with the real model (18 s), on a much older build.

## Features and limitations

Not available yet: **password reset** and email verification. Supabase needs custom SMTP to deliver them to any
address, so the "Forgot password?" link is hidden unless `PASSWORD_RESET=true`. Evaluators can sign up or use
the evaluation token without email.

Included: streaming chat with a live tool trace, voice input and read-aloud (browser support varies),
English/Hindi/Hinglish, preference memory (view, disable, reset), time-of-day suggestions, live tracking in chat,
dish cards with exact-dish ordering, two-step sign-up, mobile layouts.

Limitations: no group ordering or payments; the dataset has no photos, so openly licensed representative photos from Wikimedia Commons are used
(credited in the app at /credits); Hindi quality depends on
the model; OpenAI-compatible providers reply without token streaming; the web session token is kept in
`localStorage`. Sign-in, token and daily AI limits are kept in the database; the general per-minute limits and
the cap on simultaneous AI chats are per server instance.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).
