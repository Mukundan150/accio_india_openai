import 'dotenv/config';

const num = (value: string | undefined, fallback: number) => (value ? Number(value) : fallback);

export const config = {
  port: num(process.env.PORT, 3000),
  production: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL || '',
  pgliteDir: process.env.PGLITE_DIR || '.data/pglite',
  supabase: {
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  },
  publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '', // Render sets the latter
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').filter(Boolean),
  speedKmph: num(process.env.DELIVERY_SPEED_KMPH, 22),
  orderStepSeconds: num(process.env.ORDER_STEP_SECONDS, 20),
  confirmationTtlSeconds: num(process.env.CONFIRMATION_TTL_SECONDS, 300),
  highValueThreshold: 2000,
  // Evaluation tokens are free to create, so their AI chat also has one shared daily ceiling.
  evalChatDailyCap: num(process.env.EVAL_CHAT_DAILY_CAP, 1000),
  // All AI chat per day. Registered users get what is left after the evaluation share.
  aiDailyCap: num(process.env.AI_DAILY_CAP, 2000),
  aiMaxConcurrent: num(process.env.AI_MAX_CONCURRENT, 10),
  aiMaxConcurrentPerUser: 2,
  orderActionsPerMinute: 30,
  // Needs an email sender configured in Supabase, so it is off unless asked for.
  requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
  // Offered in the web app only where Supabase can actually deliver the reset email.
  passwordReset: process.env.PASSWORD_RESET === 'true',
  // The header carrying the visitor's address. On Render, its edge network sets this one.
  clientIpHeader: process.env.CLIENT_IP_HEADER || (process.env.RENDER ? 'cf-connecting-ip' : ''),
};
