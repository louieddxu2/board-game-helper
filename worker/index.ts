import { Hono } from 'hono';
import { sessionMiddleware } from './auth';
import type { Env } from './env';
import { assertMutationOrigin, trustedOrigins } from './utils';
import { createDatabase, getDatabase } from './data/database';
import { flushCatalogOutbox } from './data/catalogOutbox';
import { rebuildGameCatalog } from './data/gameCatalog';
import { rebuildScorepadCatalog } from './data/scorepadSnapshot';
import { cleanupGameViewData, isWeeklyCatalogRun } from './data/gameViews';
import { cleanupExpiredSessions } from './data/retention';
import { chargeWriteBudget, isWriteBudgetExhausted, writeBudgetExhaustedPayload } from './data/writeBudget';
import { cleanupAttributeActivityFeed } from './data/attributes';
import { cleanupAttributeCatalogDeltas } from './data/catalogRetention';
import { runWeeklyAttributeRebuild } from './workflows/attributeWeeklyRebuild';
import { resumePendingAttributeReplay } from './workflows/attributeResumableReplay';
import { hasPendingAttributeResponses, processAttributeResponses } from './workflows/attributeOnlineScoring';

import { authRoutes } from './routes/auth';
import { homeRoutes } from './routes/home';
import { rulesRoutes } from './routes/rules';
import { gamesRoutes } from './routes/games';
import { tagsRoutes } from './routes/tags';
import adminRoutes from './routes/admin';
import { submissionsRoutes } from './routes/submissions';
import reviewRoutes from './routes/review';
import { favoriteRoutes } from './routes/favorites';
import { contributionRoutes } from './routes/contributions';
import { attributesRoutes } from './routes/attributes';
import { sitemapRoutes } from './routes/sitemap';
import { uncertainRulesRoutes } from './routes/uncertainRules';
import { uncertainRulePolls } from './routes/uncertainRulePolls';

const app = new Hono<{ Bindings: Env; Variables: any }>();

// Public OAuth client configuration is independent of website sessions and D1 availability.
app.get('/api/workspace-config', c => {
  c.header('Cache-Control', 'no-store');
  return c.json({ googleDriveClientId: c.env.GOOGLE_DRIVE_CLIENT_ID ?? null });
});

// D1 row counts are a local development aid. Anywhere else they would show any visitor which
// requests cost the most, so this outermost layer removes them unless the config turns them on.
const D1_METRIC_HEADERS = ['X-D1-Rows-Read', 'X-D1-Rows-Written'];
export const exposesD1Metrics = (env: Pick<Env, 'EXPOSE_D1_METRICS'>) => env.EXPOSE_D1_METRICS === '1';
app.use('/api/*', async (c, next) => {
  await next();
  // Workspace responses never carry the counts, so their requests never read the config (no env access).
  if (!c.res || !D1_METRIC_HEADERS.some(name => c.res.headers.has(name)) || exposesD1Metrics(c.env)) return;
  // Hono copies the previous response's headers onto a replacement, so they are removed in place.
  try {
    D1_METRIC_HEADERS.forEach(name => c.res.headers.delete(name));
  } catch {
    const headers = new Headers(c.res.headers);
    D1_METRIC_HEADERS.forEach(name => headers.delete(name));
    const response = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers });
    c.res = undefined;
    c.res = response;
  }
});

// Reserve the entire Workspace API namespace before any site database/session middleware.
// Only the public GET/HEAD configuration above is allowed; old and future API paths fail closed.
app.use('/api/*', async (c, next) => {
  if (/^\/api\/workspace(?:[-/]|$)/u.test(new URL(c.req.url).pathname)) {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'backup_client_update_required' }, 410);
  }
  await next();
});

app.use('/api/*', async (c, next) => {
  const db = createDatabase(c.env);
  c.set('database', db);
  await next();
  // Measure after every downstream middleware, including authentication and
  // the post-mutation outbox flush. Route-local headers are only partial.
  const metrics = db.metrics();
  c.header('X-D1-Rows-Read', String(metrics.rowsRead));
  c.header('X-D1-Rows-Written', String(metrics.rowsWritten));
});

