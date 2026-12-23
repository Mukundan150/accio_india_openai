import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Mic, MicOff, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { api, cartChanged, stream } from '../api';
import { canListen, canSpeak, listen, speak, speechLang } from '../speech';
import PreviewCard from '../components/PreviewCard';
import OrderTracker from '../components/OrderTracker';
import DishCard from '../components/DishCard';
import ReplyText from '../components/ReplyText';
import { offersChoices, suggestedDishes } from '../suggestions';

interface Message { role: 'user' | 'assistant'; content: string; meta?: { trace?: any[]; preview?: any; order?: any }; running?: string }

const LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Adding to your cart',
  update_cart_item: 'Updating your cart', clear_cart: 'Emptying your cart', view_cart: 'Checking your cart',
  preview_order: 'Preparing the order preview', place_order: 'Placing your order', track_order: 'Tracking your order', cancel_order: 'Cancelling your order',
};
const IDEAS = ['Something spicy under ₹300 in 30 minutes, no peanuts', 'A light dinner under ₹350', 'Mujhe 300 rupees ke andar kuch spicy veg chahiye', 'Where is my order?'];

function outcome(t: any) {
  if (!t.ok) return `${t.result.error?.code}: ${t.result.error?.message}`;
  if (t.name === 'search_restaurants') return `${t.result.total_matches} restaurants match`;
  if (t.result.total !== undefined) return `total ₹${t.result.total}`;
  return 'done';
}

