# Phase 7 — final submission preparation

India AI Open, AI Engineer Build, Round 2. Deadline 27 December 2026 at 11:59 PM IST. Required service availability through 31 January 2027.

## Requirement and evidence matrix

The original brief requires M1–M6, recommends G1–G3 and offers bonuses. The evidence below distinguishes live, local and unverified behavior. The test suite contains 211 passing tests across 16 files. References to earlier live runs retain their original build identity.

| Requirement | Implementation and code | Automated evidence | Production evidence and limitation |
| --- | --- | --- | --- |
| **M1 Auth and profile** | `backend/src/auth/auth.ts` (`register`, `login`, `requireAuth`, `updateProfile`), `frontend/src/pages/Auth.tsx`, `Profile.tsx`, schema migrations | `security.test.ts`, `phase2.test.ts`, `auth-security-audit.test.ts`, `commerce.test.ts` | 43/43 focused auth/API/MCP checks on `d5febfd`; earlier browser signup, login, logout and profile refresh. Recovery and email verification intentionally disabled; opaque token in localStorage. |
| **M2 Commerce** | `catalog.ts` (`searchRestaurants`, `getMenu`), `cart.ts` (`addToCart`, `assertCartValid`), `orders.ts` (`previewOrder`, `advanceOrders`), `rules.ts` (`estimateEta`) | `commerce.test.ts`, `availability.test.ts`, `order-lifecycle.test.ts`, `restart.test.ts` | 34/34 live lifecycle checks on `b5ffd92`; later live ordering/tracking verified on `d5febfd`. ETA simulation uses straight-line distance, `is_open` flag controls availability. |
| **M3 Remote typed MCP** | `backend/src/mcp/server.ts` (`TOOLS`, `buildMcpServer`, `handleMcp`), `schemas.ts`, `errors.ts`, `/api/eval/token` | `mcp.test.ts`, `mcp-compliance.test.ts`, `security.test.ts` | Inspector 15/15 on `b5ffd92`; SDK smoke test and all ten tools verified on `d5febfd`. Bearer header required, no OAuth discovery integration. |
| **M4 Natural-language agent** | `agent/agent.ts` (`chat`, `constrainArgs`, `mergeConstraints`), `agent/intents.ts`, `agent/llm.ts`, `pages/Chat.tsx` | `agent.test.ts`, `phase3.test.ts`, `reliability.test.ts`; real-model scenario suite 9/9 | 12/12 focused production checks on `d5febfd`, including edits, swap, clarification, preview and confirmation. Model wording varies, and pattern extraction has limits. |
| **M5 Deterministic safety** | `rules.ts` (`dietAllows`, `conflictingAllergens`, `parseConstraints`, `isApproval`), `cart.ts` (`assertCartValid`, `declareAllergies`), `orders.ts` (`placeOrder`), `catalog.ts` (`DISH_SELECT`) | `rules.test.ts`, `security.test.ts`, `phase2.test.ts`, `phase3.test.ts`, `order-lifecycle.test.ts`, `mcp-compliance.test.ts` | 34/34 earlier production lifecycle checks included high-value acknowledgement and invalid confirmations; current focused tests passed combined restrictions and unsafe refusals. Zero observed violations in 40-intent run. Catalogue cannot guarantee physical cross-contamination safety; external MCP assistants control their own human approval UX. |
| **M6 Evaluations** | `scripts/evals.ts`, `scripts/scenarios.ts`, `dataset/intents.json`, `docs/eval-results.json`, `docs/scenario-results.json` | Real-model run 37/40 and 9/9 on `6025ca1` using isolated PGlite; evaluator checks recorded state | Results committed as `df09d27` and found in deployed history. Three failed unavailable-dish cases retained; score is sample-specific. |
| **G1 Streaming trace** | `app.ts` (`openStream`), `agent/agent.ts` (`emit`), `frontend/src/api.ts` (`stream`), `pages/Chat.tsx` | Agent and reliability tests inspect SSE events and tool outcomes | Production live checks consumed streamed events; earlier UI walkthrough showed tool trace. Gemini streams, OpenAI-compatible provider adapter emits full completion text. |
| **G2 Preference memory** | `commerce/preferences.ts` (`getPreferences`, `getSuggestions`, `resetPreferences`), `pages/Profile.tsx` | `phase2.test.ts`, `suggestions.test.ts` | Current production delivered-order recommendation verified, previous disable/reset/isolation checks passed. Memory uses delivered orders only. |
| **G3 Live tracking** | `app.ts` (`GET /api/orders/:id/events`), `components/OrderTracker.tsx` (`useLiveOrder`), `orders.ts` | `order-lifecycle.test.ts`, `security.test.ts`, `restart.test.ts` | Earlier live SSE delivered through final status; current tracking and cross-user subscription rejection verified. Polling feeds SSE; simulation time differs from ETA. |
| **Bonus voice** | `frontend/src/speech.ts` (`listen`, `speak`), `pages/Chat.tsx` | Speech integration present, no physical audio regression evidence | **Implemented, manual verification outstanding.** Browser support varies. |
| **Bonus Hinglish** | `agent/intents.ts`, `agent/agent.ts` (`replyLanguage`), `rules.ts` | `phase3.test.ts`, `rules.test.ts`, real-model scenarios | Live Hinglish recommendation passed; isolated run also tested Hinglish ordering, confirmation and tracking. Hindi recognition is separate and remains unverified. |
| **Bonus time-based suggestions** | `commerce/preferences.ts` (`mealPeriod`, `getSuggestions`) | `greeting.test.ts`, `suggestions.test.ts` | Previous production dinner selection and current recommendations passed. Uses Asia/Kolkata clock; weather integration absent. |
| Group orders | Not implemented | — | Optional bonus omitted. |

