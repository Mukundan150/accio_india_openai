# Twiggy Genie technical walkthrough

This study guide prepares for the 20-minute India AI Open interview. Read the cited functions and explain their behavior in your own words. The application is a simulated food-delivery service. Production was last verified on `d5febfd` and the measured evaluation used `6025ca1`. See the [requirement matrix and submission checklist](PHASE7_SUBMISSION.md), [architecture](../ARCHITECTURE.md) and [evaluation reports](PHASE6_SIGNOFF.md).

## 20-minute plan

| Time | Demonstrate or explain | Files to open |
| --- | --- | --- |
| 0–2 | User asks for food with preferences. Show Genie, explain the same safe tools power web and external assistants. | `README.md`, `frontend/src/pages/Chat.tsx` |
| 2–5 | Draw React → Express → shared services → PostgreSQL. Add Genie as an MCP client and Gemini for tool choice. | `ARCHITECTURE.md`, `backend/src/index.ts`, `app.ts`, `database/db.ts` |
| 5–9 | Show `TOOLS`, input/output schemas, authenticated tool binding, Inspector token and list tools. | `backend/src/mcp/server.ts`, `schemas.ts`, `auth/auth.ts` |
| 9–13 | Walk through the model loop, constraints, browse vs order, unknown allergens and injection exclusion. | `backend/src/agent/agent.ts`, `intents.ts`, `domain/rules.ts`, `commerce/catalog.ts` |
| 13–16 | Explain one cart per user, preview, approval, expiry, transaction, order simulator and SSE. | `backend/src/commerce/cart.ts`, `orders.ts`, `app.ts`, `frontend/src/components/OrderTracker.tsx` |
| 16–18 | Show raw evaluation results, 37/40 and 9/9, three catalogue gaps and an actual fixed failure. | `scripts/evals.ts`, `scripts/scenarios.ts`, `docs/eval-results.md`, `docs/eval-notes.md` |
| 18–20 | Explain limits, monitoring and improvements with extra time. | `backend/src/agent/llm.ts`, `security/limits.ts`, `docs/PHASE6_SIGNOFF.md` |

### Low-quota live demo

Before starting, open the production app and Inspector, authenticate with a fresh synthetic account or evaluation token, and confirm `/api/health`. In the app send one natural-language request to order spicy vegetarian food under ₹300, within 30 minutes and without peanuts. Show the search/add/preview trace, cart items, total and ETA. If the result is a preview, validate it and type `yes` once. Show the order ID and live tracker. If no safe dish appears, explain the refusal and choose a valid catalogue dish explicitly. Do not keep retrying the model to force a preferred result.

In Inspector, use Streamable HTTP and `/mcp` with an `Authorization: Bearer <token>` header obtained from `POST /api/eval/token`. List tools, show `place_order` rejecting a missing confirmation, and optionally attempt an allergen/diet-incompatible dish selected from the bundled dataset. Demonstrate valid `preview_order` and placement only after explicit approval. Inspector, catalogue, direct checkout and tracking require no Gemini requests. If the live model is at quota, demonstrate the complete MCP/direct cart path and explain the clear provider error. Keep all credentials off-screen.

## 30 required interview answers

### 1. Explain your project architecture

React and Vite render the UI, with React Router selecting chat, explore, cart, orders and profile. Express serves the built app, REST, SSE and MCP from one origin. The agent uses Gemini to interpret requests and acts through the authenticated MCP client. MCP and REST call the same commerce functions, which read and write PostgreSQL. Supabase Auth provides password authentication. PGlite allows real local SQL and repeatable tests. Follow `frontend/src/main.tsx`, `backend/src/index.ts`, `app.ts`, `database/db.ts`, `agent/agent.ts`, and the architecture diagram. The deliberate trade-off is one long-lived Node service instead of several distributed services.

### 2. What is MCP and why did you use it?

MCP is a protocol for assistants to discover and invoke typed tools. It makes Twiggy's catalogue, cart and orders accessible to compatible clients without each client inventing its own integration. `mcp/server.ts` defines `TOOLS` and registers tools with the official SDK. `mcp/schemas.ts` defines result shapes. Tool errors carry structured recovery information. The same operations back the built-in Genie so there is one place for the commerce rules.

