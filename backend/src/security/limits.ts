/** Rate limits. The persistent ones are counted in the database, so a restart does not reset them. */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options, type Store } from 'express-rate-limit';
import { config } from '../config.js';
import { db } from '../database/db.js';
import { AppError } from '../domain/rules.js';
import { securityEvent } from './log.js';

export const MINUTE = 60_000, QUARTER_HOUR = 15 * MINUTE, DAY = 24 * 60 * MINUTE;

const stored = (name: string, key: string) => `${name}:${createHash('sha256').update(key).digest('hex')}`;

/** Adds one hit in a single statement, so simultaneous requests cannot both take the last place. */
async function hit(key: string, windowMs: number) {
  const [row] = await db.query<{ hits: number; reset_at: Date }>(
    `insert into rate_limits as r (key, hits, reset_at) values ($1, 1, now() + make_interval(secs => $2))
     on conflict (key) do update set
       hits = case when r.reset_at <= now() then 1 else r.hits + 1 end,
       reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
     returning hits, reset_at`,
    [key, windowMs / 1000],
  );
  return { totalHits: row.hits, resetTime: new Date(row.reset_at) };
}

export const purgeRateLimits = () => db.query('delete from rate_limits where reset_at < now()');

function databaseStore(name: string): Store {
  let windowMs = MINUTE;
  return {
    prefix: `${name}:`,
    localKeys: false,
    init: (options) => void (windowMs = options.windowMs),
    increment: (key) => hit(stored(name, key), windowMs),
    decrement: async (key) => void (await db.query(
      'update rate_limits set hits = greatest(hits - 1, 0) where key=$1 and reset_at > now()', [stored(name, key)])),
    resetKey: async (key) => void (await db.query('delete from rate_limits where key=$1', [stored(name, key)])),
  };
}

/**
 * The visitor's address. Behind Render, `req.ip` is a proxy's address, so the header that the edge
 * network sets is used instead. It is read only when configured, because elsewhere a caller can forge it.
 */
export function clientIp(req: Request): string {
  const value = config.clientIpHeader ? req.get(config.clientIpHeader) : undefined;
  return value && isIP(value) ? value : (req.ip ?? 'unknown');
}

export const byIp = (req: Request) => ipKeyGenerator(clientIp(req));
export const byUser = (req: Request) => req.userId;
export const byEmail = (req: Request) => `email:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 120)}`;

interface LimitOptions extends Partial<Options> {
  /** Count in the database under this name. Without it the count is kept in memory. */
  persist?: string;
}

export function limit(max: number | (() => number), { persist, message, ...options }: LimitOptions = {}) {
  return rateLimit({
    windowMs: MINUTE,
    limit: typeof max === 'function' ? () => max() : max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: byIp,
    ...(persist ? { store: databaseStore(persist) } : {}),
    handler: (req, res) => {
      securityEvent('rate_limited', { path: req.baseUrl + req.path, limit: persist ?? 'memory', ip: clientIp(req), user: req.userId });
      res.status(429).json(message ?? { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' } });
    },
    ...options,
  });
}

/**
 * Preview, place and cancel share one allowance per user. It is checked in the order service, so
 * REST, MCP (including batched calls) and chat all count against it.
 */
export async function consumeOrderAction(userId: string) {
  const { totalHits } = await hit(stored('order-actions', userId), MINUTE);
  if (totalHits <= config.orderActionsPerMinute) return;
  securityEvent('rate_limited', { limit: 'order-actions', user: userId });
  throw new AppError('RATE_LIMITED', 'Too many order requests. Try again in a minute.', 429);
}

/** Caps AI chats that are running at the same moment on this instance. */
export function concurrencyLimit() {
  const running = new Map<string, number>();
  let total = 0;
  return (req: Request, res: Response, next: NextFunction) => {
    if (res.destroyed) return;
    const mine = running.get(req.userId) ?? 0;
    if (mine >= config.aiMaxConcurrentPerUser || total >= config.aiMaxConcurrent) {
      securityEvent('rate_limited', { limit: 'ai-concurrency', user: req.userId });
      return next(new AppError('RATE_LIMITED', mine >= config.aiMaxConcurrentPerUser
        ? 'Genie is still answering your last message. Wait for it to finish.'
        : 'Genie is very busy right now. Try again in a few seconds.', 429));
    }
    running.set(req.userId, mine + 1);
    total++;
    res.once('close', () => {
      total--;
      const left = running.get(req.userId)! - 1;
      if (left) running.set(req.userId, left); else running.delete(req.userId);
    });
    next();
  };
}
