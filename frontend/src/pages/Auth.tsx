import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { api, session } from '../api';
import { safeNext } from '../lib/redirect';
import FoodArt from '../components/FoodArt';
import ProfileFields, { readProfile } from '../components/ProfileFields';

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-2">
      <aside className="sticky top-0 hidden h-dvh flex-col justify-between overflow-hidden bg-brand-dark p-10 text-white lg:flex">
        <p className="text-2xl font-bold">🧞 Twiggy Genie</p>
        <div>
          <h2 className="max-w-md text-4xl font-bold leading-tight">Say what you're craving. Genie does the rest.</h2>
          <p className="mt-3 max-w-md text-orange-100">Order by chat or voice, in English, Hindi or Hinglish. Your diet, allergies and budget are always respected, and nothing is ordered until you approve it.</p>
          <div className="mt-8 grid max-w-md grid-cols-4 gap-3">
            {['Masala Dosa', 'Hyderabadi Chicken Biryani', 'Veg Hakka Noodles', 'Pav Bhaji', 'Gulab Jamun', 'Idli Sambar', 'Paneer Butter Masala', 'Paneer Tikka Salad'].map((n) => <FoodArt key={n} name={n} className="aspect-square w-full rounded-2xl" />)}
          </div>
        </div>
        <p className="text-sm text-orange-100">A demo app: no real food or payments.</p>
      </aside>
      <main className="flex items-center justify-center p-4 py-8">
        <div className="w-full max-w-md">
          <p className="mb-4 text-2xl font-bold lg:hidden">🧞 Twiggy <span className="text-brand-dark">Genie</span></p>
          {children}
        </div>
      </main>
    </div>
  );
}

const FieldError = ({ id, text }: { id: string; text?: string }) => (text ? <p id={id} className="mt-1 text-xs font-semibold text-error">{text}</p> : null);

function Password({ label, autoComplete, error }: { label: string; autoComplete: string; error?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label className="label" htmlFor="password">{label}</label>
      <div className="relative">
        <input id="password" className="input pr-12" name="password" type={shown ? 'text' : 'password'} required minLength={autoComplete === 'new-password' ? 8 : undefined} maxLength={100} autoComplete={autoComplete} aria-invalid={Boolean(error)} aria-describedby={error ? 'password-error' : undefined} />
        <button type="button" className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center text-muted" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      <FieldError id="password-error" text={error} />
    </div>
  );
}

const Submit = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <button className="btn w-full" disabled={busy}>{busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{children}</button>
);
const Alert = ({ text, tone = 'error' }: { text: string; tone?: 'error' | 'info' }) =>
  text ? <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-orange-50 text-brand-dark'}`}>{text}</p> : null;
const linkButton = 'cursor-pointer text-sm font-semibold text-brand-dark underline';
const EmailInput = (props: { value: string; onChange: (v: string) => void; error?: string }) => (
  <div>
    <label className="label" htmlFor="email">Email</label>
    <input id="email" className="input" name="email" type="email" required maxLength={120} autoComplete="email" placeholder="you@example.com"
      aria-invalid={Boolean(props.error)} aria-describedby={props.error ? 'email-error' : undefined} value={props.value} onChange={(e) => props.onChange(e.target.value)} />
    <FieldError id="email-error" text={props.error} />
  </div>
);
const emailProblem = (v: string) => (!v.trim() ? 'Enter your email address.' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? undefined : 'Enter a full email address, like you@example.com.');
const passwordProblem = (v: string) => (!v ? 'Enter your password.' : v.length < 8 ? 'Passwords have at least 8 characters.' : undefined);

type Mode = 'login' | 'register' | 'onboard' | 'forgot';

