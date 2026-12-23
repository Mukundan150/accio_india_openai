import { useEffect, useState } from 'react';
import { api, session } from '../api';

export default function McpGuide() {
  const [info, setInfo] = useState<any>(null);
  const [show, setShow] = useState(false);
  useEffect(() => { api('/mcp-info').then(setInfo).catch(() => {}); }, []);
  if (!info) return <p className="text-sm text-muted">Loading…</p>;
  const block = (text: string) => <pre className="overflow-x-auto rounded-xl bg-ink p-3 text-xs text-white">{text}</pre>;
  return (
    <div className="max-w-3xl space-y-4 text-sm">
      <h1 className="text-2xl font-bold">Connect your AI assistant (MCP)</h1>
      <p>Endpoint (Streamable HTTP): <code className="chip">{info.url}</code></p>
      <section className="card space-y-2">
        <h2 className="font-bold">1. Get a bearer token</h2>
        <p>Use your own session token (expires after 7 days, never share it):</p>
        <button className="btn-ghost" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'} my token</button>
        {show && block(session.get() ?? '')}
        <p>Or create an isolated test user:</p>
        {block(`curl -X POST ${info.url.replace(/\/mcp$/, '')}/api/eval/token -H "content-type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`)}
      </section>
      <section className="card space-y-2">
        <h2 className="font-bold">2. Configure the client</h2>
        <p>Claude Code:</p>
        {block(`claude mcp add --transport http twiggy ${info.url} --header "Authorization: Bearer <token>"`)}
        <p>Cursor (<code>mcp.json</code>):</p>
        {block(JSON.stringify({ mcpServers: { twiggy: { url: info.url, headers: { Authorization: 'Bearer <token>' } } } }, null, 2))}
        <p>MCP Inspector: run <code>npx @modelcontextprotocol/inspector</code>, choose Streamable HTTP, paste the URL and add the Authorization header.</p>
      </section>
      <section className="card space-y-2">
        <h2 className="font-bold">Tools</h2>
        {info.tools.map((t: any) => (
          <details key={t.name}>
            <summary className="cursor-pointer"><code className="font-semibold">{t.name}</code> — {t.description}</summary>
            {block(JSON.stringify(t.input, null, 2))}
          </details>
        ))}
      </section>
    </div>
  );
}
