export const session = {
  get: () => localStorage.getItem('token'),
  set: (token: string) => localStorage.setItem('token', token),
  clear: () => localStorage.removeItem('token'),
};

import { loginUrl } from './lib/redirect';

export class ApiError extends Error {
  constructor(message: string, public code: string) { super(message); }
}

async function request(path: string, init: RequestInit = {}) {
  const token = session.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 'NETWORK');
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  if (res.status === 401 && token) { session.clear(); location.assign(loginUrl(location.pathname + location.search, true)); }
  throw new ApiError(body?.error?.message ?? 'Request failed.', body?.error?.code ?? 'ERROR');
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return (await request(path, { method, body: body ? JSON.stringify(body) : undefined })).json();
}

/** Server-Sent Events over fetch, so the bearer token stays in a header and never in the URL. */
export async function stream(path: string, on: (event: string, data: any) => void, signal: AbortSignal, body?: unknown) {
  const res = await request(path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop()!;
    for (const block of blocks) {
      const event = block.match(/^event: (.*)$/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (event && data) on(event, JSON.parse(data));
    }
  }
}

/** Tells the cart panel to reload. */
export const cartChanged = () => window.dispatchEvent(new Event('cart-changed'));
