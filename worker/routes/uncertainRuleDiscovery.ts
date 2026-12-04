import { Hono } from 'hono';
import type { RecentUncertainQuestion, UncertainGameSummary } from '../../src/shared/contentTypes';
import { requireUser, type AppVariables } from '../auth';
import { getDatabase } from '../data/database';
import { questionAccess } from '../data/uncertainRuleAccess';
import type { RouteEnv } from '../env';
import { setNoCache } from './shared';

export const uncertainRuleDiscovery = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();
const pageSize = 48;
const recentLimit = 12;
const adminRecentScan = 60;

uncertainRuleDiscovery.get('/api/uncertain-rules/lookup', requireUser, async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  const enabled = c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1';
  if (!admin && !enabled) return c.json({ error: 'forbidden' }, 403);
  const ids = [...new Set((c.req.query('ids') ?? '').split(',').filter(Boolean))];
  if (ids.length > pageSize || ids.some(id => id.length > 100)) return c.json({ error: 'invalid_game_ids' }, 400);
  setNoCache(c);
  if (!ids.length) return c.json({ counts: [] });
  const staff = admin || user.roles.includes('editor');
  const access = questionAccess(user, enabled);
  const { results = [] } = await getDatabase(c).statement(`
    SELECT g.id AS gameId, ${staff ? `(SELECT COUNT(*) FROM uncertain_rules INDEXED BY idx_uncertain_rules_game
      WHERE game_id = g.id ${admin ? '' : `AND ${access.predicate}`})` : 'g.uncertain_public_count'} AS count
    FROM json_each(?) candidate CROSS JOIN games g ON g.id = candidate.value
    WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL
  `).bind(...(staff && !admin ? access.bindings : []), JSON.stringify(ids)).all<{ gameId: string; count: number }>();
  return c.json({ counts: results.filter(entry => entry.count > 0) });
});

uncertainRuleDiscovery.get('/api/uncertain-rules/catalog', requireUser, async (c) => {
  if (c.env?.ENABLE_UNCERTAIN_SUBMISSIONS !== '1') return c.json({ error: 'forbidden' }, 403);
  const after = c.req.query('after') ?? '';
  if (after.length > 100) return c.json({ error: 'invalid_cursor' }, 400);
  setNoCache(c);
  const { results = [] } = await getDatabase(c).statement(`
    SELECT id AS gameId, slug, display_name AS displayName, english_name AS englishName,
      uncertain_public_count AS uncertainCount, 0 AS uncheckedCount, uncertain_updated_at AS latestUpdatedAt
    FROM games INDEXED BY idx_games_with_public_questions
    WHERE visibility = 'public' AND merged_into_game_id IS NULL AND uncertain_public_count > 0 AND id > ?
    ORDER BY id LIMIT ?
  `).bind(after, pageSize + 1).all<UncertainGameSummary>();
  const games = results.slice(0, pageSize);
  return c.json({ games, next: results.length > pageSize ? games.at(-1)?.gameId : undefined });
});

uncertainRuleDiscovery.get('/api/uncertain-rules/recent', requireUser, async (c) => {
  const admin = c.get('user')!.roles.includes('admin');
  if (!admin && c.env?.ENABLE_UNCERTAIN_SUBMISSIONS !== '1') return c.json({ error: 'forbidden' }, 403);
  setNoCache(c);
  const db = getDatabase(c);
  if (admin) {
    // Use a bounded scan even if many recently updated questions belong to one game.
    const { results = [] } = await db.statement(`
      WITH recent AS MATERIALIZED (
        SELECT id, game_id, question, created_at, updated_at FROM uncertain_rules INDEXED BY idx_uncertain_admin_recent
        WHERE review_status <> 'pending' ORDER BY updated_at DESC, id DESC LIMIT ?
      )
      SELECT q.id, q.game_id AS gameId, g.slug AS gameSlug, g.display_name AS gameName, q.question, q.created_at AS createdAt
      FROM recent q CROSS JOIN games g ON g.id = q.game_id
      WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL
      ORDER BY q.updated_at DESC, q.id DESC
    `).bind(adminRecentScan).all<RecentUncertainQuestion & { gameId: string }>();
    const seen = new Set<string>();
    const questions: RecentUncertainQuestion[] = [];
    for (const { gameId, ...question } of results) {
      if (seen.has(gameId)) continue;
      seen.add(gameId);
      questions.push(question);
      if (questions.length === recentLimit) break;
    }
    return c.json({ questions });
  }
  const { results = [] } = await db.statement(`
    SELECT q.id, g.slug AS gameSlug, g.display_name AS gameName, q.question, q.created_at AS createdAt
    FROM games g INDEXED BY idx_games_with_recent_public_questions
    CROSS JOIN uncertain_rules q ON q.id = (
      SELECT id FROM uncertain_rules INDEXED BY idx_uncertain_public_recent
      WHERE game_id = g.id AND visibility = 'public' ORDER BY updated_at DESC, id DESC LIMIT 1
    )
    WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL AND g.uncertain_public_count > 0
    ORDER BY g.uncertain_updated_at DESC, g.id LIMIT ?
  `).bind(recentLimit).all<RecentUncertainQuestion>();
  return c.json({ questions: results });
});
