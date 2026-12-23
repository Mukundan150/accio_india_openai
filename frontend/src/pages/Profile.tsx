import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import ProfileFields, { readProfile } from '../components/ProfileFields';

export default function Profile() {
  const [profile, setProfile] = useState<any>(null);
  const [preferences, setPreferences] = useState<any>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    api('/profile').then(setProfile).catch((e) => setMessage(e.message));
    api('/preferences').then(setPreferences).catch(() => {});
  }, []);

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      setProfile(await api('/profile', 'PATCH', readProfile(new FormData(e.currentTarget))));
      setMessage('Saved. Earlier order previews are now invalid.');
    } catch (err) { setMessage((err as Error).message); }
  };
  const list = (label: string, items: any[]) => (
    <p><span className="font-semibold">{label}:</span> {items.length ? items.map((i) => `${i.value} (${i.count})`).join(', ') : 'none yet'}</p>
  );

  if (!profile) return <p className="text-sm text-muted">{message || 'Loading…'}</p>;
  return (
    <div className="grid max-w-3xl gap-4 md:grid-cols-2">
      <form onSubmit={save} className="card space-y-3">
        <h1 className="text-lg font-bold">Profile</h1>
        <p className="text-sm text-muted">{profile.email}</p>
        <ProfileFields value={profile} />
        <button className="btn w-full">Save</button>
        {message && <p className="text-sm text-muted">{message}</p>}
      </form>
      <section className="card space-y-2 self-start text-sm">
        <h2 className="text-lg font-bold">What Genie has learned</h2>
        <p className="text-muted">Built only from your delivered orders.</p>
        {preferences?.enabled ? (
          <>
            <p>Delivered orders counted: {preferences.delivered_orders}</p>
            {list('Frequent dishes', preferences.frequent_dishes)}
            {list('Favourite restaurants', preferences.favourite_restaurants)}
            {list('Cuisines', preferences.preferred_cuisines)}
            <p>Typical spice: {preferences.typical_spice_level ?? '—'} / 5 · Typical spend: {preferences.typical_spend ? `₹${preferences.typical_spend}` : '—'}</p>
          </>
        ) : <p>Preference suggestions are off.</p>}
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => api('/preferences', 'PATCH', { enabled: !preferences?.enabled }).then(setPreferences)}>
            {preferences?.enabled ? 'Turn off' : 'Turn on'}
          </button>
          <button className="btn-ghost" onClick={() => api('/preferences', 'DELETE').then(setPreferences)}>Reset</button>
        </div>
      </section>
    </div>
  );
}