export default function Auth() {
  const query = new URLSearchParams(location.search);
  const [mode, setMode] = useState<Mode>('login');
  const [error, setError] = useState('');
  // A verification link that expired or was already used comes back with an error after the #.
  const [linkFailed] = useState(() => new URLSearchParams(location.hash.slice(1)).has('error_code'));
  const [unverified, setUnverified] = useState(linkFailed);
  const [notice, setNotice] = useState(linkFailed ? 'That email link has expired or was already used. Enter your email to get a new one.'
    : query.get('verified') ? 'Email verified. Log in to continue.'
    : query.get('expired') ? 'Your session ended. Please log in again.' : query.get('reset') ? 'Password changed. Log in with the new one.' : '');
  // Nothing after the # is kept: it can hold a sign-in token from the email provider.
  useEffect(() => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); }, []);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState(''); // held in memory only, between the two registration steps
  const [canReset, setCanReset] = useState(false);
  const [fields, setFields] = useState<{ email?: string; password?: string }>({});
  useEffect(() => { api('/auth/config').then((c) => setCanReset(c.password_reset)).catch(() => {}); }, []);
  const go = (next: Mode) => { setMode(next); setError(''); setNotice(''); setFields({}); setUnverified(false); };

  const resend = async () => {
    const problem = emailProblem(email);
    if (problem) { setFields({ email: problem }); return document.getElementById('email')?.focus(); }
    setError(''); setNotice('');
    try {
      await api('/auth/resend', 'POST', { email });
      setNotice('If that address is waiting to be verified, a new link is on its way.');
    } catch (err) { setError((err as Error).message); }
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    if (mode !== 'onboard') {
      const found = { email: emailProblem(email), password: mode === 'forgot' ? undefined : passwordProblem(String(form.get('password'))) };
      setFields(found);
      const first = found.email ? 'email' : found.password ? 'password' : '';
      if (first) return document.getElementById(first)?.focus();
    }
    if (mode === 'register') { setPassword(String(form.get('password'))); return go('onboard'); }
    setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'forgot') {
        await api('/auth/forgot', 'POST', { email });
        setNotice('If that address has an account, a reset link is on its way.');
        setBusy(false);
        return;
      }
      const body = mode === 'login' ? { email, password: form.get('password') } : { email, password, ...readProfile(form) };
      const result = await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, 'POST', body);
      if (result.verification_required) {
        setPassword('');
        go('login');
        setUnverified(true);
        setNotice('Check your email for a link to verify your address, then log in.');
        setBusy(false);
        return;
      }
      session.set(result.token);
      location.assign(safeNext(query.get('next')));
    } catch (err) {
      if ((err as { code?: string }).code === 'EMAIL_NOT_VERIFIED') setUnverified(true);
      setError((err as Error).message); setBusy(false);
    }
  };

  if (mode === 'onboard') {
    return (
      <Shell>
        <form onSubmit={submit} className="card animate-rise space-y-4">
          <div><p className="chip">Step 2 of 2</p><h1 className="title mt-1">Tell Genie about you</h1><p className="text-sm text-muted">You can change any of this later.</p></div>
          <ProfileFields />
          <Alert text={error} />
          <Submit busy={busy}>Create account</Submit>
          <button type="button" className={linkButton} onClick={() => go('register')}>Back to email and password</button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell>
      <form key={mode} noValidate onSubmit={submit} className="card animate-rise space-y-4 p-6">
        <div>
          {mode === 'register' && <p className="chip">Step 1 of 2</p>}
          <h1 className="title">{mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Create your account' : 'Reset your password'}</h1>
        </div>
        <Alert text={notice} tone="info" />
        <EmailInput value={email} onChange={setEmail} error={fields.email} />
        {mode !== 'forgot' && <Password label={mode === 'register' ? 'Password (8+ characters)' : 'Password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} error={fields.password} />}
        {mode === 'login' && canReset && <div className="text-right"><button type="button" className={linkButton} onClick={() => go('forgot')}>Forgot password?</button></div>}
        {mode === 'forgot' && !canReset && <Alert text="Password reset is not available on this server." />}
        <Alert text={error} />
        {mode === 'login' && unverified && <div className="text-center"><button type="button" className={linkButton} onClick={resend}>Send a new verification link</button></div>}
        {(mode !== 'forgot' || canReset) && <Submit busy={busy}>{mode === 'login' ? 'Log in' : mode === 'register' ? 'Continue' : 'Email me a reset link'}</Submit>}
        <p className="text-center">
          <button type="button" className={linkButton} onClick={() => go(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'New here? Create an account' : 'Back to log in'}
          </button>
        </p>
      </form>
    </Shell>
  );
}

/** Opened from the emailed link, which carries a one-time token after the # (never sent to servers or logs). */
export function ResetPassword() {
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token_hash') ?? '');
  const [canReset, setCanReset] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (location.hash) history.replaceState(null, '', location.pathname); }, []);
  useEffect(() => {
    api('/auth/config').then((c) => setCanReset(c.password_reset === true)).catch(() => setCanReset(false));
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api('/auth/reset', 'POST', { token_hash: token, password: new FormData(e.currentTarget).get('password') });
      session.clear();
      location.assign('/login?reset=1');
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  return (
    <Shell>
      <form onSubmit={submit} className="card space-y-4 p-6">
        <h1 className="title">{canReset === false ? 'Password reset unavailable' : 'Choose a new password'}</h1>
        {canReset === null ? <p role="status">Loading…</p>
          : !canReset ? <Alert text="Password reset is not available on this server." />
          : token ? <><Password label="New password (8+ characters)" autoComplete="new-password" /><Alert text={error} /><Submit busy={busy}>Change password</Submit></>
          : <Alert text="This reset link is missing or has expired." />}
        <a className={linkButton} href="/login">Back to log in</a>
      </form>
    </Shell>
  );
}
