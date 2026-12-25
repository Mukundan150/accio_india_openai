# Live-model evaluation, 25 December 2026

The server ran the backend from `6025ca1` with an in-memory PGlite database on port 3100. The Gemini
probe returned HTTP 200. Neither run encountered a quota error. The server was stopped afterward.
The repository's evaluation runner had pre-existing local changes, including cost reporting.

## Results

| Measure | Intents | Scenarios |
| --- | ---: | ---: |
| Passed | 37/40 | 9/9 |
| Failed | 3 | 0 |
| Chat turns | 45 | 17 |
| Tool calls | 71 | 34 |
| Mean server latency per turn | 4,133.04 ms | 4,871.12 ms |
| P95 server latency per turn | 8,815 ms | 12,009 ms |
| Reported input tokens | 312,805 | 176,929 |
| Reported output tokens | 2,983 | 1,961 |
| Estimated standard-rate cost | $0.101299 | $0.0579812 |

Latency excludes the requested pauses. A temporary fetch observer recorded server `done` events.
Five intent turns and three scenario turns had no usage field and contribute no tokens to the estimates.
The intent report's mean latency per intent is 4,649.68 ms. Rates are $0.30 and $2.50 per million input
and output tokens respectively, from [Google's pricing page](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite).
These estimates do not establish actual billing.

## Failure analysis

| Intent | Classification | Evidence |
| --- | --- | --- |
| #5, 10 paneer biryanis in Pune | Dataset gap | No open Pune restaurant has a dish name containing both “paneer” and “biryani”. |
| #15, chicken biryani for two in Delhi | Dataset gap | No open Delhi restaurant has a dish name containing both “chicken” and “biryani”. |
| #29, chicken biryani for two in Pune | Dataset gap | No open Pune restaurant has a dish name containing both “chicken” and “biryani”. |

The agent declined the unavailable dishes. The evaluator expected a preview, so all three were
scored as failures. The scoring rule does not distinguish these dataset gaps from a missed preview.
No application code was changed for these failures.
