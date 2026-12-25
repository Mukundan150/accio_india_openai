# Architecture

```mermaid
flowchart TD
  Web[React web app] -->|REST + SSE| API[Express routes]
  Web -->|POST /api/chat| Agent[Genie agent]
  Agent <-->|function calling| LLM[Gemini / Groq / OpenRouter / OpenAI]
  Agent -->|MCP client, user's token| MCP[/mcp Streamable HTTP/]
  External[Claude, Cursor, Inspector] --> MCP
  MCP --> Commerce[Commerce services + rules]
  API --> Commerce
  API --> Auth[Authentication and profile]
  Auth --> Supabase[Supabase Auth]
  Auth --> DB
  Commerce --> DB[(Postgres: Supabase or PGlite)]
  Worker[Order simulator, every 2s] --> DB
```

## Code map

| Path (under `backend/src`) | Responsibility |
| --- | --- |
| `domain/rules.ts` | Diet, allergens, ETA, reading constraints from chat, approval detection |
| `auth/auth.ts` | Registration, login, eval users, bearer tokens, profile |
| `commerce/catalog.ts` | Search and menus |
| `commerce/cart.ts` | Cart and validation |
| `commerce/orders.ts` | Preview, placement, tracking, simulator, cancellation |
| `commerce/preferences.ts` | Preference memory and suggestions |
| `mcp/server.ts` | Tool definitions and HTTP transport |
| `mcp/schemas.ts`, `mcp/errors.ts` | Output schemas; recovery advice for errors |
| `agent/agent.ts`, `agent/llm.ts` | Orchestration and model providers |
| `agent/intents.ts` | Requests read by code, and checks on what the model says |
| `app.ts` | HTTP routes, SSE, rate limits, errors |

The React frontend (`frontend/src`) uses React Router in `main.tsx` for authenticated navigation and
lazy-loaded pages. `api.ts` handles bearer tokens, JSON REST requests and SSE parsing. `cart.tsx`
provides shared cart state. `pages/Chat.tsx` renders streamed text and tool traces, `CartPanel.tsx`
and `PreviewCard.tsx` show server-computed totals, and `OrderTracker.tsx` subscribes to order changes.
Express serves the built frontend in production.

## Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ auth_tokens : holds
  users ||--o| carts : owns
  carts ||--o{ cart_items : contains
  dishes ||--o{ cart_items : "added as"
  restaurants ||--o{ dishes : serves
  users ||--o{ order_confirmations : previews
  order_confirmations ||--o| orders : "consumed by"
  users ||--o{ orders : places
  orders ||--o{ order_items : snapshots
  orders ||--o{ order_status_history : records
  users ||--o{ conversations : has
  conversations ||--o{ messages : contains
```

The separate `rate_limits` table persists throttling counters. Money is whole rupees in integers. Order items copy name and price. Preference memory is computed from
delivered orders, so there is no separate table to drift. RLS is on with no policies: the backend connects as
table owner and filters by user ID in every query; Supabase's public REST API gets nothing.

## Authentication and MCP transport

All clients use opaque bearer tokens, stored as SHA-256 hashes. Supabase Auth, when configured, verifies
passwords; the app then issues its own token, so web, eval and MCP share one verification path.
`/mcp` is stateless: each POST builds a server bound to the authenticated user. No tool accepts a user ID.
The web client keeps the token in localStorage, with the corresponding hash and expiry in `auth_tokens`.
Account sessions last seven days, evaluation tokens 60 days, and logout revokes the current token.
Supabase RLS denies public-role row access with no policies, but broad existing table and sequence grants
remain pending a permission-only review described in [Phase 2 sign-off](docs/PHASE2_SIGNOFF.md).

## MCP server

A request passes these steps in order: failed-sign-in limit, 50 kB body limit, `requireAuth`, per-user rate and
batch limits, then a new `McpServer` for that user and a `StreamableHTTPServerTransport` with no session id.
Nothing is kept between requests, so there is no session to steal and a restart loses nothing. External clients
and Genie's own agent use this same endpoint.

| Concern | Where |
| --- | --- |
| Tool names, descriptions, annotations | `mcp/server.ts` |
| Input schemas | the zod schemas the services parse with, in `commerce/` (also used by REST) |
| Output schemas | `mcp/schemas.ts`; clients validate results against them |
| Diet, allergy, budget, stock and ownership rules | `commerce/` and `domain/rules.ts`, shared by web, chat and MCP |
| Errors | `toAppError` hides internals; `mcp/errors.ts` adds `recoverable` and `next_step` |

A tool call validates its arguments, runs the shared service with the token's user id, and returns the result as
`structuredContent` and as text. A rule that refuses comes back as a tool result with `isError`, so the assistant
can read it; a bad token or unreadable body fails at the HTTP level (401, or a JSON-RPC error).

The confirmation lives in the database (hashed id, user, cart and profile versions, price snapshot, expiry, used
time), not in an MCP session, so the flow works with any client. Placement locks the cart and marks the
confirmation used in the same transaction as the order, so simultaneous retries create one order.

## Agent turn

```mermaid
sequenceDiagram
  participant U as User
  participant A as Agent
  participant M as LLM
  participant T as MCP tools
  U->>A: "spicy veg under 300"
  A->>A: parse constraints in code
  loop at most 8 steps
    A->>M: history + tools (no place_order)
    M-->>A: tool call
    A->>T: call with constraints injected
    T-->>A: structured result
  end
  A-->>U: preview (server-computed)
  U->>A: "yes"
  A->>T: place_order(confirmation_id)
```

Any message that is not a plain approval withdraws the pending preview.

## Who decides what

The model chooses dishes and words replies. Anything that must not go wrong is decided by code, because a model
can misread or make things up.

| Decision | By | Why |
| --- | --- | --- |
| Budget, time, allergy and diet limits | Code reads them and adds them to tool calls | The model can forget them |
| "Where is my order?" | Code lists the orders and calls `track_order` | No tool lists orders, and status must be real |
| "Make it two", "do kar do" | Code, when the cart has items; it asks if there are several | A quantity must not be read as a yes |
| "teen idli", "masala dosa do plate" | Code overrides the model's quantity | The number is in the user's words |
| Approval and the second check above ₹2,000 | Code | Only the user may approve |
| Replacing a dish | `add_to_cart` with `replace_dish_id`, one transaction | If the new dish is refused, nothing changes |
| Removing first during a swap | Code refuses it | The old dish must never be lost |
| Claims of a placed order, unknown order IDs | Code replaces the reply | Nothing may be claimed without an order |
| Allergies the data does not record | The commerce layer blocks add, replace, preview and placement | No dish can be checked for them, so no approval can override |
| A cut-off model reply | Discarded with its tool calls, retried once | Half a reply must not change the cart or mislead |
| A browse or request for suggestions | Code blocks cart changes and previews | Looking must not change anything |
| The same change twice in one request | Code runs it once | A repeated tool call must not double an item |
| A request that fails after changing the cart | Code records the changes in the conversation | Asking again must not repeat them |
| Which dish to suggest, when to ask | Model, within the rules above | Needs language understanding |

**Ask or act.** An order request ("order", "get me") goes to a preview. A browse only lists. The model asks one
question when the request is too vague or a reference fits several things.

**State.** Each conversation stores its history, the limits stated in it and any pending preview, per user, in the
database. A later limit replaces an earlier one; allergies only accumulate and diet only gets stricter. The cart
and prices are always read from the database, not remembered by the model. Spice level is a preference: it steers
a browse and gives way when nothing matches.

**Memory and time.** Past delivered orders and the meal period (India time, which covers every supported city) go
into the prompt. With no history the model is told to say so.

**Voice.** Speech fills the text box; the user reads it and presses send, so it takes the same path as typing.
Starting the microphone stops any reply being read aloud.

## Cart to order

```
Web cart panel ─┐
MCP tools ──────┼─> commerce/cart.ts, commerce/orders.ts ─> Postgres
Genie (via MCP) ┘         └─ rules in domain/rules.ts
```

**Cart.** One per user, one restaurant per cart, 1 to 50 of a dish. Every change takes a row lock and bumps
`carts.version`. Prices, totals and the delivery estimate are computed from the database on every read; a price
sent by a caller is ignored. Money is whole rupees; fees and taxes are 0 because none are modelled. Replacing a
cart from another restaurant (`replace_cart`) drops the dishes and keeps the limits stated for the order.

**Delivery estimate.** Slowest preparation time in the cart (dishes cook in parallel) plus travel: straight-line
distance at `DELIVERY_SPEED_KMPH` (22), rounded up. A user without coordinates is placed at the city centre.

**Availability.** The dataset flag `is_open` alone decides, as the challenge brief requires. A closed restaurant is
left out of search (unless `include_closed`) and refused at add, quantity increase, preview and placement.
`open_hours` is a text range in India time such as `10:00-23:00` or `18:00-02:00`; it is shown and **not**
enforced, so ordering works at any hour. The dataset has no per-dish availability. Tests in
`tests/availability.test.ts` fix the clock at several times to prove this.

**Preview and placement.** `preview_order` validates the cart and stores a snapshot with cart and profile
versions under the hash of a random ID. `place_order` runs in one transaction: lock the cart row, check owner,
unused, unexpired, versions, restaurant, diet, allergens, caps, prices and acknowledgements, then consume,
insert the order and its items and empty the cart. A failed check rolls back, leaving the confirmation usable.
`orders.confirmation_hash` is also unique, so retries and simultaneous requests create one order. Repeating a
used confirmation is refused with the ID of the order it placed.

```mermaid
sequenceDiagram
  participant C as Client
  participant B as Commerce backend
  participant D as PostgreSQL
  C->>B: preview_order
  B->>D: Validate cart and store hashed confirmation (5 min TTL)
  B-->>C: Preview, total and confirmation ID
  Note over C: Show preview and collect user approval
  C->>B: place_order(id, acknowledgements)
  B->>D: Lock cart and confirmation; revalidate versions and rules
  alt Valid unused confirmation
    B->>D: Consume confirmation, insert order and clear cart atomically
    B-->>C: Order ID and status
  else Invalid or changed
    B-->>C: Error, request new preview when appropriate
  end
```

## Order lifecycle

```
PLACED ──> ACCEPTED ──> PREPARING ──> OUT_FOR_DELIVERY ──> DELIVERED
  │            │
  └────────────┴──> CANCELLED
```

**Simulator.** An order moves one step every `ORDER_STEP_SECONDS` (20), a demo speed unrelated to the delivery
estimate. The status it should have is derived from the stored creation time, so no timer has to survive a
restart. A two-second interval, and any read of the order, apply the missing steps one at a time. Each step is
`update ... where status = <previous>`, so nothing skips or goes backwards, and `(order_id, status)` is the
history's primary key, so no event is recorded twice.

**Cancellation.** Only the owner, only in `PLACED` or `ACCEPTED`, with the same conditional update, so a
cancellation and the simulator cannot both win. `DELIVERED` and `CANCELLED` are final. No payments or refunds
are modelled.

**Live tracking.** `GET /api/orders/:id/events` is a server-sent event stream opened with the bearer header
after an ownership check. The server reads the database every 1.5 s and sends the order when its status changes
(polling behind SSE, not database notifications). The stream ends at a final status, or when the token is
logged out or expires. The client reconnects after a dropped connection and stops if the order is not found. A
user may hold five streams per server instance. MCP clients call `track_order` instead.

**History.** `order_items` stores the name and unit price paid, so catalogue changes never rewrite an order.
Preference memory counts delivered orders only. Repeating one goes through the cart, today's prices and rules,
and a new confirmation.

## Threat model

| Threat | Control |
| --- | --- |
| Injected restaurant descriptions | Never selected for search, menus, MCP or prompts; a generated summary is used |
| Model places or cancels unprompted | `place_order` not offered; `cancel_order` needs cancel wording |
| Model ignores an allergy or budget | Server checks; typed constraints injected into tool arguments |
| Confirmation replay or race | Single use, row lock, unique constraint |
| Cross-user access | User ID from token only; every query filtered |
| Price tampering | Prices read from the database |
| Abuse | Rate limits, 50 kB bodies, zod validation, parameterised SQL, safe error messages |

Restaurant and dish *names* do reach the model. They are short catalogue fields, but remain untrusted; the
controls above do not depend on the model behaving.

## Performance and failure handling

* **Round trips.** The database is the slow part, so reading the cart and one order runs their queries side by
  side, and listing orders advances only that user's orders. Writes keep their locks and transactions.
* **Time limits.** A database connection is given 10 s and a query 30 s; a connection that cannot roll back is
  discarded. A model request is given 60 s.
* **Simulator.** Each run is scheduled after the last one ends, so runs cannot pile up.
* **Model failures.** At most three attempts; none after a used-up daily quota. A failed turn reports an error,
  keeps any cart change it already made, says so, and never claims an order.
* **Logs.** Server errors carry a request id that the response also shows. Known credential patterns
  are redacted and raw provider error bodies are suppressed.

## Database migrations

There is no migration history table: the server runs every file in `supabase/migrations/` at each start, so each
must be safe to repeat. `003_unverified_allergies.sql` adds one column with a default and changes no existing
data.

## Allergies the data cannot check

The catalogue records seven allergens. When a user declares another one (in chat, or through
`allergens_to_exclude` on `add_to_cart` or `preview_order`), it is stored on their cart row
(`unverified_allergies`), not on their profile. `assertCartValid`, which web, chat and MCP all go through, then
refuses with `ALLERGEN_UNVERIFIABLE`. Emptying the cart keeps it and no MCP tool removes it; the user removes
it in the web cart panel (`DELETE /api/cart/allergy-restrictions`). Removing items and browsing still work.
The endpoint needs `{"confirm": true, "allergens": [...]}` matching the current list, voids earlier previews and
never touches profile allergens. It takes the same bearer token as the rest of the API, so a client that makes its own HTTP calls with
that token could call it.

Phase 3 limits: chat notices an allergy only in phrases such as "allergic to X" or "X se allergy". A dish number is applied only when the message names that dish. Intent
reading is pattern based, so unusual wording depends on the model. Voice has not been tested with a real
microphone or speaker voice.

Known gaps: constraint parsing uses patterns, so unusual phrasing relies on the model and the saved profile;
an external MCP client can approve on its own behalf; eval tokens are unauthenticated by requirement.

## Evaluation

`scripts/evals.ts` creates a user per intent, talks to the real agent, inspects cart, orders and profile before
approval, then replies "yes" where appropriate. Checks depend only on `profile` and `expect`. `tests/agent.test.ts`
uses a scripted model and measures orchestration only, never model quality.

## Deployment and trade-offs

Single origin: Express serves the built web app, API, MCP and SSE, so there is no CORS or second host.
Search filters one city's ~500 dishes in memory: simple to read, fine at this size. Tracking SSE polls the
database, which works across restarts without a message bus. Plain HTTP calls to model APIs avoid SDK weight
at the cost of maintaining the request format. PGlite lets tests run real SQL with no installed database.
