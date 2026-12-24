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
};
