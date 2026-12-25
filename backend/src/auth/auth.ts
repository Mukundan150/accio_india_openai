import { createHash, randomBytes, scrypt, timingSafeEqual, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { db, type Query } from '../database/db.js';
import { AppError, CITIES, DIETS, normalizeAllergens } from '../domain/rules.js';
import { securityEvent } from '../security/log.js';
import { clientIp } from '../security/limits.js';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export const supabaseEnabled = () => Boolean(config.supabase.url && config.supabase.anonKey && config.supabase.serviceKey);

const supabase = (key: string) => createClient(config.supabase.url, key, { auth: { persistSession: false, autoRefreshToken: false } });

export const profileInput = z.object({
  full_name: z.string().max(80).optional(),
  phone: z.string().max(20).nullish(),
  city: z.enum(Object.keys(CITIES) as [string, ...string[]]),
  address: z.string().max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.string().max(30)).max(20).default([]),
  default_budget: z.number().int().positive().max(100000).nullish(),
  language: z.enum(['en', 'hi', 'hinglish']).default('en'),
});

async function createProfile(q: Query, userId: string, email: string | null, input: z.infer<typeof profileInput>) {
  const centre = CITIES[input.city];
  await q(
    `insert into profiles (user_id, full_name, email, phone, city, address, lat, lng, diet, allergens, default_budget, language)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [userId, input.full_name ?? '', email, input.phone ?? null, input.city, input.address || `Demo address, central ${input.city}`,
      input.lat ?? centre.lat, input.lng ?? centre.lng, input.diet, normalizeAllergens(input.allergens),
      input.default_budget ?? null, input.language],
  );
}

const MAX_SESSIONS = 10;

async function issueToken(q: Query, userId: string, prefix: 'tgs' | 'tge', days: number) {
  const token = secret(prefix);
  await q(`insert into auth_tokens (token_hash, user_id, expires_at) values ($1,$2, now() + make_interval(days => $3))`,
    [sha256(token), userId, days]);
  // An account keeps only its newest sessions, so forgotten ones do not stay open.
  if (prefix === 'tgs') {
    await q(`delete from auth_tokens where user_id=$1 and token_hash not in
      (select token_hash from auth_tokens where user_id=$1 order by created_at desc limit $2)`, [userId, MAX_SESSIONS]);
  }
  return token;
}

/** A fresh, isolated user for each call to POST /api/eval/token. */
export async function createEvalUser(body: unknown) {
  const input = z.object({
    diet: z.enum(DIETS),
    allergens: z.array(z.string().max(30)).max(20).default([]),
    city: profileInput.shape.city,
    budget: z.number().int().positive().max(100000).nullish(),
  }).parse(body);
  return db.tx(async (q) => {
    const id = randomUUID();
    await q(`insert into users (id, kind) values ($1, 'eval')`, [id]);
    await createProfile(q, id, null, { ...input, default_budget: input.budget, full_name: 'Evaluation user', language: 'en' });
    return { token: await issueToken(q, id, 'tge', 60) };
  });
}

export const credentials = z.object({ email: z.email().max(120), password: z.string().min(8).max(100) });

/** Says the same thing whether the address is taken or something else went wrong. */
const registrationFailed = () =>
  new AppError('REGISTRATION_FAILED', 'Could not create the account. If you already have one, log in or reset your password.');

export const verificationRequired = () => config.requireEmailVerification && supabaseEnabled();

/** The provider decides whether there is anything to send, and the caller is never told. */
async function sendVerification(email: string, origin: string) {
  const { error } = await supabase(config.supabase.anonKey).auth.resend({
    type: 'signup', email, ...(origin ? { options: { emailRedirectTo: `${origin}/login?verified=1` } } : {}),
  });
  if (error) securityEvent('verification_email_failed', { reason: error.code ?? error.status });
}

export async function resendVerification(body: unknown, origin: string) {
  const { email } = z.object({ email: z.email().max(120) }).parse(body);
  if (!verificationRequired()) throw new AppError('NOT_AVAILABLE', 'Email verification is not switched on here.', 501);
  await sendVerification(email.toLowerCase(), origin);
}

export async function register(body: unknown, origin = '') {
  const input = credentials.extend(profileInput.shape)
    .extend({ full_name: z.string().trim().min(1).max(80) }).parse(body);
  const email = input.email.toLowerCase();
  const verify = verificationRequired();
  // With verification on, a taken address gets the same answer as a new one.
  const alreadyTaken = async () => {
    if (!verify) throw registrationFailed();
    await sendVerification(email, origin);
    return { verification_required: true as const };
  };
  if ((await db.query('select 1 from users where email=$1', [email])).length) return alreadyTaken();

  let id: string = randomUUID();
  let passwordHash: string | null = null;
  if (supabaseEnabled()) {
    const { data, error } = await supabase(config.supabase.serviceKey).auth.admin.createUser({
      email, password: input.password, email_confirm: !verify,
    });
    if (error) {
      if (error.code === 'email_exists') return alreadyTaken();
      console.error('Registration failed at the auth provider:', error.code ?? error.status);
      throw registrationFailed();
    }
    id = data.user.id;
  } else {
    const salt = randomBytes(16);
    passwordHash = `${salt.toString('hex')}:${(await scryptAsync(input.password, salt, 64)).toString('hex')}`;
  }

  let token: string | null;
  try {
    token = await db.tx(async (q) => {
      await q(`insert into users (id, email, password_hash, kind) values ($1,$2,$3,'account')`, [id, email, passwordHash]);
      await createProfile(q, id, email, input);
      // No session until the address is proved.
      return verify ? null : issueToken(q, id, 'tgs', 7);
    });
  } catch (error) {
    // Do not leave a sign-in at the provider with no account behind it.
    if (supabaseEnabled()) await supabase(config.supabase.serviceKey).auth.admin.deleteUser(id).catch(() => {});
    if ((error as { code?: string }).code === '23505') throw registrationFailed(); // two requests at once
    throw error;
  }
  if (token) return { token };
  await sendVerification(email, origin);
  return { verification_required: true as const };
}

const DECOY_SALT = randomBytes(16);

export async function login(body: unknown, ip?: string) {
  const { email, password } = credentials.parse(body);
  const [user] = await db.query('select id, password_hash from users where email=$1', [email.toLowerCase()]);
  let ok = false;
  // An unknown address does the same work as a known one, so timing does not reveal which it is.
  if (supabaseEnabled()) {
    const { error } = await supabase(config.supabase.anonKey).auth.signInWithPassword({ email, password });
    // The provider reports this only after the password checked out, so it gives nothing away.
    if (error?.code === 'email_not_confirmed' && user) {
      throw new AppError('EMAIL_NOT_VERIFIED', 'Verify your email first. Open the link we sent, or ask for a new one.', 403);
    }
    ok = !error;
  } else if (user?.password_hash) {
    const [salt, hash] = user.password_hash.split(':');
    ok = timingSafeEqual(await scryptAsync(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
  } else {
    await scryptAsync(password, DECOY_SALT, 64);
  }
  if (!ok || !user) {
    securityEvent('login_failed', { account: sha256(email.toLowerCase()).slice(0, 12), ip });
    throw new AppError('UNAUTHORIZED', 'Wrong email or password.', 401);
  }
  return { token: await issueToken(db.query, user.id, 'tgs', 7) };
}

const resetUnavailable = () => new AppError('NOT_AVAILABLE', 'Password reset is not available on this server.', 501);

/** Answers the same way whether or not the address has an account. */
export async function requestPasswordReset(body: unknown, origin: string) {
  if (!config.passwordReset || !supabaseEnabled()) throw resetUnavailable();
  const { email } = z.object({ email: z.email().max(120) }).parse(body);
  const { error } = await supabase(config.supabase.anonKey).auth.resetPasswordForEmail(email.toLowerCase(),
    origin ? { redirectTo: `${origin}/reset-password` } : {});
  if (error) securityEvent('reset_email_failed', { reason: error.code ?? error.status });
}

/**
 * `token_hash` comes from the recovery email. The provider accepts it only as a recovery credential,
 * once, and only until it expires, so an ordinary sign-in token cannot change a password.
 * Every existing session of the user ends.
 */
export async function resetPassword(body: unknown) {
  if (!config.passwordReset || !supabaseEnabled()) throw resetUnavailable();
  const input = z.object({ token_hash: z.string().min(20).max(500), password: credentials.shape.password }).parse(body);
  const { data } = await supabase(config.supabase.anonKey).auth.verifyOtp({ type: 'recovery', token_hash: input.token_hash });
  if (!data.user || !data.session) {
    securityEvent('password_reset_rejected');
    throw new AppError('UNAUTHORIZED', 'This reset link is invalid or has expired. Request a new one.', 401);
  }
  const { admin } = supabase(config.supabase.serviceKey).auth;
  const { error } = await admin.updateUserById(data.user.id, { password: input.password });
  if (error) {
    securityEvent('password_reset_failed', { reason: error.code ?? error.status });
    throw new AppError('VALIDATION_ERROR', 'That password was not accepted. Request a new link and choose a stronger, different one.');
  }
  await admin.signOut(data.session.access_token, 'global').catch(() => {});
  await db.query('delete from auth_tokens where user_id=$1', [data.user.id]);
  securityEvent('password_reset', { user: data.user.id });
}

export const logout = (token: string) => db.query('delete from auth_tokens where token_hash=$1', [sha256(token)]);

export async function userForToken(token: string): Promise<{ user_id: string; kind: 'account' | 'eval' } | null> {
  const [row] = await db.query(
    'select t.user_id, u.kind from auth_tokens t join users u on u.id=t.user_id where t.token_hash=$1 and t.expires_at > now()',
    [sha256(token)]);
  return row ?? null;
}

/** Expired tokens are already refused; this only stops them piling up. */
export const purgeExpiredTokens = () => db.query('delete from auth_tokens where expires_at < now()');

declare global {
  namespace Express {
    interface Request { userId: string; userKind: 'account' | 'eval'; token: string }
  }
}

/** The user ID comes only from the verified token, never from request bodies or tool arguments. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  const user = token ? await userForToken(token) : null;
  if (!user) {
    if (token) securityEvent('invalid_token', { path: req.baseUrl + req.path, ip: clientIp(req) });
    res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required.' } });
    return;
  }
  req.userId = user.user_id;
  req.userKind = user.kind;
  req.token = token!;
  next();
}

export interface Profile {
  user_id: string; full_name: string; email: string | null; phone: string | null; city: string; address: string;
  lat: number; lng: number; diet: (typeof DIETS)[number]; allergens: string[]; default_budget: number | null;
  language: 'en' | 'hi' | 'hinglish'; preferences_enabled: boolean; preferences_reset_at: Date; version: number;
}

export async function getProfile(userId: string, q: Query = db.query): Promise<Profile> {
  const [profile] = await q<Profile>('select * from profiles where user_id=$1', [userId]);
  if (!profile) throw new AppError('UNAUTHORIZED', 'Profile not found.', 401);
  return profile;
}

/** Bumping `version` invalidates any order confirmation issued before the change. */
export async function updateProfile(userId: string, body: unknown) {
  const current = await getProfile(userId);
  const patch = profileInput.partial().extend({ preferences_enabled: z.boolean().optional() }).parse(body);
  // zod fills defaults even on partial objects, so only keep keys the caller actually sent.
  const sent = Object.fromEntries(Object.entries(patch).filter(([k]) => k in (body as object)));
  const next = { ...current, ...sent } as Profile;
  if (sent.city && sent.city !== current.city && sent.lat === undefined) Object.assign(next, CITIES[next.city]);
  await db.query(
    `update profiles set full_name=$2, phone=$3, city=$4, address=$5, lat=$6, lng=$7, diet=$8, allergens=$9,
       default_budget=$10, language=$11, preferences_enabled=$12, version=version+1, updated_at=now() where user_id=$1`,
    [userId, next.full_name, next.phone, next.city, next.address || `Demo address, central ${next.city}`, next.lat, next.lng,
      next.diet, normalizeAllergens(next.allergens), next.default_budget, next.language, next.preferences_enabled],
  );
  return getProfile(userId);
}
