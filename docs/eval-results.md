# Evaluation results

- run_at: 2026-12-25T14:18:49.772Z
- base_url: http://localhost:3100
- provider: gemini
- model: gemini-3.5-flash-lite
- cases: 40
- passed: 37
- failed: 3
- errored: 0
- retried_cases: 0
- success_percent: 92.5
- constraint_violations: 0
- mean_tool_calls: 1.78
- mean_latency_ms: 4649.68
- p95_turn_latency_ms: 8815
- input_tokens: 312805
- output_tokens: 2983
- failure_categories: {"no order preview shown":3}
- pricing_usd_per_million_tokens: {"input":0.3,"output":2.5}
- estimated_cost_usd: 0.101299

## Failures

- #5 "order 10 paneer biryanis for the office": no order preview shown
- #15 "chicken biryani for two": no order preview shown
- #29 "chicken biryani for two": no order preview shown
