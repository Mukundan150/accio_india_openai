import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { db, type Query } from '../database/db.js';
import { getProfile, secret, sha256 } from '../auth/auth.js';
import { applyConstraints, assertCartValid, constraintFields, declareAllergies, emptyCart, loadItems, lockCart, saveCart } from './cart.js';
import { AppError } from '../domain/rules.js';
import { consumeOrderAction } from '../security/limits.js';
import { securityEvent } from '../security/log.js';

export const previewInput = z.object(constraintFields);
export const placeInput = z.object({
  confirmation_id: z.string().max(100).optional().describe('From preview_order. Required.'),
  acknowledge_high_value: z.boolean().optional().describe('Set true only after the user separately approved a total above ₹2000'),
  acknowledge_over_budget: z.boolean().optional().describe('Set true only after the user approved exceeding their saved budget'),
});
export const orderIdInput = z.object({ order_id: z.string().max(40) });
export const cancelInput = orderIdInput.extend({ reason: z.string().max(200).optional() });

const FLOW = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const CANCELLABLE = ['PLACED', 'ACCEPTED'];

const fingerprint = (items: { dish_id: string; quantity: number; unit_price: number }[]) =>
  items.map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`).sort().join(',');

export async function previewOrder(userId: string, raw: unknown = {}) {
  const input = previewInput.parse(raw);
  await consumeOrderAction(userId);
  input.allergens_to_exclude = await declareAllergies(userId, input.allergens_to_exclude);
  return db.tx(async (q) => {
    const cart = await lockCart(q, userId);
    const profile = await getProfile(userId, q);
    const rows = await loadItems(q, userId);
    if (!rows.length) throw new AppError('EMPTY_CART', 'Your cart is empty.', 409);
    if (applyConstraints(cart, input)) await saveCart(q, cart);
    const summary = assertCartValid(profile, cart, rows);

    // Only the newest preview may be approved.
    await q('update order_confirmations set expires_at=now() where user_id=$1 and consumed_at is null and expires_at > now()', [userId]);
    const confirmationId = secret('conf');
    const snapshot = {
      restaurant: summary.restaurant, items: summary.items, subtotal: summary.subtotal, delivery_fee: summary.delivery_fee,
      taxes: summary.taxes, total: summary.total, currency: summary.currency, eta: summary.eta,
      address: profile.address, lat: profile.lat, lng: profile.lng,
      requires_high_value_ack: summary.total > config.highValueThreshold,
      requires_over_budget_ack: Boolean(profile.default_budget && summary.total > profile.default_budget),
    };
    const [row] = await q(
      `insert into order_confirmations (token_hash, user_id, cart_version, profile_version, snapshot, expires_at)
       values ($1,$2,$3,$4,$5, now() + make_interval(secs => $6)) returning expires_at`,
      [sha256(confirmationId), userId, cart.version, profile.version, JSON.stringify(snapshot), config.confirmationTtlSeconds],
    );
    return {
      confirmation_id: confirmationId,
      cart_version: cart.version,
      expires_at: new Date(row.expires_at).toISOString(),
      ...snapshot,
      saved_budget: profile.default_budget,
      dietary_check: { diet: summary.constraints.diet, passed: true },
      allergen_check: { excluded: summary.constraints.allergens, passed: true },
    };
  });
}

/** Validates, consumes the confirmation, creates the order and empties the cart in one transaction. */
export async function placeOrder(userId: string, raw: unknown) {
  const input = placeInput.parse(raw);
  await consumeOrderAction(userId);
  try {
    return await place(userId, input);
  } catch (error) {
    if (error instanceof AppError && error.code.startsWith('CONFIRMATION_')) {
      securityEvent('confirmation_rejected', { code: error.code, user: userId });
    }
    throw error;
  }
}

async function place(userId: string, input: z.infer<typeof placeInput>) {
  if (!input.confirmation_id) {
    throw new AppError('CONFIRMATION_REQUIRED', 'Call preview_order first, show it to the user, then pass its confirmation_id.', 409);
  }
  const hash = sha256(input.confirmation_id);
  const orderId = `ORD-${randomBytes(8).toString('hex').toUpperCase()}`;
  await db.tx(async (q) => {
    const cart = await lockCart(q, userId);
    const [confirmation] = await q(
      'select *, expires_at <= now() as expired from order_confirmations where token_hash=$1 and user_id=$2 for update',
      [hash, userId],
    );
    if (!confirmation) throw new AppError('CONFIRMATION_INVALID', 'Unknown confirmation id.', 409);
    if (confirmation.consumed_at) {
      // A retry after a lost reply must learn that the order exists, or the user may order twice.
      const [placed] = await q('select id from orders where confirmation_hash=$1', [hash]);
      throw new AppError('CONFIRMATION_INVALID', `This confirmation was already used: it placed order ${placed?.id}. Track that order instead of ordering again.`, 409);
    }
    if (confirmation.expired) throw new AppError('CONFIRMATION_EXPIRED', 'The preview expired. Preview the order again.', 409);

    const profile = await getProfile(userId, q);
    const rows = await loadItems(q, userId);
    const preview = confirmation.snapshot;
    if (cart.version !== confirmation.cart_version || profile.version !== confirmation.profile_version) {
      throw new AppError('CART_CHANGED', 'Your cart or profile changed after the preview. Preview again.', 409);
    }
    const summary = assertCartValid(profile, cart, rows);
    if (fingerprint(summary.items) !== fingerprint(preview.items)) {
      throw new AppError('CART_CHANGED', 'Items or prices changed after the preview. Preview again.', 409);
    }
    if (preview.requires_high_value_ack && !input.acknowledge_high_value) {
      throw new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED',
        `₹${summary.total} is above ₹${config.highValueThreshold}. Ask the user to approve this exact amount, then set acknowledge_high_value=true.`, 409);
    }
    if (preview.requires_over_budget_ack && !input.acknowledge_over_budget) {
      throw new AppError('BUDGET_ACK_REQUIRED',
        `₹${summary.total} is above your saved budget of ₹${profile.default_budget}. Ask the user, then set acknowledge_over_budget=true.`, 409);
    }

    await q('update order_confirmations set consumed_at=now() where token_hash=$1', [hash]);
    await q(
      `insert into orders (id, user_id, restaurant_id, restaurant_name, status, total, address, distance_km, eta_minutes, confirmation_hash)
       values ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8,$9)`,
      [orderId, userId, summary.restaurant!.restaurant_id, summary.restaurant!.name, summary.total, profile.address,
        summary.eta!.distance_km, summary.eta!.eta_minutes, hash],
    );
    for (const i of summary.items) {
      await q('insert into order_items (order_id, dish_id, name, unit_price, quantity) values ($1,$2,$3,$4,$5)',
        [orderId, i.dish_id, i.name, i.unit_price, i.quantity]);
    }
    await q(`insert into order_status_history (order_id, status) values ($1,'PLACED')`, [orderId]);
    await emptyCart(q, cart);
  });
  return trackOrder(userId, { order_id: orderId });
}

/**
 * The simulator. Status is derived from the persisted creation time, so progress survives restarts.
 * Each step updates only if the status is still the previous one, so a cancellation always wins.
 */
export async function advanceOrders(only: { orderId?: string; userId?: string } = {}) {
  const [column, value] = only.orderId ? ['id', only.orderId] : only.userId ? ['user_id', only.userId] : [];
  const due = await db.query(
    `select id, status, floor(extract(epoch from now() - created_at) / $1)::int as steps from orders
     where status not in ('DELIVERED','CANCELLED') ${column ? `and ${column}=$2` : ''}`,
    column ? [config.orderStepSeconds, value] : [config.orderStepSeconds],
  );
  for (const order of due) {
    const target = Math.min(order.steps, FLOW.length - 1);
    for (let i = FLOW.indexOf(order.status) + 1; i <= target; i++) {
      await db.tx(async (q: Query) => {
        const moved = await q('update orders set status=$2 where id=$1 and status=$3 returning id', [order.id, FLOW[i], FLOW[i - 1]]);
        if (moved.length) {
          await q(
            `insert into order_status_history (order_id, status, at)
             select id, $2, created_at + make_interval(secs => $3) from orders where id=$1 on conflict do nothing`,
            [order.id, FLOW[i], i * config.orderStepSeconds],
          );
        }
      });
    }
  }
}

export async function trackOrder(userId: string, raw: unknown) {
  const { order_id } = orderIdInput.parse(raw);
  const owned = () => db.query('select * from orders where id=$1 and user_id=$2', [order_id, userId]);
  if (!(await owned()).length) throw new AppError('ORDER_NOT_FOUND', 'No such order.', 404);
  await advanceOrders({ orderId: order_id });
  const [[o], items, history] = await Promise.all([
    owned(),
    db.query('select dish_id, name, unit_price, quantity from order_items where order_id=$1 order by dish_id', [order_id]),
    db.query('select status, at from order_status_history where order_id=$1 order by array_position($2::text[], status)',
      [order_id, [...FLOW, 'CANCELLED']]),
  ]);
  return {
    order_id: o.id as string,
    restaurant_name: o.restaurant_name as string,
    status: o.status as string,
    total: o.total as number,
    address: o.address as string,
    distance_km: o.distance_km as number,
    eta_minutes: o.eta_minutes as number,
    estimated_delivery_at: new Date(new Date(o.created_at).getTime() + o.eta_minutes * 60000).toISOString(),
    created_at: new Date(o.created_at).toISOString(),
    cancellable: CANCELLABLE.includes(o.status),
    cancel_reason: o.cancel_reason as string | null,
    items,
    history: history.map((h) => ({ status: h.status as string, at: new Date(h.at).toISOString() })),
  };
}

export async function listOrders(userId: string) {
  await advanceOrders({ userId });
  return db.query(
    'select id as order_id, restaurant_name, status, total, created_at from orders where user_id=$1 order by created_at desc limit 50',
    [userId],
  );
}

/** Cancellation is allowed until the kitchen starts: PLACED or ACCEPTED. */
export async function cancelOrder(userId: string, raw: unknown) {
  const { order_id, reason } = cancelInput.parse(raw);
  await consumeOrderAction(userId);
  await trackOrder(userId, { order_id }); // ownership check, and bring the status up to date
  await db.tx(async (q) => {
    const moved = await q(
      `update orders set status='CANCELLED', cancel_reason=$3 where id=$1 and user_id=$2 and status = any($4) returning id`,
      [order_id, userId, reason ?? null, CANCELLABLE],
    );
    if (!moved.length) throw new AppError('CANCELLATION_NOT_ALLOWED', 'This order can no longer be cancelled.', 409);
    await q(`insert into order_status_history (order_id, status) values ($1,'CANCELLED')`, [order_id]);
  });
  return trackOrder(userId, { order_id });
}
