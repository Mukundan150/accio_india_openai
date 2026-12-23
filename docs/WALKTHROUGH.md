# 20-minute walkthrough

## Running order
1. (2 min) Problem and product: order food over MCP, safely.
2. (3 min) Architecture diagram in ARCHITECTURE.md: one service layer behind REST and MCP.
3. (6 min) Demo: register → ask in chat → open the tool trace → preview → approve → watch tracking →
   get an eval token → connect MCP Inspector → try adding a forbidden dish → try `place_order` without a preview.
4. (6 min) Guardrails and confirmation code.
5. (3 min) Testing, evaluation, limitations.

## Questions to prepare

**Why MCP?** Any compatible assistant can use the same tools. Genie itself is an MCP client, so there is one
tool implementation. See `mcp/server.ts` (`TOOLS`, `handleMcp`) and `agent/agent.ts` (`chat`).

**How are users isolated?** `requireAuth` (`auth/auth.ts`) maps the token hash to a user ID. `buildMcpServer(userId)`
closes over it, so tool arguments cannot name another user.

**How does the agent choose tools?** The model receives tool names, descriptions and schemas from `listTools`,
minus `place_order`, and loops up to eight steps.

**How is ambiguity handled?** The system prompt asks for one question when a request is not actionable.
This is model behaviour: only the evaluation can show how reliable it is.

**Why enforce confirmation in the backend?** A prompt is a request, not a guarantee. `placeOrder`
(`commerce/orders.ts`) rejects anything without a valid ID.

**Expiry and replay?** `expires_at`, `consumed_at`, `for update` row locks, cart and profile versions, and a unique
`confirmation_hash`. Test: "places only one order when called simultaneously".

**Diet and allergens?** `dietAllows`, `conflictingAllergens` (`domain/rules.ts`), run by `assertCartValid`
(`commerce/cart.ts`) at every step. "nuts" excludes both nut types; unknown allergens are rejected.

**Prompt injection?** Descriptions are never selected (`DISH_SELECT`). Even a fooled model cannot place an
order or change the address: it has no tool for either.

**ETA?** `distanceKm` (Haversine) and `estimateEta`: slowest preparation + travel at 22 km/h.

**Why SSE?** Updates flow one way, over ordinary HTTP. `fetch` streaming is used so the token stays in a header.

**Database decisions?** Integer rupees, price snapshots, one cart row per user used as a lock, versions to
invalidate previews.

**Preference memory?** `getPreferences`: counts over delivered orders since the last reset. Suggestions pass the
same diet and allergy filter and never place anything.

**How are evaluations measured?** `scripts/evals.ts`; see ARCHITECTURE.md.

**A genuine failure and its fix?** Observed during development on 23 December 2026:
- The official MCP client rejected tool results ("must NOT have additional properties") because the output
  schemas were strict. Fixed with `z.looseObject` in `buildMcpServer`.
- The chat page crashed when navigating away: newer browsers return a promise from `scrollIntoView`, which the
  effect returned to React as a cleanup function. Fixed with braces in `Chat.tsx`.
- A failed model call could leave an old preview approvable. Fixed by saving `pending = null` before the call.

From the live evaluation: intent #34 ("a dessert under 150") searched repeatedly and hit the step limit,
because an empty result gave the model nothing to act on, and the runner wrongly counted it as a pass. Fixed by
explaining empty searches (`noMatchHelp`), withholding tools on the last step, and tightening the runner.
More in [eval-notes.md](eval-notes.md).

**What next?** Real geocoding, group ordering, structured constraint extraction, shared rate limiting.