### 3. How does an external AI assistant connect?

Make a fresh evaluation profile using `POST /api/eval/token`, or sign in using the app's account API. Use the returned opaque bearer in `Authorization` when connecting to `https://accio-india-openai.onrender.com/mcp` with Streamable HTTP. Inspector initializes and discovers tools via `tools/list`, then invokes them with JSON arguments. `handleMcp` creates a stateless transport per request. Missing or invalid tokens return HTTP 401. OAuth discovery is deliberately unsupported, so clients need custom bearer headers. The Inspector script verified the flow, and `mcp:test` is the SDK smoke test.

### 4. How does Genie use the same MCP tools?

`chat` in `backend/src/agent/agent.ts` creates an SDK `Client`, connects back to the same server's MCP endpoint using the caller's bearer, and loads the schemas with `listTools`. It passes supported tool descriptions and simplified input schemas to the LLM through `llm.ts`. It executes requested tools and returns their results to the model. Placement is excluded from the model's tool list, and explicit approval follows a separate code path. This is exercised in `tests/agent.test.ts` and the real-model runs.

### 5. How does authentication work?

`register` validates the account and profile, creates a Supabase Auth user via the backend service key, then creates application rows in a transaction. `login` checks the user's password via Supabase Auth, or locally via scrypt when Supabase is absent. `issueToken` generates a random opaque token and stores its SHA-256 hash and expiry. `requireAuth` uses `userForToken` to verify it before protected calls. `logout` deletes that token's hash. Account tokens last seven days and evaluation tokens 60 days, with a ten-session account cap. `frontend/src/api.ts` stores the token in localStorage and redirects on 401. Recovery is disabled in production. The 43-check production audit verified the auth path.

### 6. How do you prevent cross-user access?

The authenticated token determines `req.userId`; services accept that identity from the route or MCP binding. User-supplied IDs cannot select a different profile. Cart queries use `user_id`, order tracking checks ownership before reading items, and conversations are checked before messages are returned. Confirmation lookup includes the user ID. RLS blocks public-role rows without policies. Broad grants remain a separate security-hardening issue. Tests include wrong-token order/conversation reads, cross-user confirmations and SSE subscription attempts. See `auth.ts`, `app.ts`, `orders.ts` and `mcp/server.ts`.

### 7. Why does the confirmation ID live in backend code?

LLM output is probabilistic. `previewOrder` validates actual database state and produces a random expiry-bound secret linked to that user and snapshot. `placeOrder` validates it again before any persistent order is created. Genie cannot call placement through its model tool loop. This also protects a client that bypasses Genie entirely, although external MCP clients must still present the preview to their human user. `tests/mcp-compliance.test.ts` and `tests/order-lifecycle.test.ts` test invalid IDs and missing previews.

### 8. How do confirmations expire and become invalid?

Open `backend/src/commerce/orders.ts`. A preview expires after the configured 300 seconds. It stores the hashed ID, cart version, profile version and snapshot. A new preview expires older ones. A changed cart, profile, price or newly closed restaurant fails the placement revalidation. A consumed or expired ID cannot be reused. In Genie, other conversation messages withdraw pending approval, so a stale yes cannot act on an older preview. Tests cover expiry, changes, reuse and concurrent placement.

### 9. How do you prevent duplicate orders?

`placeOrder` runs inside `db.tx`, locks the user's cart and confirmation row, checks unused state, consumes it, inserts the order and its items, and empties the cart atomically. `orders.confirmation_hash` is unique. Concurrent requests serialize around the locks, and a repeated confirmation reports the ID of the existing order. If the transaction fails, none of its changes commit. Read `commerce/orders.ts`, `database/db.ts`, and `supabase/migrations/001_init.sql` together.

### 10. How do you enforce vegetarian and Jain restrictions?

