import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, Check, Clock, Flame, Leaf, Loader2, MapPin, Mic, PackageSearch, Repeat, Send, Square, Volume2, VolumeX, X } from 'lucide-react';
import { api, cartChanged, stream } from '../api';
import { canListen, canSpeak, listen, speak, speechLang } from '../speech';
import FoodCard from '../components/FoodCard';
import Markdown from '../components/Markdown';
import OrderTracker from '../components/OrderTracker';
import PreviewCard from '../components/PreviewCard';
import Skeleton from '../components/Skeleton';
import { offersChoices, recommendations } from '../suggestions';

interface Message { role: 'user' | 'assistant'; content: string; meta?: { trace?: any[]; preview?: any; order?: any }; running?: string }

const LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Adding to your cart',
  update_cart_item: 'Updating your cart', clear_cart: 'Emptying your cart', view_cart: 'Checking your cart',
  preview_order: 'Preparing the order preview', place_order: 'Placing your order', track_order: 'Tracking your order', cancel_order: 'Cancelling your order',
};
const DONE: Record<string, string> = {
  search_restaurants: 'Searched restaurants', get_menu: 'Read the menu', add_to_cart: 'Added to cart',
  update_cart_item: 'Updated the cart', clear_cart: 'Emptied the cart', view_cart: 'Checked the cart',
  preview_order: 'Previewed the order', place_order: 'Placed the order', track_order: 'Tracked the order', cancel_order: 'Cancelled the order',
};

/** One line per kind of step: repeats are counted instead of listed again. */
function steps(trace: any[]) {
  const seen = new Map<string, { label: string; count: number; ok: boolean }>();
  for (const t of trace) {
    const step = seen.get(t.name) ?? { label: DONE[t.name] ?? t.name, count: 0, ok: true };
    seen.set(t.name, { ...step, count: step.count + 1, ok: t.ok });
  }
  return [...seen.values()].map((s) => ({ ...s, label: s.count > 1 ? `${s.label} ×${s.count}` : s.label }));
}

const IDEAS = [
  ['Something spicy under ₹300', Flame], ['Vegetarian lunch within 20 minutes', Leaf], ['Suggest my usual order', Repeat],
  ['Mujhe kuch spicy veg chahiye', Clock], ['Where is my order?', PackageSearch],
] as const;

const Avatar = () => <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-orange-100 text-base">🧞</span>;

function outcome(t: any) {
  if (!t.ok) return `${t.result.error?.code}: ${t.result.error?.message}`;
  if (t.name === 'search_restaurants') return `${t.result.total_matches} restaurants match`;
  if (t.result.total !== undefined) return `total ₹${t.result.total}`;
  return 'done';
}