export default function Chat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState<any>(null);
  const [language, setLanguage] = useState('en');
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(localStorage.getItem('autoSpeak') === '1');
  const conversation = useRef<string | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api('/suggestions').then(setSuggestions).catch(() => {});
    api('/profile').then((p) => setLanguage(p.language)).catch(() => {});
    return () => { abort.current?.abort(); stopListening.current?.(); if (canSpeak) speechSynthesis.cancel(); };
  }, []);
  useEffect(() => {
    if (id === conversation.current) return;
    conversation.current = id;
    setMessages([]);
    if (id) api(`/conversations/${id}`).then(setMessages).catch((e) => setError(e.message));
  }, [id]);
  // Braces matter: newer browsers return a promise from scrollIntoView, which React would treat as cleanup.
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    stopListening.current?.();
    setBusy(true); setError(''); setInput('');
    const reply: Message = { role: 'assistant', content: '', meta: { trace: [] }, running: 'Thinking' };
    setMessages((m) => [...m, { role: 'user', content: text }, reply]);
    const update = () => setMessages((m) => [...m.slice(0, -1), { ...reply, meta: { ...reply.meta } }]);
    abort.current = new AbortController();
    try {
      await stream('/chat', (event, data) => {
        if (event === 'conversation' && !conversation.current) {
          conversation.current = data.id;
          navigate(`/chat/${data.id}`, { replace: true });
          window.dispatchEvent(new Event('conversations-changed'));
        } else if (event === 'delta') { reply.content += data.text; reply.running = undefined; }
        else if (event === 'tool_start') reply.running = LABELS[data.name] ?? data.name;
        else if (event === 'tool_result') { reply.meta!.trace = [...reply.meta!.trace!, data]; reply.running = 'Thinking'; }
        else if (event === 'preview') reply.meta!.preview = data;
        else if (event === 'order') { reply.meta!.order = data; cartChanged(); }
        else if (event === 'cart_changed') cartChanged();
        else if (event === 'error') setError(data.message);
        else if (event === 'done' && autoSpeak && canSpeak) speak(reply.content);
        update();
      }, abort.current.signal, { message: text, conversation_id: conversation.current });
    } catch (e) {
      if (!abort.current.signal.aborted) setError((e as Error).message);
    }
    reply.running = undefined;
    update();
    setBusy(false);
  };

  const toggleMic = () => {
    if (listening) return stopListening.current?.();
    if (!localStorage.getItem('voiceConsent')) {
      if (!confirm('Voice input uses your browser’s speech recognition, which may send audio to the browser vendor (for example Google in Chrome). Continue?')) return;
      localStorage.setItem('voiceConsent', '1');
    }
    setListening(true);
    stopListening.current = listen(speechLang(language), setInput, (err) => {
      setListening(false);
      stopListening.current = null;
      if (err && err !== 'aborted') setError(`Voice input failed: ${err}`);
    });
  };

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content;

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto pb-4">
        {messages.length === 0 && (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold">{suggestions?.greeting ?? 'What are you craving?'}</h1>
            <div className="flex flex-wrap gap-2">{IDEAS.map((idea) => <button key={idea} className="btn-ghost text-left" onClick={() => send(idea)}>{idea}</button>)}</div>
            {suggestions?.dishes.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {suggestions.dishes.map((d: any) => <DishCard key={d.dish_id} dish={d} note={`${d.restaurant_name} · ${d.reason}`} />)}
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
            {(m.meta?.trace?.length ?? 0) > 0 && (
              <details className="text-xs text-muted">
                <summary className="cursor-pointer">{m.meta!.trace!.length} tool calls · {m.meta!.trace!.map((t) => LABELS[t.name] ?? t.name).join(' → ')}</summary>
                {m.meta!.trace!.map((t, n) => (
                  <details key={n} className="ml-3 mt-1">
                    <summary className={`cursor-pointer ${t.ok ? '' : 'text-red-600'}`}>{t.name}: {outcome(t)}</summary>
                    <pre className="max-h-48 overflow-auto rounded-lg bg-white p-2">{JSON.stringify({ input: t.args, output: t.result }, null, 2)}</pre>
                  </details>
                ))}
              </details>
            )}
            {m.running && <p className="animate-pulse text-sm text-muted">{m.running}…</p>}
            {m.content && (
              <div className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${m.role === 'user' ? 'bg-brand-dark text-white' : 'card'}`}>
                {m.role === 'user' ? m.content : (
                  <ReplyText content={m.content} disabled={busy}
                    // Earlier turns count too: a follow-up reply may list dishes without searching again.
                    dishes={offersChoices(m.meta) && !m.running ? suggestedDishes(m.content, messages.slice(0, i + 1).flatMap((x) => x.meta?.trace ?? [])) : []}
                    onPick={(d) => send(`Order 1 ${d.name} from ${d.restaurant}`)} />
                )}
                {m.role === 'assistant' && canSpeak && (
                  <span className="mt-1 flex gap-2 text-muted">
                    <button aria-label="Read aloud" onClick={() => speak(m.content)}><Volume2 size={14} /></button>
                    <button aria-label="Stop reading" onClick={() => speechSynthesis.cancel()}><VolumeX size={14} /></button>
                  </span>
                )}
              </div>
            )}
            {m.meta?.preview && !m.meta.order && <PreviewCard preview={m.meta.preview} onPlaced={(o) => navigate(`/orders/${o.order_id}`)} />}
            {m.meta?.order && <OrderTracker orderId={m.meta.order.order_id} />}
          </div>
        ))}
        {error && (
          <div className="card flex items-center justify-between gap-2 border-red-200 text-sm text-red-700">
            <span>{error}</span>
            {lastUser && <button className="btn-ghost" onClick={() => send(lastUser)}>Retry</button>}
          </div>
        )}
        <div ref={bottom} />
      </div>
      <form className="sticky bottom-0 space-y-1 bg-cream py-2" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <div className="flex gap-2">
          <input className="input" aria-label="Message Genie" placeholder={listening ? 'Listening…' : 'Order something…'} value={input} maxLength={1000} onChange={(e) => setInput(e.target.value)} />
          {canListen && (
            <button type="button" className={`btn-ghost ${listening ? '!bg-red-50 text-red-600' : ''}`} aria-label={listening ? 'Stop listening' : 'Speak'} onClick={toggleMic}>
              {listening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          )}
          {busy
            ? <button type="button" className="btn" aria-label="Stop" onClick={() => abort.current?.abort()}><Square size={18} /></button>
            : <button className="btn" aria-label="Send" disabled={!input.trim()}><Send size={18} /></button>}
        </div>
        {canSpeak && (
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={autoSpeak} onChange={(e) => { setAutoSpeak(e.target.checked); localStorage.setItem('autoSpeak', e.target.checked ? '1' : '0'); }} />
            Read replies aloud
          </label>
        )}
      </form>
    </div>
  );
}