app.use('/sitemap.xml', async (c, next) => {
  c.set('database', createDatabase(c.env));
  await next();
});

const isPublicCacheableRequest = (method: string, path: string) => method === 'GET' && (
  ['/api/home', '/api/tags', '/api/tags/changes', '/api/game-catalog', '/api/game-catalog/changes', '/api/attributes/vote-subjects', '/api/attributes/table', '/api/attributes/table/changes'].includes(path)
  || /^\/api\/games\/[^/]+(?:\/overview)?$/.test(path)
);

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin')?.replace(/\/$/, '');
  const isTrusted = origin ? trustedOrigins(c.env, c.req.url).has(origin) : false;
  if (c.req.method === 'OPTIONS') {
    if (!origin || !isTrusted) return c.json({ error: 'forbidden_origin' }, 403);
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
    c.header('Access-Control-Max-Age', '86400');
    c.header('Vary', 'Origin');
    c.header('Cache-Control', 'public, max-age=86400');
    return c.body(null, 204);
  }
  await next();
  if (origin && isTrusted) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Expose-Headers', exposesD1Metrics(c.env) ? `ETag, X-API-Version, ${D1_METRIC_HEADERS.join(', ')}` : 'ETag, X-API-Version');
    c.header('Vary', 'Origin');
  }
});

app.use('/api/*', async (c, next) => {
  const isRead = ['GET', 'HEAD'].includes(c.req.method);
  const limiter = isRead ? c.env.PUBLIC_RATE_LIMITER : c.env.WRITE_RATE_LIMITER;
  const client = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ?? 'local';
  const scope = isRead ? 'read' : 'write';
  const { success } = await limiter.limit({ key: `${scope}:${client}` });
  if (!success) {
    c.header('Retry-After', '60');
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'rate_limited' }, 429);
  }
  await next();
});

app.use('/api/*', sessionMiddleware);

// Visitors and members share one daily D1 write budget; editors and admins are
// never limited, and reading is never limited. Logging out and deleting an
// account always work. Google sign-in checks the budget itself, after it knows
// whether the account belongs to an editor.
const WRITE_BUDGET_EXEMPT = new Set(['POST /api/logout', 'POST /api/auth/dev', 'DELETE /api/account']);
app.use('/api/*', async (c, next) => {
  const method = c.req.method;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next();
  const path = new URL(c.req.url).pathname;
  const roles: string[] = c.get('user')?.roles ?? [];
  if (WRITE_BUDGET_EXEMPT.has(`${method} ${path}`) || roles.includes('editor') || roles.includes('admin')) return next();
  const db = getDatabase(c);
  if (path !== '/api/auth/google' && await isWriteBudgetExhausted(db)) {
    c.header('Cache-Control', 'no-store');
    return c.json(writeBudgetExhaustedPayload(), 429);
  }
  await next();
  try {
    await chargeWriteBudget(db, db.metrics?.().rowsWritten ?? 0);
  } catch (error) {
    console.error('write_budget_charge_failed', error);
  }
});

app.use('/api/*', async (c, next) => {
  await next();
  const metrics = c.get('d1Metrics');
  if (metrics && c.res) {
    const headers = new Headers(c.res.headers);
    headers.set('X-D1-Rows-Read', String(metrics.totalRowsRead));
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('X-API-Version', '1');
    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  } else if (c.res) {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('X-API-Version', '1');
  }
  const path = new URL(c.req.url).pathname;
  if (!isPublicCacheableRequest(c.req.method, path)) {
    c.header('Cache-Control', 'no-store');
  }
});

app.onError((error, c) => {
  console.error('api_error', error);
  const message = error instanceof Error ? error.message : '';
  const safeCodes = new Set([
    'google_auth_not_configured', 'invalid_google_identity', 'google_identity_conflict', 'not_found',
    'session_creation_failed', 'game_not_found', 'rule_not_found',
    'unknown_tag', 'tag_not_found',
    'attribute_not_found', 'attribute_subject_not_found', 'attribute_subjects_must_differ',
  ]);
  return c.json({ error: safeCodes.has(message) ? message : 'internal_error' }, 500);
});