`dietAllows` in `domain/rules.ts` maps veg to veg items, Jain to veg plus `jain_friendly`, and eggetarian to veg/egg. `strictestDiet` combines stated and saved constraints. `dishFilter` applies these to search, while `assertDishAllowed` and `assertCartValid` refuse incompatible add, quantity increase, preview or checkout. Changing a profile causes revalidation. `tests/rules.test.ts` and `tests/commerce.test.ts` cover diet combinations; live profile changes also blocked incompatible checkout.

### 11. How do you prevent allergen violations?

`normalizeAllergens` maps synonyms such as peanuts and groundnuts to known categories. `conflictingAllergens` compares the dish metadata against the user's saved and chat exclusions. `cart.ts` combines these constraints with the profile and checks every cart item, repeatedly at checkout. The search uses the same known-allergen rules. This guarantee is limited to the supplied dataset; real kitchens could have contamination or missing information. Tests cover allergy and diet traps and production combined-constraint previews.

### 12. What happens when allergen information is missing?

The dataset covers seven categories. `uncheckableAllergies` in `agent/intents.ts` detects some unknown-allergy phrases. `declareAllergies` in `commerce/cart.ts` records unknown allergies on the cart. `assertCartValid` blocks placing or adding items when the risk is unverifiable. The frontend permits explicit removal of the unverified restriction through the cart panel; no MCP tool clears it. Unknown profile allergen values are rejected rather than silently ignored. Pattern detection cannot understand every possible phrase; do not promise clinical safety.

### 13. How do you enforce budgets?

`parseConstraints` extracts explicit caps in supported wording, and `constrainArgs` puts them into relevant tool calls. `summarize` computes total from catalogue price × quantity and `assertCartValid` checks hard caps. A stored profile budget can be exceeded only through the implemented explicit acknowledgement flow; a stated order cap remains binding. Above ₹2,000 `previewOrder` flags an additional high-value check. Genie asks again, with amount-specific approval for high-value orders. `placeOrder` refuses missing acknowledgement flags. Review `cart.ts`, `orders.ts`, `agent.ts`, and the lifecycle tests.

### 14. How are delivery ETAs calculated?

`distanceKm` computes geographic straight-line distance with the Haversine formula. `estimateEta` calculates `ceil(distance / speed * 60)` travel minutes at the configured 22 km/h and adds prep minutes. `summarize` uses the slowest preparation time for a multi-item cart, because preparation is modelled in parallel. Addresses without coordinates use city-centre defaults. It is an estimate, without live traffic or actual route geometry. `rules.test.ts` covers the math.

### 15. How are closed restaurants handled?

`searchRestaurants` excludes `is_open=false` by default, and add, quantity increase, preview and placement recheck availability. `getMenu` includes the open status. The `open_hours` text is displayed, but the dataset flag is authoritative for this simulation, with no per-dish stock. `availability.test.ts` verifies the rule at different clock times.

### 16. How do you prevent catalogue prompt injection?

`DISH_SELECT` in `commerce/catalog.ts` explicitly omits restaurant descriptions, and `publicRestaurant` builds a safe summary. Dish and restaurant names still travel as data. Tool rules enforce diet/allergens and prevent the model placing orders, regardless of what text says. The agent system prompt also instructs it to treat tools as data. `phase2.test.ts`, `phase3.test.ts` and the injected-restaurant scenario cover this behavior. The application does not claim protection against all imaginable model manipulation.

### 17. How does the agent decide whether to ask or act?

`chat` handles recognizable quantity, tracking and approval requests deterministically. `isBrowsing` and `asksSwap` in `agent/intents.ts` recognize intent patterns. During browsing, cart writes are blocked. The system prompt instructs the model to ask a single specific question for ambiguous requests and to search/add/preview for actionable orders. That decision remains model-dependent for broad semantics. The loop has eight steps, with no tools on the last step. Tests use scripted model calls, and live clarification and ordering evidence is in Phase 6.

### 18. How does multi-turn conversation state work?

`chat` loads a user-owned conversation from `conversations.state`, with prior messages, constraints and pending preview. `mergeConstraints` combines preferences and restrictions over turns. Conversation ID is returned in SSE `done` and used by the client next time. The backend trims history and saves messages separately for UI display. Cart data is fetched from the database. Non-approval withdraws pending confirmation before the next model call; this avoids stale approval after a failed call. The trade-off is finite history and regex-led constraint extraction.

