import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import ProfileFields, { readProfile } from '../components/ProfileFields';
import Skeleton from '../components/Skeleton';

export default function Profile() {
  const [profile, setProfile] = useState<any>(null);
  const [preferences, setPreferences] = useState<any>(null);
  const [message, setMessage] = useState<{ text: string; failed?: boolean }>({ text: '' });
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const load = useCallback(() => {
    setMessage({ text: '' });
    api('/profile').then(setProfile).catch((e) => setMessage({ text: e.message, failed: true }));
    api('/preferences').then(setPreferences).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      setProfile(await api('/profile', 'PATCH', readProfile(new FormData(e.currentTarget))));
      setMessage({ text: 'Saved. Earlier order previews are no longer valid.' });
    } catch (err) { setMessage({ text: (err as Error).message, failed: true }); }
    setBusy(false);
  };
  const change = (method: 'PATCH' | 'DELETE', body?: unknown) => {
    setChanging(true);
    return api('/preferences', method, body).then(setPreferences).catch((e) => setMessage({ text: e.message, failed: true })).finally(() => setChanging(false));
  };
  const list = (label: string, items: any[]) => (
    <div>
      <p className="label">{label}</p>
      {items.length ? <div className="flex flex-wrap gap-1">{items.map((i) => <span key={i.value} className="chip">{i.value} × {i.count}</span>)}</div>
        : <p className="text-xs text-muted">None yet</p>}
    </div>
  );

  if (!profile) {
    return message.failed
      ? <div role="alert" className="card text-sm text-error"><p>{message.text}</p><button className="btn-ghost mt-2" onClick={load}>Retry</button></div>
      : <Skeleton rows={3} />;
  }
  return (
    <div className="mx-auto grid max-w-5xl gap-4 2xl:grid-cols-[3fr_2fr]">
      <form onSubmit={save} className="card space-y-4">
        <div><h1 className="title">Profile & preferences</h1><p className="text-sm text-muted">{profile.email}</p></div>
        <ProfileFields value={profile} />
        {/* Stays in reach however far the form is scrolled. */}
        <div className="sticky -bottom-4 -mx-4 -mb-4 space-y-1 rounded-b-2xl border-t border-orange-100 bg-white p-4">
          <p role="status" className={`text-sm empty:hidden ${message.failed ? 'text-error' : 'text-green-700'}`}>{message.text}</p>
          <button className="btn w-full" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
      <section className="card space-y-3 self-start text-sm">
        <div><h2 className="text-lg font-bold">Personalization</h2><p className="text-muted">What Genie has learned, only from your delivered orders.</p></div>
        {!preferences ? <Skeleton rows={2} className="h-10" /> : preferences.enabled ? (
          <>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[['Delivered orders', preferences.delivered_orders], ['Typical spend', preferences.typical_spend ? `₹${preferences.typical_spend}` : '—'],
                ['Spice', preferences.typical_spice_level === null ? '—' : `${preferences.typical_spice_level}/5`]].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-orange-50 p-2"><dd className="text-lg font-bold">{v}</dd><dt className="text-xs text-muted">{k}</dt></div>
              ))}
            </dl>
            {list('Frequently ordered', preferences.frequent_dishes)}
            {list('Favourite restaurants', preferences.favourite_restaurants)}
            {list('Preferred cuisines', preferences.preferred_cuisines)}
          </>
        ) : <p>Preference suggestions are off.</p>}
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={!preferences || changing} onClick={() => change('PATCH', { enabled: !preferences?.enabled })}>{preferences?.enabled ? 'Turn off' : 'Turn on'}</button>
          <button className="btn-ghost" disabled={!preferences || changing} onClick={() => confirm('Forget what Genie has learned so far?') && change('DELETE')}>Reset</button>
        </div>
      </section>
    </div>
  );
}
