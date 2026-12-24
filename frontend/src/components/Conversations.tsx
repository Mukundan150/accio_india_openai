import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { api } from '../api';

const changed = () => window.dispatchEvent(new Event('conversations-changed'));
const action = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted pointer-coarse:size-11';

/** The sidebar's history: search by title, rename in place, delete. */
export default function Conversations({ link }: { link: (state: { isActive: boolean }) => string }) {
  const [chats, setChats] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState('');
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const load = useCallback((isCurrent: () => boolean = () => true) => {
    api(`/conversations?q=${encodeURIComponent(query.trim())}`)
      .then((list) => { if (isCurrent()) { setChats(list); setError(''); } })
      .catch((e) => isCurrent() && setError(e.message));
  }, [query]);
  useEffect(() => {
    let current = true; // an older, slower search must not replace a newer one
    const timer = setTimeout(() => load(() => current), query ? 250 : 0);
    const reload = () => load(() => current);
    window.addEventListener('conversations-changed', reload);
    return () => { current = false; clearTimeout(timer); window.removeEventListener('conversations-changed', reload); };
  }, [load, query]);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const { id, title } = editing!;
    if (!title.trim()) return;
    try { await api(`/conversations/${id}`, 'PATCH', { title }); setEditing(null); changed(); }
    catch (err) { setError((err as Error).message); }
  };
  const remove = async (id: string, title: string) => {
    if (!confirm(`Delete "${title}"? Its messages are removed for good. Orders are not affected.`)) return;
    try {
      await api(`/conversations/${id}`, 'DELETE');
      if (pathname === `/chat/${id}`) navigate('/', { state: { fresh: Date.now() } });
      changed();
    } catch (err) { setError((err as Error).message); }
  };

  return (
    <>
      {(chats.length > 0 || query) && (
        <div className="mt-3 space-y-1">
          <p className="label px-3">Recent conversations</p>
          <input className="input !min-h-9 !py-1" type="search" aria-label="Search conversations" placeholder="Search conversations" maxLength={80} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      )}
      {query && !chats.length && !error && <p className="px-3 py-2 text-xs text-muted">No conversation titles match.</p>}
      {error && <p className="px-3 py-2 text-xs text-error" role="alert">{error}</p>}
      {chats.map((c) => (editing?.id === c.id ? (
        <form key={c.id} onSubmit={rename} className="py-0.5">
          <input className="input !min-h-9 !py-1" aria-label="Conversation name" autoFocus required maxLength={80} value={editing!.title}
            onChange={(e) => setEditing({ id: c.id, title: e.target.value })}
            // preventDefault keeps Escape from also closing the mobile menu.
            onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), setEditing(null))} />
          <div className="mt-1 flex justify-end gap-1">
            <button type="button" className="btn-ghost !min-h-8 !py-0.5" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn !min-h-8 !py-0.5">Save</button>
          </div>
        </form>
      ) : (
        <div key={c.id} className="group flex items-center">
          <NavLink className={(state) => `${link(state)} min-w-0 flex-1`} to={`/chat/${c.id}`} title={c.title}>
            <MessageSquare size={14} className="shrink-0" aria-hidden /><span className="truncate">{c.title}</span>
          </NavLink>
          {/* Hidden until hovered or focused with a mouse; always there on touch screens. */}
          <div className="flex w-0 overflow-hidden group-focus-within:w-auto group-hover:w-auto pointer-coarse:w-auto">
            <button type="button" className={`${action} hover:text-ink`} aria-label={`Rename ${c.title}`} title="Rename" onClick={() => setEditing({ id: c.id, title: c.title })}><Pencil size={14} aria-hidden /></button>
            <button type="button" className={`${action} hover:text-error`} aria-label={`Delete ${c.title}`} title="Delete" onClick={() => remove(c.id, c.title)}><Trash2 size={14} aria-hidden /></button>
          </div>
        </div>
      )))}
    </>
  );
}