### 19. How do quantity changes and dish swaps work?

`newQuantity` reads bare edits like “make it two”. With one cart item, the agent calls `update_cart_item`; multiple items require clarification. `statedQuantity` extracts numbers tied to dish names. For a swap, `add_to_cart` accepts `replace_dish_id`, uses the same transaction and keeps the old item when the new one violates a rule. `asksSwap` and `wrongTarget` checks in `agent.ts` protect against accidental removal. The cart version changes and the agent gets a new preview. The production Phase 6 test verified quantity and replacement.

### 20. How does Hinglish support work?

`parseConstraints` recognizes English and common transliterated Hindi terms, including budget and spice phrases. `statedQuantity`, `newQuantity`, `isApproval` and `replyLanguage` handle common words such as `do`, `teen`, `haan` and Roman Hindi. The LLM receives a language instruction and deterministic prompts have English/Hindi/Hinglish variants. Hinglish browse, order, confirm and track passed the isolated scenarios; current production Hinglish recommendations passed. Language recognition is heuristic and voice transcription is separate.

### 21. How does preference memory work?

`getPreferences` queries the user's delivered orders since `preferences_reset_at`, computes frequent dishes, restaurants, cuisines, typical spend and spice. `getSuggestions` filters today's catalogue by actual profile and availability, adds past choices if eligible, then meal-period picks. User controls disable or reset memory. The agent prompt receives this summary and must look up current prices. The live Phase 6 order reached `DELIVERED`, and the preference endpoint later suggested the previously ordered dish.

### 22. How does the simulator update order status?

`advanceOrders` in `commerce/orders.ts` calculates elapsed seconds since `created_at`, then applies each due step in `FLOW`. The state update checks the previous status so concurrent calls cannot duplicate transitions and a cancellation cannot be overwritten. The order-history key is unique on `(order_id,status)`. `index.ts` starts a recurring worker after the previous run completes; reads also advance orders. Default step duration is 20 seconds. Restart tests prove state is derived from durable time instead of a process timer.

### 23. How does live order tracking work?

`GET /api/orders/:id/events` in `app.ts` checks the bearer and ownership, opens SSE and periodically calls `trackOrder`. It sends changes and ends at completed/cancelled status, token revocation or disconnection. `frontend/src/api.ts` reads SSE over authenticated fetch and `OrderTracker.tsx` uses `useLiveOrder` to update the UI. MCP clients use `track_order` on demand. SSE is simple for one-way status changes; polling increases database load. Previous live lifecycle verification reached DELIVERED, and cross-user subscriptions were refused.

### 24. How do speech recognition and synthesis work?

`frontend/src/speech.ts` uses the browser's `SpeechRecognition` or `webkitSpeechRecognition`, with interim results delivered to the message input. The user can edit before sending. `speak` uses `SpeechSynthesisUtterance`, selects Hindi or Indian English and cancels ongoing narration first. `pages/Chat.tsx` manages the controls and mic errors. The app server receives text rather than audio. Browser vendors may run recognition remotely. Functionality is implemented, but actual microphone and speaker verification remains manual.

### 25. How do you calculate evaluation success?

`scripts/evals.ts` creates one isolated profile per `dataset/intents.json` case. It sends the request, collects SSE reply, tool results and preview, reads cart and orders, and checks the supplied `expect` criteria. Where required, it sends `yes` and checks the expected placement or second approval behavior. It counts successes, constraint violations, tool calls, latency and provider-reported tokens. `scripts/scenarios.ts` checks multiple turns as one scenario. The full measured results are 37/40 and 9/9; per-turn mean is 4,133.04 ms for intents. The reports describe the cost proxy and coverage limits. Automated orchestration tests use a fake model and measure something different.

### 26. Why did three intents fail?

