import { Hono } from 'hono';
import type { RecentUncertainQuestion, UncertainGameSummary } from '../../src/shared/contentTypes';
import { requireUser, type AppVariables } from '../auth';
import { getDatabase } from '../data/database';
import type { RouteEnv } from '../env';
import { setNoCache } from './shared';

export const uncertainRuleDiscovery = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();
const pageSize = 48;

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
  if (c.env?.ENABLE_UNCERTAIN_SUBMISSIONS !== '1') return c.json({ error: 'forbidden' }, 403);
  setNoCache(c);
  const { results = [] } = await getDatabase(c).statement(`
    SELECT q.id, g.slug AS gameSlug, g.display_name AS gameName, q.question
    FROM games g INDEXED BY idx_games_with_recent_public_questions
    CROSS JOIN uncertain_rules q ON q.id = (
      SELECT id FROM uncertain_rules INDEXED BY idx_uncertain_public_recent
      WHERE game_id = g.id AND visibility = 'public' ORDER BY updated_at DESC, id DESC LIMIT 1
    )
    WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL AND g.uncertain_public_count > 0
    ORDER BY g.uncertain_updated_at DESC, g.id LIMIT 12
  `).all<RecentUncertainQuestion>();
  return c.json({ questions: results });
});
