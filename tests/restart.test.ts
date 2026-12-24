/** Case 33: an active order carries on after the application restarts. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { db, initDb, seedCatalogue } from '../backend/src/database/db.js';
import { advanceOrders, trackOrder } from '../backend/src/commerce/orders.js';
import { addToCart } from '../backend/src/commerce/cart.js';
import { previewOrder, placeOrder } from '../backend/src/commerce/orders.js';
import { createEvalUser, userForToken } from '../backend/src/auth/auth.js';
import { config } from '../backend/src/config.js';

const dir = mkdtempSync(join(tmpdir(), 'twiggy-restart-'));
// Forced here, because initDb would otherwise prefer a configured DATABASE_URL over this folder.
config.databaseUrl = '';
afterAll(async () => { await db.close(); rmSync(dir, { recursive: true, force: true }); });

it('33 keeps an active order and finishes it after a restart', async () => {
  await initDb(dir);
  await seedCatalogue();
  const { token } = await createEvalUser({ diet: 'nonveg', city: 'Bengaluru', budget: 1000 });
  const userId = (await userForToken(token))!.user_id;
  await addToCart(userId, { dish_id: 'D0001' });
  const { confirmation_id } = await previewOrder(userId);
  const { order_id } = await placeOrder(userId, { confirmation_id });
  await db.close();

  await initDb(dir); // a new process has only what is on disk
  expect((await trackOrder(userId, { order_id })).status).toBe('PLACED');
  await db.query(`update orders set created_at = now() - interval '1 day' where id=$1`, [order_id]);
  await advanceOrders(); // what the running server does every two seconds
  const order = await trackOrder(userId, { order_id });
  expect(order.status).toBe('DELIVERED');
  expect(order.history).toHaveLength(5);
}, 120_000);
