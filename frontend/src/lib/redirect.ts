/** Only a path inside this app may be used after login; anything else goes to the home page. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f]/.test(next)) return '/';
  return next.startsWith('/login') || next.startsWith('/reset-password') ? '/' : next;
}

export const loginUrl = (from: string, expired = false) => {
  const next = safeNext(from);
  const query = new URLSearchParams({ ...(next === '/' ? {} : { next }), ...(expired ? { expired: '1' } : {}) }).toString();
  return query ? `/login?${query}` : '/login';
};
