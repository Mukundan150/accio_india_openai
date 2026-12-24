/**
 * A stand-in for the parts of Supabase Auth this app calls, so the real client library runs against
 * it over HTTP. It models one-time, typed, expiring email tokens. It is not Supabase: behaviour of
 * the real service still has to be checked on a real project.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

interface User { id: string; email: string; password: string; confirmed: boolean }
export interface Mail { type: 'signup' | 'recovery'; email: string; token_hash: string; used: boolean; expired: boolean; redirect: string | null }

export async function startFakeSupabase() {
  const users = new Map<string, User>(); // by email
  const outbox: Mail[] = [];
  const accessTokens: string[] = [];
  const signedOut: string[] = [];

  const send = (type: Mail['type'], email: string, redirect: string | null) =>
    outbox.push({ type, email, redirect, token_hash: randomBytes(24).toString('hex'), used: false, expired: false });
  const view = (u: User) => ({ id: u.id, email: u.email, email_confirmed_at: u.confirmed ? new Date().toISOString() : null });
  const session = (u: User) => {
    const access_token = `eyJ.${randomBytes(24).toString('hex')}.sig`;
    accessTokens.push(access_token);
    return { access_token, refresh_token: 'r', expires_in: 3600, token_type: 'bearer', user: view(u) };
  };

  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const url = new URL(req.url!, 'http://x');
    const path = url.pathname.replace('/auth/v1', '');
    const reply = (status: number, data: unknown = {}) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    const fail = (status: number, error_code: string, msg = `internal detail: ${error_code}`) => reply(status, { code: status, error_code, msg });
    const byId = () => [...users.values()].find((u) => u.id === path.split('/').pop());

    if (path === '/admin/users' && req.method === 'POST') {
      if (users.has(body.email)) return fail(422, 'email_exists');
      const user = { id: randomUUID(), email: body.email, password: body.password, confirmed: Boolean(body.email_confirm) };
      users.set(user.email, user);
      return reply(200, view(user));
    }
    if (path.startsWith('/admin/users/')) {
      const user = byId();
      if (!user) return fail(404, 'user_not_found');
      if (req.method === 'DELETE') { users.delete(user.email); return reply(200); }
      if (body.password === 'rejected-password') return fail(422, 'weak_password');
      user.password = body.password;
      return reply(200, view(user));
    }
    if (path === '/token') {
      const user = users.get(body.email);
      if (!user || user.password !== body.password) return fail(400, 'invalid_credentials');
      return user.confirmed ? reply(200, session(user)) : fail(400, 'email_not_confirmed');
    }
    if (path === '/resend') {
      if (users.get(body.email)?.confirmed === false) send('signup', body.email, url.searchParams.get('redirect_to'));
      return reply(200);
    }
    if (path === '/recover') {
      if (users.has(body.email)) send('recovery', body.email, url.searchParams.get('redirect_to'));
      return reply(200);
    }
    if (path === '/verify') {
      const type = body.type === 'recovery' ? 'recovery' : 'signup';
      const mail = outbox.find((m) => m.token_hash === body.token_hash && m.type === type && !m.used && !m.expired);
      const user = mail && users.get(mail.email);
      if (!mail || !user) return fail(403, 'otp_expired');
      mail.used = true;
      user.confirmed = true;
      return reply(200, session(user));
    }
    if (path === '/logout') { signedOut.push(req.headers.authorization!.slice(7)); return res.writeHead(204).end(); }
    fail(404, 'not_modelled');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    users, outbox, accessTokens, signedOut,
    /** What clicking the emailed verification link does at the provider. */
    confirm: (email: string) => void (users.get(email)!.confirmed = true),
    mail: (type: Mail['type'], email: string) => outbox.filter((m) => m.type === type && m.email === email),
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}
