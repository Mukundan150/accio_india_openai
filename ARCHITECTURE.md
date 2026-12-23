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
| `agent/agent.ts`, `agent/llm.ts` | Orchestration and model providers |
| `app.ts` | HTTP routes, SSE, rate limits, errors |

The frontend (`frontend/src`) is pages plus a few components; `api.ts` handles REST and SSE.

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

Money is whole rupees in integers. Order items copy name and price. Preference memory is computed from
delivered orders, so there is no separate table to drift. RLS is on with no policies: the backend connects as
table owner and filters by user ID in every query; Supabase's public REST API gets nothing.

## Authentication and MCP transport

All clients use opaque bearer tokens, stored as SHA-256 hashes. Supabase Auth, when configured, verifies
passwords; the app then issues its own token, so web, eval and MCP share one verification path.
`/mcp` is stateless: each POST builds a server bound to the authenticated user. No tool accepts a user ID.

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

## Cart to order

`preview_order` validates the cart and stores a snapshot with cart and profile versions under the hash of a
random ID. `place_order` runs in one transaction: lock the cart row, check owner, unused, unexpired, versions,
restaurant, diet, allergens, caps, prices and acknowledgements, then consume, insert the order and empty the cart.
A failed check rolls back, leaving the confirmation usable. `orders.confirmation_hash` is also unique.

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

Known gaps: constraint parsing uses patterns, so unusual phrasing relies on the model and the saved profile;
an external MCP client can approve on its own behalf; eval tokens are unauthenticated by requirement.

## Order simulator

Status is derived from `created_at`, so progress survives restarts. Each transition updates only if the
previous status still holds, so cancellation cannot be overwritten.

## Evaluation

`scripts/evals.ts` creates a user per intent, talks to the real agent, inspects cart, orders and profile before
approval, then replies "yes" where appropriate. Checks depend only on `profile` and `expect`. `tests/agent.test.ts`
uses a scripted model and measures orchestration only, never model quality.

## Deployment and trade-offs

Single origin: Express serves the built web app, API, MCP and SSE, so there is no CORS or second host.
Search filters one city's ~500 dishes in memory: simple to read, fine at this size. Tracking SSE polls the
database, which works across restarts without a message bus. Plain HTTP calls to model APIs avoid SDK weight
at the cost of maintaining the request format. PGlite lets tests run real SQL with no installed database.
