import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { config } from './config.js';
import { db } from './database/db.js';
import {
  createEvalUser, getProfile, login, logout, register, requestPasswordReset, requireAuth, resendVerification, resetPassword,
  supabaseEnabled, updateProfile, userForToken, verificationRequired,
} from './auth/auth.js';
import { DAY, QUARTER_HOUR, byEmail, byUser, clientIp, concurrencyLimit, limit } from './security/limits.js';
import { getMenu, searchRestaurants } from './commerce/catalog.js';
import { addToCart, clearAllergyRestrictions, clearCart, updateCartItem, viewCart } from './commerce/cart.js';
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from './commerce/orders.js';
import { getPreferences, getSuggestions, resetPreferences } from './commerce/preferences.js';
import { handleMcp, TOOLS } from './mcp/server.js';
import { chat } from './agent/agent.js';
import { LlmError, providerFromEnv, type LlmProvider } from './agent/llm.js';
import { toAppError } from './api/errors.js';
import { AppError } from './domain/rules.js';

function openStream(res: Response) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  return (event: string, data: unknown) => void res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const MAX_STREAMS = 5, MAX_MCP_BATCH = 10;

const usedUp = (message: string) => ({ error: { code: 'RATE_LIMITED', message } });

export function createApp(llm: LlmProvider | null = providerFromEnv()) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { 'frame-ancestors': ["'none'"] } } }));
  // Answers carry tokens and personal data, so nothing may keep a copy.
  app.use(['/api', '/mcp'], (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Slows floods of bad tokens and passwords. Only requests answered 401 count.
  app.use(['/api', '/mcp'], limit(300, { skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => res.statusCode !== 401 }));
  app.use(express.json({ limit: '50kb' }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.corsOrigins.includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE', Vary: 'Origin' });
      if (req.method === 'OPTIONS') return void res.sendStatus(204);
    }
    next();
  });

  app.get('/api/health', async (_req, res) => {
    const database = await db.query('select 1').then(() => true, () => false);
    res.status(database ? 200 : 503).json({
      ok: database, database, ai_configured: Boolean(llm), ai_provider: llm?.name ?? null, ai_model: llm?.model ?? null,
      // Which build is running. Render sets this; it is a public commit id.
      commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
    });
  });
  app.get('/api/mcp-info', (req, res) => {
    res.json({
      url: `${config.publicUrl || `${req.protocol}://${req.get('host')}`}/mcp`,
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, input: z.toJSONSchema(t.input, { io: 'input' }) })),
    });
  });

  // Links in emails point here: from configuration, never from request headers, which a caller can forge.
  const origin = (req: Request) => config.publicUrl || (config.production ? '' : `${req.protocol}://${req.get('host')}`);

  app.post('/api/eval/token', limit(120, { persist: 'eval-minute' }), limit(2000, { persist: 'eval-day', windowMs: DAY }), async (req, res) => void res.json(await createEvalUser(req.body)));
  app.post('/api/auth/register', limit(20, { persist: 'register-minute' }), limit(200, { persist: 'register-day', windowMs: DAY }),
    async (req, res) => void res.status(201).json(await register(req.body, origin(req))));
  // Per address as well, so guessing one account from many places is slowed too.
  app.post('/api/auth/login', limit(20, { persist: 'login-minute' }),
    limit(10, { persist: 'login-email', windowMs: QUARTER_HOUR, keyGenerator: byEmail, skipSuccessfulRequests: true }),
    async (req, res) => void res.json(await login(req.body, clientIp(req))));

  app.get('/api/auth/config', (_req, res) => void res.json({ password_reset: supabaseEnabled() && config.passwordReset, email_verification: verificationRequired() }));
  app.post('/api/auth/forgot', limit(5, { persist: 'forgot-minute' }),
    limit(3, { persist: 'forgot-email', windowMs: QUARTER_HOUR, keyGenerator: byEmail }), async (req, res) => {
      await requestPasswordReset(req.body, origin(req));
      res.json({ ok: true });
    });
  app.post('/api/auth/resend', limit(5, { persist: 'resend-minute' }),
    limit(3, { persist: 'resend-email', windowMs: QUARTER_HOUR, keyGenerator: byEmail }), async (req, res) => {
      await resendVerification(req.body, origin(req));
      res.json({ ok: true });
    });
  app.post('/api/auth/reset', limit(10, { persist: 'reset-minute' }), async (req, res) => { await resetPassword(req.body); res.json({ ok: true }); });

  // One request may carry many calls, which would slip past the request limit.
  app.post('/mcp', requireAuth, limit(240, { keyGenerator: byUser }), (req, res, next) => {
    if (!Array.isArray(req.body) || req.body.length <= MAX_MCP_BATCH) return next();
    res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `At most ${MAX_MCP_BATCH} messages per request.` } });
  }, handleMcp);
  app.all('/mcp', (_req, res) => void res.status(405).set('Allow', 'POST').json({
    jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. This server is stateless; use POST.' }, id: null,
  }));

  const api = express.Router();
  api.use(requireAuth);
  api.use(limit(300, { keyGenerator: byUser }));
  const streams = new Map<string, number>();
  api.post('/auth/logout', async (req, res) => { await logout(req.token); res.json({ ok: true }); });
  api.get('/profile', async (req, res) => void res.json(await getProfile(req.userId)));
  api.patch('/profile', async (req, res) => void res.json(await updateProfile(req.userId, req.body)));

  api.get('/restaurants', async (req, res) => {
    const { include_closed, ...query } = req.query; // a query string carries only text
    res.json(await searchRestaurants(req.userId, { ...query, include_closed: include_closed === 'true' }));
  });
  api.get('/restaurants/:id/menu', async (req, res) => void res.json(await getMenu(req.userId, { ...req.query, restaurant_id: req.params.id })));

  api.get('/cart', async (req, res) => void res.json(await viewCart(req.userId)));
  api.post('/cart/items', async (req, res) => void res.json(await addToCart(req.userId, req.body)));
  api.patch('/cart/items/:id', async (req, res) =>
    void res.json(await updateCartItem(req.userId, { quantity: req.body?.quantity, dish_id: req.params.id })));
  api.delete('/cart/items/:id', async (req, res) => void res.json(await updateCartItem(req.userId, { dish_id: req.params.id, quantity: 0 })));
  api.delete('/cart', async (req, res) => void res.json(await clearCart(req.userId)));
  api.delete('/cart/allergy-restrictions', async (req, res) => void res.json(await clearAllergyRestrictions(req.userId, req.body)));

  api.post('/orders/preview', async (req, res) => void res.json(await previewOrder(req.userId, req.body ?? {})));
  api.post('/orders/place', async (req, res) => void res.status(201).json(await placeOrder(req.userId, req.body)));
  api.get('/orders', async (req, res) => void res.json(await listOrders(req.userId)));
  api.get('/orders/:id', async (req, res) => void res.json(await trackOrder(req.userId, { order_id: req.params.id })));
  api.post('/orders/:id/cancel', async (req, res) =>
    void res.json(await cancelOrder(req.userId, { reason: req.body?.reason, order_id: req.params.id })));
  api.get('/orders/:id/events', async (req, res) => {
    const id = { order_id: String(req.params.id) };
    let order = await trackOrder(req.userId, id); // ownership is checked before the stream opens
    // Each open stream keeps polling the database, so a user may only hold a few.
    if (res.destroyed) return;
    const open = streams.get(req.userId) ?? 0;
    if (open >= MAX_STREAMS) throw new AppError('RATE_LIMITED', 'Too many live order pages open. Close one and try again.', 429);
    streams.set(req.userId, open + 1);
    res.on('close', () => {
      const left = streams.get(req.userId)! - 1;
      if (left) streams.set(req.userId, left); else streams.delete(req.userId);
    });
    const send = openStream(res);
    let closed = false;
    res.on('close', () => (closed = true));
    let last = '';
    while (!closed) {
      if (order.status !== last) { last = order.status; send('status', order); } else res.write(': ping\n\n');
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') break;
      await new Promise((r) => setTimeout(r, 1500));
      // Logging out or expiry ends a stream that is already open, too.
      if (!(await userForToken(req.token))) break;
      order = await trackOrder(req.userId, id);
    }
    res.end();
  });

  api.get('/preferences', async (req, res) => void res.json(await getPreferences(req.userId)));
  api.patch('/preferences', async (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await updateProfile(req.userId, { preferences_enabled: enabled });
    res.json(await getPreferences(req.userId));
  });
  api.delete('/preferences', async (req, res) => { await resetPreferences(req.userId); res.json(await getPreferences(req.userId)); });
  api.get('/suggestions', async (req, res) => void res.json(await getSuggestions(req.userId)));

  api.get('/conversations', async (req, res) => {
    const q = z.string().trim().max(80).optional().parse(req.query.q) ?? '';
    // What the user typed is matched literally, so % and _ are escaped.
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    res.json(await db.query('select id, title, created_at from conversations where user_id=$1 and title ilike $2 order by created_at desc limit 30', [req.userId, pattern]));
  });
  /** Runs a change on one conversation, only if it belongs to the caller. */
  const ownConversation = async (sql: string, userId: string, rawId: unknown, ...values: unknown[]) => {
    const rows = await db.query(sql, [z.uuid().parse(rawId), userId, ...values]);
    if (!rows.length) throw new AppError('NOT_FOUND', 'No such conversation.', 404);
    return rows[0];
  };
  api.patch('/conversations/:id', async (req, res) => {
    const { title } = z.object({ title: z.string().trim().min(1).max(80) }).parse(req.body);
    res.json(await ownConversation('update conversations set title=$3 where id=$1 and user_id=$2 returning id, title, created_at', req.userId, req.params.id, title));
  });
  api.delete('/conversations/:id', async (req, res) => {
    // Its messages go with it. Orders placed from the chat are separate records and stay.
    await ownConversation('delete from conversations where id=$1 and user_id=$2 returning id', req.userId, req.params.id);
    res.json({ ok: true });
  });
  api.get('/conversations/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const owned = await db.query('select 1 from conversations where id=$1 and user_id=$2', [id, req.userId]);
    if (!owned.length) throw new AppError('NOT_FOUND', 'No such conversation.', 404);
    res.json(await db.query('select role, content, meta from messages where conversation_id=$1 order by id', [id]));
  });

  // Adding a dish from a card never calls the model, so it uses none of the AI allowance.
  const noModel = (req: Request) => typeof req.body?.dish_id === 'string';
  const chatPerDay = limit(300, { persist: 'chat-user', windowMs: DAY, keyGenerator: byUser, skip: noModel });
  // Two shares that add up to the daily total, so neither kind of user can starve the other.
  const evalShare = () => Math.min(config.evalChatDailyCap, config.aiDailyCap);
  const evalChatPerDay = limit(evalShare, {
    persist: 'chat-eval', windowMs: DAY, keyGenerator: () => 'all-evaluation-users',
    skip: (req) => req.userKind !== 'eval' || noModel(req),
    message: usedUp('Today\u2019s AI chat allowance for evaluation accounts is used up. The MCP tools still work.'),
  });
  const accountChatPerDay = limit(() => config.aiDailyCap - evalShare(), {
    persist: 'chat-accounts', windowMs: DAY, keyGenerator: () => 'all-registered-users',
    skip: (req) => req.userKind !== 'account' || noModel(req),
    message: usedUp('Genie has reached today\u2019s AI limit. You can still browse, use your cart and order.'),
  });
  api.post('/chat', concurrencyLimit(), limit(30, { keyGenerator: byUser }), chatPerDay, evalChatPerDay, accountChatPerDay, async (req, res) => {
    const input = z.object({
      message: z.string().trim().min(1).max(1000), conversation_id: z.uuid().optional(), dish_id: z.string().max(10).optional(),
    }).parse(req.body);
    const send = openStream(res);
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
      await chat({
        userId: req.userId, token: req.token, message: input.message, conversationId: input.conversation_id, dishId: input.dish_id, llm,
        mcpUrl: `http://127.0.0.1:${req.socket.localPort}/mcp`, emit: send, signal: abort.signal,
      });
    } catch (error) {
      if (!abort.signal.aborted) {
        // A timeout can also hit while the model's reply is still streaming.
        const safe = error instanceof LlmError || (error as Error).name === 'TimeoutError'
          ? { code: 'AI_PROVIDER_ERROR', message: error instanceof LlmError ? error.message : 'The AI provider took too long. Please try again.' }
          : toAppError(error);
        send('error', { code: safe.code, message: safe.message });
      }
    }
    res.end();
  });

  app.use('/api', api);
  app.use('/api', (_req, res) => void res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such endpoint.' } }));

  // There is no OAuth here. Without this the page fallback answers discovery with HTML and 200.
  app.use('/.well-known', (_req, res) => void res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }));

  const dist = resolve('dist');
  if (existsSync(dist)) {
    // Built files carry a hash of their content in the name, so they can be kept for a year.
    app.use('/assets', express.static(resolve(dist, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: dist })); // `root` allows a folder under a dot folder
  }

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const { code, message, status } = toAppError(error);
    if (res.headersSent) return void res.end();
    // MCP clients expect JSON-RPC errors, also for a body that never reached the MCP transport.
    if (req.path === '/mcp' && status < 500) {
      const unreadable = (error as { type?: string }).type === 'entity.parse.failed';
      return void res.status(status).json({
        jsonrpc: '2.0', id: null,
        error: unreadable ? { code: -32700, message: 'Parse error: the body is not valid JSON.' }
          : { code: -32600, message: status === 413 ? 'Request body is larger than 50 kB.' : message },
      });
    }
    // The id ties what the user saw to the log line, without logging anything about them.
    const requestId = status >= 500 ? randomUUID() : undefined;
    if (requestId) console.error(JSON.stringify({ error: code, requestId, method: req.method, route: req.route?.path ?? null }));
    res.status(status).json({ error: { code, message, request_id: requestId } });
  });
  return app;
}