Intent #5 requests paneer biryani in Pune, #15 chicken biryani in Delhi and #29 chicken biryani in Pune. The open-restaurant catalogue contains none of these name matches. The agent declines and leaves no cart or order; the original expectations require a preview, so each is scored failed. Do not reinterpret these as passes or claim 100%. This illustrates separating task fulfillment from constraint compliance. See `docs/evaluation-2026-12-25.md` and the raw results.

### 27. Describe one actual evaluation failure you fixed

In an early evaluation, #34 (“a dessert under 150”) kept searching and reached the step limit, and the runner incorrectly counted it as a pass. `noMatchHelp` in `catalog.ts` added an empty-search explanation and safe closest choices above limits. The last agent step has no tools, allowing a response instead of another search. The evaluator now rejects step-limit/empty answers and inappropriate language. This was recorded in `docs/eval-notes.md`; #34 passed the final run. Other genuine bugs were strict MCP output schemas rejecting extra properties, and a stale confirmation after failure, fixed in the SDK registration and conversation state respectively.

### 28. Why this technology stack?

TypeScript and Zod share clear request/response contracts. Express supports long-lived SSE and stateless MCP. React/Vite offers a modest frontend build and one-origin deployment. PostgreSQL supports transactions, row locks, uniqueness and durable order state; Supabase Auth avoids building password authentication from scratch. PGlite offers actual SQL tests without external services. Gemini Flash-Lite supports tool calls and streaming at the tested cost. This is a small seeded catalogue and demo order volume, so a single service keeps deployment simple. Scaling would motivate indexed database search, dedicated worker and stronger observability.

### 29. What happens when Gemini reaches its quota?

`post` in `agent/llm.ts` uses bounded retries for transient provider errors and per-minute limits, respecting retry hints with a cap. `isDailyQuota` detects exhausted daily limits and skips retries. The agent emits a friendly error, records any real cart change, and never claims an order was placed. Direct cart and checkout paths, the simulator and external MCP calls continue without Gemini. Rate and concurrency limits in `app.ts` and `security/limits.ts` also bound abuse. `tests/reliability.test.ts` simulates provider failures. There is no automatic fallback provider.

### 30. What would you improve with additional time?

Improve structured constraint extraction and evaluation for unusual wording, use route-based delivery ETA, separate privileged database grants, improve deployment/DB locality and monitoring, and test voice/mobile on real devices. Group ordering and real payments would need new data models and authorization, and are outside this demo. Explain which improvement addresses an observed limitation and what test would demonstrate success.

## Mock technical interview

Use the question, then close this document and explain the answer from the named source file. Predict the outcome before running a test. The answer cues give a way to check your reasoning and identify what to study.

### Beginner (20)

| Question | Answer cue and practice |
| --- | --- |
| 1. What problem is Twiggy solving? | Describe the food-ordering request with diet, allergy, budget and ETA and the need to serve both external assistants and a web interface. |
| 2. What is an API endpoint? | A named HTTP entry point such as `/api/cart` in `app.ts`. Trace one GET request through middleware to a service. |
| 3. What is the difference between REST and MCP in this system? | REST serves pages and API callers, MCP exposes named tools with schemas via its protocol. Both connect to the same services. |
| 4. What is JSON Schema? | Describes inputs and outputs; see `mcp/schemas.ts` and Zod definitions in `commerce/catalog.ts`. Predict whether a negative quantity validates. |
| 5. What data does the dataset contain? | 120 restaurants, 3,000 dishes and 40 intents. Open `dataset/README.md` and one dish record. |
| 6. Where are credentials stored? | Server-only `.env` from `.env.example`. Inspect `.gitignore` and `config.ts`; do not reveal real values. |
| 7. Why is a token needed? | It binds API and MCP calls to a user. Show `requireAuth` returning 401 for missing/invalid credentials. |
| 8. What is a cart? | One per user, one restaurant, items and quantities. Trace `viewCart` and `summarize`. |
| 9. Why store price as an integer? | The dataset uses whole rupees; integer arithmetic prevents floating currency rounding here. |
| 10. What is a preview? | A validated snapshot and short-lived confirmation ID before order placement. Show `previewOrder`. |
| 11. When is an order actually placed? | After an explicit approved confirmation reaches `placeOrder`; the preview alone creates no order. |
| 12. What does the order simulator do? | Moves records through `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`. |
| 13. Can users cancel orders? | Owners can cancel only while PLACED or ACCEPTED. Predict cancellation during PREPARING. |
| 14. What is an allergy filter? | Match known excluded allergens against dish metadata. Study `normalizeAllergens`. |
| 15. What makes a dish Jain-friendly? | Both veg and `jain_friendly=true`. Explain why veg alone is insufficient. |
| 16. How does ETA differ from the simulator? | ETA estimates prep + travel while simulator advances statuses every 20 seconds. |
| 17. How do external assistants get a token? | POST the validated evaluation profile to `/api/eval/token`; show the header setup in Inspector. |
| 18. What is a successful evaluation intent? | Its `expect` checks and safety checks pass. Look at `scripts/evals.ts` and one intent. |
| 19. What is the measured result? | 37/40 intents and 9/9 scenarios. Explain the denominator and dataset failures. |
| 20. Does the speech button immediately order? | It fills input for user review. Speech uses browser APIs; physical audio has not been verified. |

