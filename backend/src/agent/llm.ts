/** Minimal provider abstraction: one "turn" of a tool-calling model. No SDKs, just HTTP. */
export interface ToolSpec { name: string; description: string; parameters: any }
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export type Msg =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls?: ToolCall[]; raw?: { provider: string; parts: unknown[] } }
  | { role: 'tool'; results: { id: string; name: string; result: unknown }[] };

export interface Turn {
  /** The provider stopped early (length, safety, malformed call or a dropped stream). */
  incomplete?: boolean;
  text: string;
  toolCalls: ToolCall[];
  raw?: { provider: string; parts: unknown[] };
  usage: { input: number; output: number } | null;
}

export interface LlmProvider {
  name: string;
  model: string;
  turn(system: string, history: Msg[], tools: ToolSpec[], onText: (delta: string) => void, signal?: AbortSignal): Promise<Turn>;
}

/** Keeps only the JSON Schema keywords that function-calling APIs accept. */
export function simplifySchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (schema.anyOf) return simplifySchema(schema.anyOf.find((s: any) => s.type !== 'null'));
  const out: any = {};
  for (const key of ['type', 'description', 'enum', 'required', 'minimum', 'maximum']) {
    if (schema[key] !== undefined) out[key] = schema[key];
  }
  if (schema.items) out.items = simplifySchema(schema.items);
  if (schema.properties) out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, simplifySchema(v)]));
  return out;
}

export class LlmError extends Error {}

/** Waits as long as the provider asks (rate limits say when to retry), up to a minute. */
export function retryDelayMs(body: string, attempt: number): number {
  const asked = body.match(/"retryDelay":\s*"([\d.]+)s"|retry in ([\d.]+)s/i);
  if (asked) return Math.min(Number(asked[1] ?? asked[2]) + 1, 60) * 1000;
  // Jitter, so requests that failed together do not all return together.
  return Math.round(2000 * 3 ** attempt * (1 + Math.random() / 2));
}

/** A used-up daily quota does not recover in seconds, so waiting and asking again only delays the answer. */
export const isDailyQuota = (body: string) => /PerDay|per day/i.test(body);

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      console.error('LLM request failed:', (error as Error).name);
      throw new LlmError('The AI provider did not respond in time. Please try again.');
    }
    if (response.ok) return response;
    const detail = await response.text();
    const usedUp = response.status === 429 && isDailyQuota(detail);
    if ([429, 500, 503].includes(response.status) && attempt < 2 && !usedUp) {
      await new Promise((r) => setTimeout(r, retryDelayMs(detail, attempt)));
      continue;
    }
    // Provider error bodies are untrusted and can contain credentials or request data.
    console.error('LLM request failed', response.status);
    if (usedUp) throw new LlmError('The AI assistant has used up today\u2019s quota. You can still browse, use your cart, order and track orders.');
    throw new LlmError(response.status === 429 ? 'The AI provider rate limit was reached. Try again shortly.' : `The AI provider returned an error (${response.status}).`);
  }
}

function gemini(apiKey: string, model: string): LlmProvider {
  const toContent = (m: Msg) => {
    if (m.role === 'user') return { role: 'user', parts: [{ text: m.text }] };
    if (m.role === 'tool') {
      return { role: 'user', parts: m.results.map((r) => ({ functionResponse: { id: r.id, name: r.name, response: { result: r.result } } })) };
    }
    // Model parts are echoed back untouched: Gemini requires its thought signatures to be returned.
    if (m.raw?.provider === 'gemini' && m.raw.parts.length) return { role: 'model', parts: m.raw.parts };
    const calls = (m.toolCalls ?? []).map((c, i) => ({
      functionCall: { id: c.id, name: c.name, args: c.args },
      ...(i === 0 ? { thoughtSignature: 'skip_thought_signature_validator' } : {}),
    }));
    return { role: 'model', parts: [...(m.text || !calls.length ? [{ text: m.text || '.' }] : []), ...calls] };
  };

  return {
    name: 'gemini',
    model,
    async turn(system, history, tools, onText, signal) {
      const response = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
        { 'x-goog-api-key': apiKey },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: history.map(toContent),
          ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
        },
        signal,
      );
      const parts: any[] = [];
      let finish = '';
      let usage: Turn['usage'] = null;
      let buffer = '';
      const decoder = new TextDecoder();
      for await (const chunk of response.body as any) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = JSON.parse(line.slice(5));
          for (const part of data.candidates?.[0]?.content?.parts ?? []) {
            parts.push(part);
            if (part.text && !part.thought) onText(part.text);
          }
          finish = data.candidates?.[0]?.finishReason ?? finish;
          const u = data.usageMetadata;
          if (u) usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
        }
      }
      if (finish !== 'STOP') console.warn('LLM turn ended with', finish || 'no finish reason');
      return {
        incomplete: finish !== 'STOP',
        text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(''),
        toolCalls: parts.filter((p) => p.functionCall).map((p, i) => ({
          id: p.functionCall.id ?? `call_${Date.now()}_${i}`, name: p.functionCall.name, args: p.functionCall.args ?? {},
        })),
        raw: { provider: 'gemini', parts },
        usage,
      };
    },
  };
}

/** Groq, OpenRouter and OpenAI share the chat-completions format. */
function openAiCompatible(name: string, baseUrl: string, apiKey: string, model: string): LlmProvider {
  const toMessages = (m: Msg): any[] => {
    if (m.role === 'user') return [{ role: 'user', content: m.text }];
    if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: JSON.stringify(r.result) }));
    return [{
      role: 'assistant',
      content: m.text || null,
      ...(m.toolCalls?.length
        ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
        : {}),
    }];
  };
  return {
    name,
    model,
    async turn(system, history, tools, onText, signal) {
      const response = await post(`${baseUrl}/chat/completions`, { authorization: `Bearer ${apiKey}` }, {
        model,
        messages: [{ role: 'system', content: system }, ...history.flatMap(toMessages)],
        ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: t })) } : {}),
      }, signal);
      const data: any = await response.json();
      const message = data.choices?.[0]?.message ?? {};
      if (message.content) onText(message.content);
      const finish = data.choices?.[0]?.finish_reason;
      return {
        incomplete: !['stop', 'tool_calls'].includes(finish),
        text: message.content ?? '',
        toolCalls: (message.tool_calls ?? []).map((c: any) => {
          let args = {};
          try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* the tool will report a validation error */ }
          return { id: c.id, name: c.function.name, args };
        }),
        usage: data.usage ? { input: data.usage.prompt_tokens, output: data.usage.completion_tokens } : null,
      };
    },
  };
}

/** Returns null when no key is configured. There is deliberately no scripted fallback. */
export function providerFromEnv(env = process.env): LlmProvider | null {
  const provider = env.AI_PROVIDER || 'gemini';
  if (provider === 'gemini') {
    return env.GEMINI_API_KEY ? gemini(env.GEMINI_API_KEY, env.GEMINI_MODEL || env.AI_MODEL || 'gemini-3.5-flash-lite') : null;
  }
  const hosts: Record<string, [string, string | undefined]> = {
    groq: ['https://api.groq.com/openai/v1', env.GROQ_API_KEY],
    openrouter: ['https://openrouter.ai/api/v1', env.OPENROUTER_API_KEY],
    openai: ['https://api.openai.com/v1', env.OPENAI_API_KEY],
  };
  const [url, key] = hosts[provider] ?? [];
  return url && key && env.AI_MODEL ? openAiCompatible(provider, url, key, env.AI_MODEL) : null;
}
