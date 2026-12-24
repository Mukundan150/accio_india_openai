import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { api, session } from '../api';
import Skeleton from '../components/Skeleton';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setResult('Copied'); } catch { setResult('Copy failed'); }
    setTimeout(() => setResult(''), 2000);
  };
  return (
    <button type="button" className="btn-ghost shrink-0" aria-label={`Copy ${label}`} onClick={copy}>
      {result === 'Copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}<span role="status">{result || 'Copy'}</span>
    </button>
  );
}

/** Wraps instead of scrolling sideways. `shown` lets a secret be copied while only its mask is on screen. */
const Code = ({ text, label, shown = text }: { text: string; label: string; shown?: string }) => (
  <div className="flex items-start gap-2 rounded-xl bg-ink p-2">
    <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all p-1 text-xs text-white">{shown}</pre>
    <CopyButton text={text} label={label} />
  </div>
);

export default function McpGuide() {
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [show, setShow] = useState(false);
  const load = useCallback(() => {
    setError('');
    api('/mcp-info').then(setInfo).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (!info) {
    return error
      ? <div role="alert" className="card text-sm text-error"><p>{error}</p><button className="btn-ghost mt-2" onClick={load}>Retry</button></div>
      : <Skeleton rows={3} />;
  }
  const token = session.get() ?? '';
  const curl = `curl -X POST ${info.url.replace(/\/mcp$/, '')}/api/eval/token -H "content-type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`;
  const claude = `claude mcp add --transport http twiggy ${info.url} --header "Authorization: Bearer <token>"`;
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url: info.url, headers: { Authorization: 'Bearer <token>' } } } }, null, 2);
  return (
    <div className="mx-auto max-w-3xl space-y-4 text-sm">
      <h1 className="title">Connect your AI assistant (MCP)</h1>
      <div className="space-y-1"><p className="label">Endpoint (Streamable HTTP)</p><Code text={info.url} label="endpoint" /></div>
      <section className="card space-y-2">
        <h2 className="font-bold">1. Get a bearer token</h2>
        <p>Use your own session token (expires after 7 days, never share it):</p>
        <Code text={token} label="my token" shown={show ? token : '•'.repeat(24)} />
        <button className="btn-ghost" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'} my token</button>
        <p>Or create an isolated test user:</p>
        <Code text={curl} label="test user command" />
      </section>
      <section className="card space-y-2">
        <h2 className="font-bold">2. Configure the client</h2>
        <p>Claude Code:</p>
        <Code text={claude} label="Claude Code command" />
        <p>Cursor (<code>mcp.json</code>):</p>
        <Code text={cursor} label="Cursor configuration" />
        <p>MCP Inspector: run <code>npx @modelcontextprotocol/inspector</code>, choose Streamable HTTP, paste the URL and add the Authorization header.</p>
      </section>
      <section className="card space-y-2">
        <h2 className="font-bold">Tools</h2>
        {info.tools.map((t: any) => (
          <details key={t.name} className="group rounded-xl border border-orange-100">
            <summary className="flex min-h-11 cursor-pointer list-none items-start gap-2 p-2">
              <ChevronRight size={16} className="mt-0.5 shrink-0 transition group-open:rotate-90" aria-hidden />
              <span className="min-w-0"><code className="block font-semibold break-all">{t.name}</code><span className="text-muted">{t.description}</span></span>
            </summary>
            <div className="p-2 pt-0"><Code text={JSON.stringify(t.input, null, 2)} label={`${t.name} input schema`} /></div>
          </details>
        ))}
      </section>
    </div>
  );
}