## Repository and release readiness

- Public repository [Mukundan150/accio_india_openai](https://github.com/Mukundan150/accio_india_openai). GitHub metadata confirmed creation 23 December 2026, 03:56:51 UTC (09:26:51 IST), after the competition unlock on 21 December.
- Remote `main` and Render were verified on 25 December at `d5febfd`. Both `df09d27` and `b9c76dd` are ancestors. Local documentation changes are pending publication approval.
- Phase 7 independently rechecked the live token contract. HTTP 200 returned a valid bearer with the requested city, diet, normalized peanut exclusion and ₹500 budget. The SDK listed all ten tools with both input and output schemas. No model call was needed.
- `README.md`, `ARCHITECTURE.md`, `.env.example`, complete bundled JSON dataset and repeatable seed/evaluation scripts exist. Setup needs Node 22+, npm and an optional model key for chat. Production uses Node 24 and configured Supabase.
- Earlier credential scan found no current keys or common secret patterns in scanned Git history or frontend bundle. `.env` is ignored. No subsequent credential rotation is recorded. Historical Render logs were outside the scan.
- Final raw evaluation data remain unchanged, 37/40 (92.5%) intents, 9/9 (100%) scenarios, zero observed constraint violations. See [Phase 6 sign-off](PHASE6_SIGNOFF.md).

## Submission fields

**GitHub repository**

https://github.com/Mukundan150/accio_india_openai

**Live application**

https://accio-india-openai.onrender.com/

**What you built, in 3 lines** — recommended alternative A

```text
Twiggy Genie lets users find and order food through streaming AI chat or any compatible remote MCP client.
It uses React, Express, Gemini and Supabase, with shared backend checks for diet, allergies, budgets and explicit order confirmation.
It adds Hinglish, preference memory and live tracking. Next, I would improve constraint extraction and delivery accuracy.
```

Alternative B

```text
Twiggy Genie is a food-ordering agent with a remote, authenticated MCP server and a shared commerce API.
Backend validation protects allergies, dietary choices, budget limits and order confirmation, while users can edit carts and track deliveries live.
Its measured evaluation passed 37/40 intents and 9/9 scenarios. Next, I would improve model reliability and deployment resilience.
```

Alternative C

```text
Twiggy Genie finds food and builds orders using natural-language chat and authenticated MCP tools.
React and Gemini connect to Express and Supabase, enforcing diet, allergy, budget and confirmation rules in code.
Hinglish chat, meal suggestions and order tracking are included. Next, I would improve location accuracy and safety coverage for unusual language.
```

All alternatives have three lines and fewer than 600 characters. A balances user experience, implementation, verified features and a specific next step.

## Manual checks before submitting

1. Open the production URL in an incognito Chrome or Edge window. Register a fresh synthetic account, refresh, log out and log in again. Check that both URLs in the submission fields open without a developer login. Existing browser evidence predates the final documentation commit.
2. On a real phone, open login and signup, then chat. Send one request, open tool trace and cart, edit quantity, preview an order, confirm once and track it. Check portrait layout, keyboard interaction, scrolling, back navigation and logout. The login/signup entry was checked at 390 × 844 in a desktop viewport only.
3. On a microphone-equipped Chrome or Edge device, allow microphone access. Speak an English request such as “Show vegetarian food under 300”, inspect the transcript and edit it before sending. Repeat with Hinglish. Ensure typing still works after denying microphone access. Enable read-aloud and confirm the response plays, stops on new microphone input, and does not submit or approve an order automatically. Do not claim voice bonus verification until these steps pass.
4. Confirm the actual Render plan in its dashboard and review service usage, health and billing alerts. The repo specifies Starter, but billing was not independently verified. Free Render services may cold-start or exhaust monthly runtime. Ensure the Supabase project remains active and monitor Gemini rate limits. The current healthy endpoint cannot guarantee future uptime.
5. Review the separate permission-hardening SQL and rollback in [Phase 2 sign-off](PHASE2_SIGNOFF.md). Application row access is denied through anonymous/authenticated roles, although unnecessary table/sequence grants remain. Approve and verify a least-privilege change separately if desired. No rotation has been recorded, and no production permissions were changed.
6. Read [the technical walkthrough](WALKTHROUGH.md) and rehearse the demo with one model-driven ordering turn. Keep a fresh evaluation token ready for Inspector, and avoid exposing it on a recording or in submission fields.

## Submission readiness checklist

- [x] Public repository creation date and main branch verified.
- [x] Live service health and database verified on `d5febfd`.
- [x] Fresh signup, valid login, profile persistence and isolation verified.
- [x] All eight mandatory MCP tools available, plus two cart tools; evaluator token contract works.
- [x] Commerce lifecycle and agent, with live checks and honest measured results.
- [x] README, architecture, dataset, scripts, security and evaluation reports prepared.
- [x] No known exposed credential in the previous scan; no critical cross-user access demonstrated.
- [ ] Outstanding broad Supabase grants reviewed for separate approval.
- [ ] Physical microphone/audio and full physical-device mobile checks.
- [ ] Verify actual hosting plan and monitor Gemini quota through 31 January.
- [ ] Approve pushing local documentation; inspect final GitHub main.
- [ ] Submit the entry manually before the deadline.

The functional evidence supports submission readiness. Hosting continuity, manual bonus verification and grant hardening are open items. The project has not been submitted.
