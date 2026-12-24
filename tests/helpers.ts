import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { db, initDb, seedCatalogue } from '../backend/src/database/db.js';
import { createApp } from '../backend/src/app.js';
import type { LlmProvider } from '../backend/src/agent/llm.js';

/** Real HTTP server over a real (in-memory) Postgres with the full dataset. */
export async function startServer(llm: LlmProvider | null = null) {
  await initDb('memory://');
  await seedCatalogue();
  const server: Server = await new Promise((resolve) => {
    const s = createApp(llm).listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as any };
  }
  const evalToken = async (profile: object = {}) =>
    (await call('POST', '/api/eval/token', undefined, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500, ...profile })).body.token as string;

  async function mcp(token: string) {
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }));
    const tool = async (name: string, args: Record<string, unknown> = {}) => {
      const r: any = await client.callTool({ name, arguments: args });
      const data = r.structuredContent ?? (() => { try { return JSON.parse(r.content[0].text); } catch { return { raw: r.content[0].text }; } })();
      return { isError: Boolean(r.isError), data };
    };
    return { client, tool };
  }

  /** Chat over SSE and collect the events. */
  async function chat(token: string, message: string, conversation_id?: string, dish_id?: string) {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message, conversation_id, dish_id }),
    });
    const events = (await res.text()).split('\n\n').filter((b) => b.startsWith('event:')).map((block) => {
      const [event, data] = block.split('\n');
      return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
    });
    return {
      events,
      text: events.filter((e) => e.event === 'delta').map((e) => e.data.text).join(''),
      conversation: events.find((e) => e.event === 'conversation')?.data.id as string,
      find: (name: string) => events.find((e) => e.event === name)?.data,
    };
  }

  const stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
  return { base, call, evalToken, mcp, chat, stop };
}
