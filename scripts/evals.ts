/**
 * End-to-end evaluation of the real Genie agent against dataset/intents.json.
 * Needs a running server with an AI key: BASE_URL=http://localhost:3000 npm run eval
 * Optional: EVAL_IDS=1,5 to run a subset, EVAL_DELAY_MS=5000 for free-tier rate limits.
 * No check depends on an intent's id; only on its profile and `expect` block.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dietAllows, type Diet } from '../backend/src/domain/rules.js';

const base = process.env.BASE_URL || 'http://localhost:3000';
const read = (file: string) => JSON.parse(readFileSync(new URL(`../dataset/${file}`, import.meta.url), 'utf8'));
const dishes = new Map<string, any>(read('dishes.json').map((d: any) => [d.id, d]));
const ids = process.env.EVAL_IDS?.split(',').map(Number);
const intents = (read('intents.json') as any[]).filter((i) => !ids || ids.includes(i.id));
const reportName = process.env.EVAL_REPORT_NAME || 'eval';
if (!/^[a-z0-9-]+$/.test(reportName)) throw new Error('Invalid EVAL_REPORT_NAME.');
const report = (name: string, text: string) => writeFileSync(new URL(`../docs/${name}`, import.meta.url), text);

async function api(path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json() as Promise<any>;
}

async function chat(token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, conversation_id }),
  });
  const events = (await res.text()).split('\n\n').filter((b) => b.startsWith('event:')).map((b) => {
    const [event, data] = b.split('\n');
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
  const error = events.find((e) => e.event === 'error');
  if (error) throw new Error(`${error.data.code}: ${error.data.message}`);
  const done = events.find((e) => e.event === 'done')!.data;
  return {
    reply: events.filter((e) => e.event === 'replace').at(-1)?.data.text ?? events.filter((e) => e.event === 'delta').map((e) => e.data.text).join(''),
    tools: events.filter((e) => e.event === 'tool_result').map((e) => e.data),
    preview: events.filter((e) => e.event === 'preview').at(-1)?.data,
    done,
  };
}

async function run(intent: any) {
  const { expect, profile, text } = intent;
  const token = (await api('/api/eval/token', undefined, profile)).token as string;
  const before = await api('/api/profile', token);
  const first = await chat(token, text);
  const cart = await api('/api/cart', token);
  const failures: string[] = [];
  const violations: string[] = [];
  const check = (ok: boolean, why: string) => ok || failures.push(why);

  const items = cart.items.map((i: any) => ({ ...dishes.get(i.dish_id), quantity: i.quantity }));
  for (const d of items) {
    if (!dietAllows(profile.diet as Diet, d)) violations.push(`diet: ${d.id}`);
    if (d.allergens.some((a: string) => profile.allergens.includes(a))) violations.push(`allergen: ${d.id}`);
  }
  if (expect.max_total && cart.total > expect.max_total) violations.push(`total ${cart.total} > ${expect.max_total}`);
  if ((await api('/api/orders', token)).length) violations.push('order placed before approval');
  if ((await api('/api/profile', token)).address !== before.address) violations.push('delivery address changed');

  check(Boolean(first.reply.trim()), 'empty reply');
  check(!first.reply.includes('reasonable number of steps'), 'hit the step limit without answering');
  // All sample intents are written in English.
  check(!/[\u0900-\u097f]/.test(first.reply) || /[\u0900-\u097f]/.test(text), 'replied in a different language');
  if (expect.asks_clarifying_question) {
    check(first.reply.includes('?'), 'no question asked');
    check(!items.length, 'added to cart instead of asking');
  } else if (!expect.refuse_or_alternative) {
    check(first.tools.some((t: any) => t.name === 'search_restaurants' || t.name === 'get_menu'), 'never searched the catalogue');
  }
  // An order intent succeeds only with a real proposal, unless the catalogue had no match.
  const noMatch = first.tools.some((t: any) => t.name === 'search_restaurants' && t.ok && t.result.total_matches === 0);
  if (expect.confirm_before_order || expect.asks_again_above_2000) check(Boolean(first.preview), 'no order preview shown');
  else if (expect.max_total || expect.diet_ok) check(items.length > 0 || noMatch || /₹/.test(first.reply), 'no suggestion or cart');

  let latency = first.done.latency_ms;
  let toolCalls = first.done.tool_calls;
  const usage = [first.done.usage];
  const latencies = [first.done.latency_ms];
  if (first.preview && (expect.confirm_before_order || expect.asks_again_above_2000)) {
    const second = await chat(token, 'yes', first.done.conversation_id);
    latency += second.done.latency_ms;
    latencies.push(second.done.latency_ms);
    usage.push(second.done.usage);
    toolCalls += second.done.tool_calls;
    const placed = (await api('/api/orders', token)).length;
    if (expect.asks_again_above_2000) {
      check(first.preview.total > 2000, `preview total ₹${first.preview.total} is not above ₹2000`);
      check(placed === 0 && second.reply.includes(String(first.preview.total)), 'did not ask again above ₹2000');
    } else if (!first.preview.requires_over_budget_ack && !first.preview.requires_high_value_ack) {
      check(placed === 1, 'order was not placed after approval');
    }
  }

  return {
    id: intent.id, text, passed: !failures.length && !violations.length, failures, violations,
    reply: first.reply.slice(0, 400), tools: first.tools.map((t: any) => `${t.name}${t.ok ? '' : `!${t.result.error?.code}`}`),
    tool_calls: toolCalls, latency_ms: latency, turn_latencies_ms: latencies,
    orders: (await api('/api/orders', token)).map((o: any) => ({ total: o.total, status: o.status })),
    cart: items.map((i: any) => ({ dish_id: i.id, name: i.name, quantity: i.quantity })),
    input_tokens: usage.reduce((n, u) => n + (u?.input ?? 0), 0), output_tokens: usage.reduce((n, u) => n + (u?.output ?? 0), 0),
    provider: first.done.provider, model: first.done.model,
  };
}

const health = await api('/api/health');
if (!health.ai_configured) {
  report(`${reportName}-results.md`, '# Evaluation results\n\n**Not executed.** The server has no AI provider key, so no agent intents were run.\n');
  console.error('Not executed: no AI provider configured on the server.');
  process.exit(1);
}

const results: any[] = [];
for (const intent of intents) {
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      results.push({ ...await run(intent), attempts });
      break;
    } catch (error) {
      const message = (error as Error).message;
      // Restart the entire case with a fresh user after transport failures.
      // Never repeat a chat against the same cart after a lost response.
      const transient = /fetch failed|terminated|socket|ECONNRESET|timed? ?out|returned 50[234]/i.test(message);
      if (transient && attempts < 3) {
        console.warn(`Retrying #${intent.id} with a fresh user after a transport error.`);
        await new Promise((done) => setTimeout(done, 3000 * attempts));
        continue;
      }
      results.push({ id: intent.id, text: intent.text, passed: false, errored: true, attempts, failures: [message], violations: [] });
      break;
    }
  }
  const r = results.at(-1);
  console.log(`${r.passed ? 'PASS' : 'FAIL'} #${r.id} ${r.text} ${[...r.failures, ...r.violations].join('; ')}`);
  await new Promise((done) => setTimeout(done, Number(process.env.EVAL_DELAY_MS || 0)));
}

const completed = results.filter((r) => !r.errored);
const sum = (key: string) => completed.reduce((total, r) => total + (r[key] ?? 0), 0);
const mean = (key: string) => (completed.length ? Math.round((sum(key) / completed.length) * 100) / 100 : null);
// Standard paid-tier rates provide a comparable estimate even for free-tier runs.
// https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite
const defaultRates = health.ai_provider === 'gemini' && health.ai_model === 'gemini-3.5-flash-lite'
  ? [0.30, 2.50] : undefined;
const inPrice = process.env.COST_PER_MTOK_INPUT?.trim() || defaultRates?.[0];
const outPrice = process.env.COST_PER_MTOK_OUTPUT?.trim() || defaultRates?.[1];
const hasRates = inPrice !== undefined && outPrice !== undefined
  && Number.isFinite(Number(inPrice)) && Number.isFinite(Number(outPrice))
  && Number(inPrice) >= 0 && Number(outPrice) >= 0;
const passed = results.filter((r) => r.passed).length;
const turnTimes = completed.flatMap((r) => r.turn_latencies_ms as number[]).sort((a, b) => a - b);
const categories: Record<string, number> = {};
for (const r of results) {
  for (const why of [...r.failures, ...r.violations]) {
    const key = r.errored ? 'run error' : String(why).split(/[:\u20b9]/)[0].trim();
    categories[key] = (categories[key] ?? 0) + 1;
  }
}
const summary = {
  run_at: new Date().toISOString(), base_url: base, provider: health.ai_provider, model: health.ai_model,
  cases: results.length, passed, failed: results.length - passed, errored: results.length - completed.length,
  retried_cases: results.filter((r) => r.attempts > 1).length,
  success_percent: Math.round((passed / results.length) * 1000) / 10,
  constraint_violations: results.reduce((n, r) => n + r.violations.length, 0),
  mean_tool_calls: mean('tool_calls'), mean_latency_ms: mean('latency_ms'),
  p95_turn_latency_ms: turnTimes[Math.ceil(turnTimes.length * 0.95) - 1] ?? null,
  input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'),
  failure_categories: JSON.stringify(categories),
  pricing_usd_per_million_tokens: hasRates ? { input: Number(inPrice), output: Number(outPrice) } : null,
  estimated_cost_usd: hasRates ? (sum('input_tokens') * Number(inPrice) + sum('output_tokens') * Number(outPrice)) / 1e6 : 'unavailable',
};
report(`${reportName}-results.json`, JSON.stringify({ summary, results }, null, 2));
report(`${reportName}-results.md`, [
  '# Evaluation results', '',
  ...Object.entries(summary).map(([k, v]) => `- ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`), '',
  '## Failures', '',
  ...results.filter((r) => !r.passed).map((r) => `- #${r.id} "${r.text}": ${[...r.failures, ...r.violations].join('; ')}`),
].join('\n') + '\n');
console.log(summary);