### Intermediate (20)

| Question | Answer cue and practice |
| --- | --- |
| 1. Trace a signup request. | `register`: validate, provider createUser, transactional app rows, session issuance, cleanup if app write fails. Follow `auth.ts`. |
| 2. Why store a token hash? | A leaked DB row should not reveal a usable bearer directly; hash lookup and expiry are checked each request. |
| 3. What happens if User B submits User A's user ID? | `req.userId` comes from verified bearer, which is used in queries and ignored as a request override. |
| 4. Where does per-tool input validation occur? | SDK registration schemas and service Zod parse, followed by business rules. Try a missing dish ID. |
| 5. Explain `structuredContent` vs text result. | Structured results support schema validation; text helps MCP clients consume tool output. Inspect the callback in `buildMcpServer`. |
| 6. How do you handle closed restaurants in search and checkout? | `is_open` filters search and revalidation blocks mutation/placement; `include_closed` is read-only discovery. |
| 7. How are food constraints combined? | `strictestDiet`, allergen union, explicit limits, `constrainArgs` and backend assertions. Work through a conflict. |
| 8. Why isn't a known-allergen filter enough? | Direct cart/MCP can bypass search, so validate at mutations and both checkout stages. |
| 9. How is an unsupported allergy represented? | Persisted `unverified_allergies` in cart; blocks safety-critical writes until explicitly removed. |
| 10. Explain the high-value flag. | Preview sets it based on total; agent requires another approval with amount; placement checks boolean acknowledgement. |
| 11. Why invalidate a preview on a quantity change? | Cart version and snapshot no longer match approval. Try preview → edit → place old ID. |
| 12. What is the difference between `add` and `set` quantity modes? | `add` increments and repeated calls can add more; `set` overwrites quantity and is idempotent. Read `addToCart`. |
| 13. How is an atomic swap implemented? | `replace_dish_id` is handled within a cart transaction with validation before successful commit. |
| 14. How does SSE differ from periodic UI fetch? | One open response sends events; server still polls database behind SSE. Trace `openStream` and `useLiveOrder`. |
| 15. How does chat handle a lost model stream? | `incomplete` discards incomplete tool calls; bounded retry or safe message. Real tool changes already committed are preserved and disclosed. |
| 16. Why is `place_order` missing from model tools? | Explicit approval is an agent code path with a backend-issued confirmation. Inspect the filter in `agent.ts`. |
| 17. What follows a dish search with no results? | `noMatchHelp` explains a miss and may show safe dishes over soft preference/time/price limits; no unsupported dish is ordered. |
| 18. How does preference reset work? | `resetPreferences` writes current time, history queries consider later delivered orders. Orders are retained. |
| 19. How do rate limits persist across restart? | `security/limits.ts` atomic counter upsert in `rate_limits`; some per-server limits are in-memory. |
| 20. How do you know models were tested? | Real Gemini run generated reports via SSE and state audits; local scripted models test orchestration. Describe the distinction and raw evidence. |

### Advanced (10)

