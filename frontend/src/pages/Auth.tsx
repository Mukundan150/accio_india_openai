import { useState, type FormEvent } from 'react';
import { api, session } from '../api';
import ProfileFields, { readProfile } from '../components/ProfileFields';

export default function Auth() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = {
      email: form.get('email'), password: form.get('password'),
      ...(mode === 'register' ? readProfile(form) : {}),
    };
    setBusy(true);
    setError('');
    try {
      session.set((await api(`/auth/${mode}`, 'POST', body)).token);
      location.assign('/');
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  return (
    <main className="mx-auto max-w-md p-4 py-10">
      <h1 className="text-3xl font-bold">🧞 Twiggy <span className="text-brand-dark">Genie</span></h1>
      <p className="mb-6 text-muted">Tell us what you're craving. We'll respect your diet, allergies and budget.</p>
      <form onSubmit={submit} className="card space-y-3">
        <label className="block"><span className="label">Email</span><input className="input" name="email" type="email" required autoComplete="email" /></label>
        <label className="block"><span className="label">Password (8+ characters)</span>
          <input className="input" name="password" type="password" required minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {mode === 'register' && <ProfileFields />}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="btn w-full" disabled={busy}>{mode === 'login' ? 'Log in' : 'Create account'}</button>
        <button type="button" className="w-full text-sm text-brand-dark underline" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'New here? Create an account' : 'Already registered? Log in'}
        </button>
      </form>
    </main>
  );
}
