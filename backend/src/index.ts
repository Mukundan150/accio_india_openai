import { config } from './config.js';
import { db, initDb, seedCatalogue } from './database/db.js';
import { createApp } from './app.js';
import { advanceOrders } from './commerce/orders.js';
import { purgeExpiredTokens } from './auth/auth.js';
import { purgeRateLimits } from './security/limits.js';
import { redact } from './security/log.js';

if (config.production && !config.databaseUrl) {
  console.warn('WARNING: DATABASE_URL is not set. Using the embedded database, which most hosts erase on redeploy.');
}
await initDb();
const [{ count }] = await db.query('select count(*)::int as count from dishes');
if (!count) console.log('Seeded catalogue:', await seedCatalogue());

createApp().listen(config.port, () => console.log(`Twiggy Genie on http://localhost:${config.port}`));
// The next run is scheduled when this one ends, so a slow database cannot pile runs up and drain the pool.
const simulate = () => void advanceOrders()
  .catch((e) => console.error('Simulator:', redact(String(e.message))))
  .finally(() => setTimeout(simulate, 2000));
simulate();
setInterval(() => void Promise.all([purgeExpiredTokens(), purgeRateLimits()]).catch((e) => console.error('Cleanup:', redact(String(e.message)))), 60 * 60 * 1000);
