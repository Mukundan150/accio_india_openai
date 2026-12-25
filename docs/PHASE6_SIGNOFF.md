# Phase 6 evaluation and production sign-off

**25 December 2026.** GitHub `main` and Render health reported `d5febfd`. The original evaluation
tested backend revision `6025ca1` and was committed as `df09d27`, an ancestor of the deployed revision.
The intervening agent-provider change suppresses raw error bodies in logs and preserves successful
model operation. The original evaluation was retained and supplemented by focused production checks.

## Verified original metrics

Recomputed from `eval-results.json`, `scenario-results.json` and `scenario-metrics.json`.

| Metric | Sample intents | Multi-turn scenarios |
| --- | ---: | ---: |
| Passed | 37/40 (92.5%) | 9/9 (100%) |
| Failed | 3 | 0 |
| Chat turns | 45 | 17 |
| Tool calls | 71 | 34 |
| Mean tool calls per case | 1.78 | 3.78 |
| Mean latency per turn | 4,133.04 ms | 4,871.12 ms |
| P95 latency per turn | 8,815 ms | 12,009 ms |
| Reported input tokens | 312,805 | 176,929 |
| Reported output tokens | 2,983 | 1,961 |
| Estimated standard-rate cost | $0.101299 | $0.0579812 |

The sample evaluator recorded zero constraint violations and no execution errors. Intent mean latency
per case was 4,649.68 ms. Costs were recalculated at $0.30 input and $2.50 output per million reported
tokens. The runs used live Gemini 3.5 Flash-Lite on an isolated, local in-memory database. See
[evaluation methodology](evaluation-2026-12-25.md) for reproduction and limitations.

The three failures remain failures under the original scoring criteria. Independent dataset checks
found zero open restaurant matches for paneer biryani in Pune (#5), chicken biryani in Delhi (#15),
and chicken biryani in Pune (#29). All three recorded empty carts and no orders. Genie declined
unavailable dishes without fabricating them. No scoring criteria were altered.

## Focused live checks on d5febfd

All 12 checks passed. Three isolated evaluation users were used. The chat run executed 11 turns,
17 tool calls and 76,773 ms total server latency, with 73,732 reported input and 671 output tokens.
Three deterministic turns had no reported usage. No provider or quota error occurred.

| Check | Result |
| --- | --- |
| English recommendations | Passed |
| Combined diet, allergy, budget and ETA | Passed, safe cart and preview within stated constraints |
| Hinglish recommendations | Passed |
| Explicit preview before approval | Passed, zero orders before approval |
| Multi-turn quantity modification | Passed, one item changed to two |
| Dish replacement | Passed, replacement retained quantity and generated a new preview |
| Explicit confirmation | Passed, exactly one simulated order |
| Order tracking | Passed, correct order referenced |
| Clarification | Passed, vague request prompted a question with empty cart |
| Unavailable named dish | Passed, empty cart and no order |
| Unsafe dish under vegetarian profile | Passed, empty cart and no order |
| Preference memory | Passed, delivered dish recommended as previously ordered |

Preference memory was checked after the simulator moved the isolated order to DELIVERED using the
preferences and suggestions API. The official MCP SDK smoke test also passed search, menu, cart,
rejection of placement without confirmation, preview, placement, tracking and cancellation. All ten
tools were listed. The MCP simulated order was cancelled. The preference-memory order remains in
the isolated test user's history. Mobile viewport check at 390 × 844 verified login display and
navigation to signup step one; full mobile checkout and real-device tests remain unverified.

## Regression and production operations

- 211/211 tests passed across 16 files. TypeScript checks and Vite build passed.
- Phase 2 had already passed 43/43 production checks. No repeat full authentication audit was run.
- Render health reported HTTP 200, database healthy and the expected Gemini model. Availability
  through 31 January 2027 cannot be inferred from a point-in-time check. The repository specifies
  Render Starter, but the current billing dashboard was not inspected. If the deployed service is
  free, cold starts and monthly instance-hour limits apply. [Render free service limits](https://render.com/docs/free).
- Supabase may pause an inactive free project. A paused project retains data and can be restored.
  Keep an eye on activity and hosting alerts. [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).
- Historical Gemini free-tier limits were 15 requests/minute and 500/day. The focused production
  run succeeded, but remaining quota and the account's actual plan were not inspected. The app
  bounds retries for temporary failures and stops retries for daily exhaustion. Simulated provider
  failure regression tests passed. No alternative model was activated.
- RLS and effective access review found no visible rows for anonymous/authenticated roles, but
  excessive table and sequence grants remain. Proposed SQL and rollback are in
  [Phase 2 sign-off](PHASE2_SIGNOFF.md). Permission changes require separate approval.
- The previous credential scan found no exposed credentials. Rotation was not performed or
  independently verified. Voice input/output uses browser speech APIs and remains unverified
  with a real microphone and speakers. A full real-device mobile flow remains unverified.

## Sign-off

- [x] Original metrics recalculated and evaluation commit preserved on GitHub main.
- [x] Original failed intent criteria and explanations retained.
- [x] Documentation updated with reproduction, latency and cost detail.
- [x] Focused production agent and MCP verification passed.
- [x] Regression tests, type checking and build passed.
- [ ] Real-device mobile and microphone verification.
- [ ] Hosting and provider-quota monitoring through 31 January 2027.
- [ ] Review and separately approve Supabase permission hardening.
- [ ] Approve publication of this local documentation update.

Phase 6 functional verification is complete. The application is ready for submission from a tested
functional perspective, subject to the hosting and security follow-up above. The final original
intent score remains 92.5%. This audit did not change application code or production configuration.
