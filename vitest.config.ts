import { defineConfig } from 'vitest/config';
// Tests must never touch real services. These blanks win over values in .env.
const offline = { DATABASE_URL: '', SUPABASE_URL: '', SUPABASE_ANON_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '', GEMINI_API_KEY: '' };

export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30000, hookTimeout: 90000, env: offline } });
