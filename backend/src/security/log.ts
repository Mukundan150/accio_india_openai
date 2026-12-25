/** One JSON line per security event. Never pass tokens, passwords or email addresses. */
export function securityEvent(event: string, fields: Record<string, unknown> = {}) {
  console.warn(JSON.stringify({ security: event, at: new Date().toISOString(), ...fields }));
}

/** For text that comes from elsewhere, such as a database error, before it is logged. */
export const redact = (text: string) =>
  text
    .replace(/\bAIza[\w-]{30,}/g, '[redacted-google-key]')
    .replace(/\b(tg[se]|conf|sb_secret|sb_publishable)_[\w-]+/g, '$1_[redacted]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted-jwt]')
    .replace(/[^\s"'<>]+@[^\s"'<>]+\.\w+/g, '[redacted-email]')
    .replace(/postgres(ql)?:\/\/\S+/g, '[redacted-database-url]')
    .slice(0, 500);