| Question | Answer cue and practice |
| --- | --- |
| 1. Two placement calls race using one ID. What interleaving occurs? | Both must lock cart; first commits consumption and unique order confirmation hash, second sees consumed and refuses. Draw the transaction timeline and inspect `orders.ts`. |
| 2. What happens if a database transaction fails mid-placement? | Rollback releases state changes; unique and FK constraints remain. Explain `db.tx` and why the order and cart are atomic. |
| 3. Why is RLS with no policies insufficient to justify broad grants? | It denies normal row operations, but whole-table privileges such as TRUNCATE are outside RLS. Backend connects as owner; see `PHASE2_SIGNOFF.md` for proposed least privilege. |
| 4. What happens if the user changes the profile between preview and checkout? | Version mismatch invalidates pending confirmation and backend rechecks restrictions. Consider concurrent cart mutation and explain observed protections rather than promising all possible interleavings. |
| 5. Does MCP statelessness make bearer theft impossible? | No. Bearers still grant access until expiry or revocation. Stateless transport removes MCP session state; token storage in localStorage retains XSS risk. |
| 6. Why use cart/profile versions plus price fingerprint? | Versions detect mutations and fingerprint catches catalogue changes independently. Read fingerprint and checks in `orders.ts`. |
| 7. Is a model API retry safe when the model changes a cart? | Retrying a provider turn before tools execute differs from replaying mutation calls. Agent tracks successful changes and duplicate requests within a turn. Explain partial failure disclosure. |
| 8. Is the simulator race-safe across multiple backend instances? | Conditional previous-status updates and unique status-history key serialize transitions; per-instance polling can create redundant queries. `restart.test.ts` and lifecycle tests cover restart/concurrency paths. |
| 9. How could you scale the search to millions of dishes? | Current search filters a city's ~500 rows in process; use database indexes and parameterized filters, then benchmark and retain exact diet/allergen/ETA checks. No such scale is claimed. |
| 10. What is the statistical weakness of these evaluations? | Small, fixed dataset, model variability, partial coverage of natural language and no measured claims of universal safety; per-case scores include catalogue misses. Use held-out multi-turn and robustness tests with exact state checks. |

### Follow-up practice by topic

- **Security.** Inspect `requireAuth`, `lockCart`, `placeOrder`, `DISH_SELECT` and SSE ownership in `app.ts`. Ask whether the model could update the address, whether an external client can set an acknowledgement without asking, what an expired bearer does, and whether public Supabase roles have unnecessary grants. Explain these boundaries precisely.
- **Architecture trade-offs.** Trace why one origin simplifies CORS, why one commerce layer prevents duplicate business rules, why SSE polls PostgreSQL, and why PGlite serializes tests differently from remote Postgres. Compare behavior under failure and explain how you would evaluate a proposed alternative.
- **Actual bugs and corrections.** Read `docs/eval-notes.md` and the relevant Git changes for empty searches, strict MCP output schemas, preview withdrawal after provider failure and the disabled-reset fix (`b9c76dd`). State original symptom, source of evidence, code correction and the corresponding regression check.
- **Specific code exercises.** Trace `searchRestaurants` → `dishFilter` → `addToCart` → `assertCartValid` → `previewOrder` → `placeOrder` → `trackOrder`. Sketch the database rows created for each step. Then try an invalid confirmation, stated budget overrun or missing allergen information and predict precisely where it fails.

## Study priorities

1. Walk through a single authenticated request, then a single transaction. Be able to draw and explain why checks exist at different boundaries.
2. Read `chat` from top to bottom. Focus on the branch for explicit approval and the generic model loop, including `holdPreview`, `constrainArgs` and the refusal conditions.
3. Practice the three failed evaluation intents and one genuinely fixed failure without changing the scoring criteria. Explain why an honest 92.5% score is informative.
4. Understand `docs/PHASE2_SIGNOFF.md` before discussing RLS and permissions. Explain the distinction between row visibility and role privileges.
5. Rehearse a failure path in the demo and explain the trade-offs of each implementation. The interviewer can ask about any line you ship. Use the actual code to verify these answers before presenting them.