app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !assertMutationOrigin(c)) {
    return c.json({ error: 'forbidden_origin' }, 403);
  }
  await next();
});

// Source-table triggers only record affected identities.  Finish a successful
// mutation by publishing those bounded changes while this request still owns
// the source write.  A failed publish leaves its outbox row for the daily
// recovery flush instead of rolling back correct domain data.
app.use('/api/*', async (c, next) => {
  await next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) || c.res.status >= 400) return;
  try {
    await flushCatalogOutbox(getDatabase(c));
  } catch (error) {
    console.error('catalog_outbox_flush_failed', error);
  }
});

app.get('/api/health', (c) => c.json({ ok: true }));

app.route('/', authRoutes);
app.route('/', homeRoutes);
app.route('/', rulesRoutes);
app.route('/', gamesRoutes);
app.route('/', tagsRoutes);
app.route('/', adminRoutes);
app.route('/', submissionsRoutes);
app.route('/', reviewRoutes);
app.route('/', favoriteRoutes);
app.route('/', contributionRoutes);
app.route('/', attributesRoutes);
app.route('/', sitemapRoutes);
app.route('/', uncertainRulesRoutes);
app.route('/', uncertainRulePolls);

const scheduled = async (controller: { scheduledTime: number }, env: Pick<Env, 'DB'>) => {
  const db = createDatabase(env);
  // Recover accepted votes after an interrupted upload-triggered scorer.
  // The existing daily event remains the only scheduled invocation.
  try {
    if (await hasPendingAttributeResponses(db)) await processAttributeResponses(db);
  } catch (error) {
    console.error('attribute_online_recovery_failed', error);
  }
  await Promise.all([
    cleanupGameViewData(db, controller.scheduledTime),
    cleanupExpiredSessions(db, controller.scheduledTime),
    cleanupAttributeActivityFeed(db),
  ]);
  // The daily run drains interrupted publications and resumes replay work
  // or starts the one-time rebuild after a score model change.
  await flushCatalogOutbox(db, controller.scheduledTime);
  const weekly = isWeeklyCatalogRun(controller.scheduledTime);
  if (weekly) {
    // Game-list snapshots and attribute refresh are intentionally separate:
    // the game snapshot writes only when its own catalog version changed.
    await rebuildGameCatalog(db, controller.scheduledTime);
    try {
      await rebuildScorepadCatalog(db, controller.scheduledTime);
    } catch (error) {
      console.error('scorepad_catalog_rebuild_failed', error);
    }
  }
  const beforeReplay = db.metrics();
  const replayStartedAt = Date.now();
  let outcome: 'cache' | 'pending' | 'replay' | 'idle' | 'failed' = 'failed';
  try {
    outcome = weekly
      ? await runWeeklyAttributeRebuild(db, controller.scheduledTime, { workBudget: {} })
      : (await resumePendingAttributeReplay(db, controller.scheduledTime)) ?? 'idle';
  } finally {
    const afterReplay = db.metrics();
    console.info('attribute_replay_scheduled', {
      scheduledTime: controller.scheduledTime,
      weekly,
      outcome,
      durationMs: Date.now() - replayStartedAt,
      queries: afterReplay.queries - beforeReplay.queries,
      rowsRead: afterReplay.rowsRead - beforeReplay.rowsRead,
      rowsWritten: afterReplay.rowsWritten - beforeReplay.rowsWritten,
    });
  }
  if (weekly || outcome === 'replay') {
    await flushCatalogOutbox(db, controller.scheduledTime);
  }
  // The active snapshot is the authoritative browser baseline. Retire only
  // a small page of deltas it already contains; newer deltas stay available.
  await cleanupAttributeCatalogDeltas(db);
};

export { app, scheduled };
// Service Binding RPC for the score pad Worker; it has no public route.
export { ScorepadApi } from './scorepadApi';
export default Object.assign(app, { scheduled });