export default function Chat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const fresh = (useLocation().state as { fresh?: number } | null)?.fresh;
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(Boolean(id));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [autoSpeak, setAutoSpeak] = useState(localStorage.getItem('autoSpeak') === '1');
  const conversation = useRef<string | null | undefined>(null); // null: nothing loaded yet
  const seenFresh = useRef(fresh);
  const abort = useRef<AbortController | null>(null);
  const voice = useRef<ReturnType<typeof listen> | null>(null);
  const beforeVoice = useRef('');
  const lastSent = useRef<{ text: string; dishId?: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    api('/suggestions').then(setSuggestions).catch(() => {});
    api('/profile').then(setProfile).catch(() => {});
    return () => { abort.current?.abort(); voice.current?.cancel(); if (canSpeak) speechSynthesis.cancel(); };
  }, []);
  useEffect(() => {
    // Our own navigation to a brand-new conversation keeps the stream; any other change starts clean.
    if (id === conversation.current && fresh === seenFresh.current) return;
    seenFresh.current = fresh;
    abort.current?.abort();
    conversation.current = id;
    setMessages([]); setError(''); setBusy(false); setLoading(Boolean(id));
    follow.current = true;
    if (id) api(`/conversations/${id}`).then(setMessages).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [id, fresh]);
  // Follow new content only while the reader is already at the bottom.
  useEffect(() => { if (messages.length && follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [messages, error]);
  const onScroll = () => {
    const el = scroller.current!;
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAtBottom(follow.current);
  };
  const toBottom = () => { follow.current = true; scroller.current!.scrollTop = scroller.current!.scrollHeight; };

  const send = async (text: string, dishId?: string) => {
    if (!text.trim() || busy) return;
    voice.current?.cancel();
    setListening(false);
    setBusy(true); setError(''); setInput('');
    lastSent.current = { text, dishId };
    follow.current = true;
    const reply: Message = { role: 'assistant', content: '', meta: { trace: [] }, running: 'Thinking' };
    setMessages((m) => [...m, { role: 'user', content: text }, reply]);
    const controller = (abort.current = new AbortController());
    const update = () => !controller.signal.aborted && setMessages((m) => [...m.slice(0, -1), { ...reply, meta: { ...reply.meta } }]);
    try {
      await stream('/chat', (event, data) => {
        if (event === 'conversation' && !conversation.current) {
          conversation.current = data.id;
          navigate(`/chat/${data.id}`, { replace: true, state: { fresh: seenFresh.current } });
          window.dispatchEvent(new Event('conversations-changed'));
        } else if (event === 'delta') { reply.content += data.text; reply.running = undefined; }
        else if (event === 'replace') reply.content = data.text;
        else if (event === 'tool_start') reply.running = LABELS[data.name] ?? data.name;
        else if (event === 'tool_result') { reply.meta!.trace = [...reply.meta!.trace!, data]; reply.running = 'Thinking'; }
        else if (event === 'preview') reply.meta!.preview = data;
        else if (event === 'order') { reply.meta!.order = data; cartChanged(); }
        else if (event === 'cart_changed') cartChanged();
        else if (event === 'error') setError(data.message);
        else if (event === 'done' && autoSpeak && canSpeak && !voice.current) speak(reply.content);
        update();
      }, controller.signal, { message: text, conversation_id: conversation.current ?? undefined, dish_id: dishId });
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    }
    if (abort.current !== controller) return; // the user moved to another conversation
    reply.running = undefined;
    setMessages((m) => [...m.slice(0, -1), { ...reply }]);
    setBusy(false);
  };

  const endVoice = () => { setListening(false); voice.current = null; };
  const startVoice = () => {
    if (!localStorage.getItem('voiceConsent')) {
      if (!confirm('Voice input uses your browser’s speech recognition, which may send audio to the browser vendor (for example Google in Chrome). Continue?')) return;
      localStorage.setItem('voiceConsent', '1');
    }
    beforeVoice.current = input;
    // A reply being read aloud must not be picked up by the microphone.
    if (canSpeak) { speechSynthesis.cancel(); setSpeaking(null); }
    setError('');
    setListening(true);
    voice.current = listen(speechLang(profile?.language ?? 'en'), setInput, (problem) => {
      endVoice();
      if (problem) setError(problem);
    });
  };
  const cancelVoice = () => { voice.current?.cancel(); setInput(beforeVoice.current); endVoice(); };
  const readAloud = (index: number, text: string) => {
    if (speaking === index) { speechSynthesis.cancel(); return setSpeaking(null); }
    setSpeaking(index);
    speak(text, () => setSpeaking((current) => (current === index ? null : current)));
  };

  const lastPreview = messages.reduce((last, m, i) => (m.meta?.preview ? i : last), -1);
  const firstName = profile?.full_name && profile.full_name !== 'Evaluation user' ? profile.full_name.split(' ')[0] : '';

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-orange-100 py-2">
        <Avatar />
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">Genie</p>
          <p className="truncate text-xs text-muted">Orders only after you approve</p>
        </div>
      </header>
      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 space-y-5 overflow-y-auto py-4">
        {loading && <Skeleton rows={3} className="h-16" />}
        {!loading && messages.length === 0 && !id && (
          <div className="animate-rise space-y-3">
            <div className="rounded-2xl bg-brand-dark px-4 py-3 text-white">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{suggestions?.salutation ?? 'Hello'}{firstName ? `, ${firstName}` : ''} 👋</h1>
              <p className="text-sm text-orange-50">{suggestions?.greeting ?? 'What are you craving?'}</p>
              {profile?.city && (
                <Link to="/profile" className="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-black/15 px-3 text-sm hover:bg-black/25">
                  <MapPin size={14} aria-hidden />Delivering in {profile.city} · change
                </Link>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {IDEAS.map(([idea, Icon]) => (
                <button key={idea} className="btn-ghost h-14 !justify-start gap-3 text-left" disabled={busy} onClick={() => send(idea)}>
                  <Icon size={18} className="shrink-0 text-brand-dark" aria-hidden />{idea}
                </button>
              ))}
            </div>
            {!suggestions && <Skeleton rows={2} grid className="h-36" />}
            {suggestions?.dishes.length > 0 && (
              <section aria-label="Suggested for you" className="space-y-2">
                <h2 className="text-lg font-bold">Suggested for you</h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
                  {suggestions.dishes.map((d: any) => <FoodCard key={d.dish_id} dish={d} note={d.reason} row />)}
                </div>
              </section>
            )}
          </div>
        )}
        {messages.map((m, i) => {
          if (m.role === 'user') {
            return (
              <div key={i} className="flex animate-rise justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-brand-dark px-4 py-2 text-sm text-white">{m.content}</p>
              </div>
            );
          }
          // Earlier turns count too: a follow-up reply may list dishes without searching again.
          const offer = !m.running && offersChoices(m.meta)
            ? recommendations(m.content, messages.slice(0, i + 1).flatMap((x) => x.meta?.trace ?? []))
            : { text: m.content, dishes: [] };
          return (
            <div key={i} className="flex animate-rise gap-2">
              <span className="hidden sm:block"><Avatar /></span>
              <div className="min-w-0 flex-1 space-y-2">
              {(m.meta?.trace?.length ?? 0) > 0 && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer py-1">{steps(m.meta!.trace!).map((s) => s.label).join(' → ')}</summary>
                  {m.meta!.trace!.map((t, n) => (
                    <details key={n} className="ml-3 mt-1">
                      <summary className={`cursor-pointer ${t.ok ? '' : 'text-error'}`}>{t.name}: {outcome(t)}</summary>
                      <pre className="max-h-48 overflow-auto rounded-lg bg-white p-2">{JSON.stringify({ input: t.args, output: t.result }, null, 2)}</pre>
                    </details>
                  ))}
                </details>
              )}
              {m.running && (
                <div role="status" className="w-fit space-y-1 rounded-2xl border border-orange-100 bg-white px-3 py-2 text-sm text-muted shadow-sm">
                  {steps(m.meta?.trace ?? []).map((s) => (
                    <p key={s.label} className="flex items-center gap-2">
                      {s.ok ? <Check size={14} className="text-success" aria-hidden /> : <X size={14} className="text-error" aria-hidden />}{s.label}
                    </p>
                  ))}
                  <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin text-brand" aria-hidden />{m.running}…</p>
                </div>
              )}
              {m.content && (
                <div className={`max-w-full animate-rise space-y-2 break-words rounded-2xl rounded-bl-sm border border-orange-100 bg-white px-3 py-2.5 text-sm shadow-sm ${offer.dishes.length > 1 ? '' : 'w-fit'}`}>
                  {offer.text && <Markdown text={offer.text} />}
                  {offer.dishes.length > 0 && (
                    <div className={offer.dishes.length > 1 ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3' : 'max-w-md'}>
                      {offer.dishes.map((d) => (
                        <FoodCard key={d.dish_id} dish={d} row={offer.dishes.length === 1} disabled={busy} onOrder={() => send(`Order 1 ${d.name} from ${d.restaurant_name}`, d.dish_id)} />
                      ))}
                    </div>
                  )}
                  {canSpeak && !m.running && (
                    <button className="flex cursor-pointer items-center gap-1 text-xs text-muted hover:text-ink" aria-pressed={speaking === i} onClick={() => readAloud(i, m.content)}>
                      {speaking === i ? <><VolumeX size={14} aria-hidden />Stop</> : <><Volume2 size={14} aria-hidden />Read aloud</>}
                    </button>
                  )}
                </div>
              )}
              {m.meta?.preview && !m.meta.order && (
                <PreviewCard preview={m.meta.preview} superseded={i !== lastPreview} onPlaced={(o) => navigate(`/orders/${o.order_id}`)} />
              )}
              {m.meta?.order && <OrderTracker orderId={m.meta.order.order_id} />}
              </div>
            </div>
          );
        })}
        {error && (
          <div role="alert" className="card flex flex-wrap items-center justify-between gap-2 border-red-200 text-sm text-red-700">
            <span>{error}</span>
            {lastSent.current && <button className="btn-ghost" disabled={busy} onClick={() => send(lastSent.current!.text, lastSent.current!.dishId)}>Retry</button>}
          </div>
        )}
      </div>

      <form className="relative shrink-0 space-y-2 pb-2" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        {!atBottom && (
          <button type="button" className="btn-ghost absolute -top-11 left-1/2 -translate-x-1/2 shadow-md" onClick={toBottom}><ArrowDown size={14} aria-hidden />Latest</button>
        )}
        {listening && (
          <div role="status" className="flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            <span className="flex items-center gap-2">
              <span className="relative flex size-3"><span className="absolute inline-flex size-full animate-ping rounded-full bg-error opacity-60" /><span className="relative size-3 rounded-full bg-error" /></span>
              Listening… check the words before sending.
            </span>
            <span className="flex gap-2">
              <button type="button" className="btn-ghost" onClick={() => voice.current?.stop()}><Check size={14} aria-hidden />Done</button>
              <button type="button" className="btn-ghost" onClick={cancelVoice}><X size={14} aria-hidden />Cancel</button>
            </span>
          </div>
        )}
        <div className="flex gap-2">
          <input className="input min-w-0" aria-label="Message Genie" placeholder={listening ? 'Listening…' : 'Order something…'} value={input} maxLength={1000} onChange={(e) => setInput(e.target.value)} />
          <button type="button" className="btn-ghost !min-h-11 !w-11 shrink-0 !p-0" disabled={!canListen || listening} onClick={startVoice}
            aria-label={canListen ? 'Speak your order' : 'Voice input is not supported in this browser'} title={canListen ? 'Speak your order' : 'Voice input is not supported in this browser. Try Chrome or Edge.'}>
            <Mic size={18} />
          </button>
          {busy
            ? <button type="button" className="btn !min-h-11 !w-11 shrink-0 !p-0" aria-label="Stop" onClick={() => abort.current?.abort()}><Square size={18} /></button>
            : <button className="btn !min-h-11 !w-11 shrink-0 !p-0" aria-label="Send" disabled={!input.trim()}><Send size={18} /></button>}
        </div>
        {canSpeak && (
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" className="accent-brand-dark" checked={autoSpeak} onChange={(e) => { setAutoSpeak(e.target.checked); localStorage.setItem('autoSpeak', e.target.checked ? '1' : '0'); }} />
            Read replies aloud
          </label>
        )}
      </form>
    </div>
  );
}
