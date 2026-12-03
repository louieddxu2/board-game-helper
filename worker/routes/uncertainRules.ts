import { Hono } from 'hono';
import { z } from 'zod';
import { MAX_UNCERTAIN_RULES_PER_RECORD, RULE_CATEGORIES, type UncertainGameSummary } from '../../src/shared/types';
import { requireRole, requireUser, type AppVariables } from '../auth';
import { contributionErrorCode, initialReviewStatus, isTrustedEditor, queryContributionQuota } from '../contributions';
import type { RouteEnv } from '../env';
import { getDatabase } from '../data/database';
import { questionAccess, questionActions } from '../data/uncertainRuleAccess';
import { findOrCreateGameByName } from '../data/uncertainRuleGame';
import { toUncertainRule, type UncertainRuleRow } from '../data/uncertainRuleRecord';
import { createId, now } from '../utils';
import { setNoCache } from './shared';
import { uncertainRuleDiscovery } from './uncertainRuleDiscovery';

const uncertainRulesRoutes = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();

const listJson = (values: unknown[] | undefined) => values?.length ? JSON.stringify(values) : null;

// The optional settings mirror a recorded rule's (docs/rule-list-import.md).
const fields = {
  question: z.string().trim().min(1).max(2000),
  tableRuling: z.string().trim().max(2000),
  details: z.string().trim().max(5000),
  categories: z.array(z.enum(RULE_CATEGORIES)).max(RULE_CATEGORIES.length),
  playerCounts: z.array(z.number().int().min(1).max(8)).max(8),
  editionNotes: z.array(z.string().trim().min(1).max(300)).max(20),
  checked: z.boolean(),
};
const newRuleSchema = z.object({
  question: fields.question,
  tableRuling: fields.tableRuling.optional(),
  details: fields.details.optional(),
  categories: fields.categories.optional(),
  playerCounts: fields.playerCounts.optional(),
  editionNotes: fields.editionNotes.optional(),
  checked: fields.checked.optional(),
});
// One record holds several questions for one game, like a recorded batch of wrong rules.
const createSchema = z.object({
  gameId: z.string().min(1).optional(),
  newGame: z.object({ displayName: z.string().trim().min(1).max(120), englishName: z.string().trim().max(120).optional() }).optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
  expectedAuthorId: z.string().min(1).max(120).optional(),
  rules: z.array(newRuleSchema).min(1).max(MAX_UNCERTAIN_RULES_PER_RECORD),
}).refine((value) => Boolean(value.gameId) !== Boolean(value.newGame), 'game_or_new_game');
// `checked: true` records a fresh lookup (today's date) even when one was already recorded.
const updateSchema = z.object({
  question: fields.question.optional(),
  tableRuling: fields.tableRuling.optional(),
  details: fields.details.optional(),
  categories: fields.categories.optional(),
  playerCounts: fields.playerCounts.optional(),
  editionNotes: fields.editionNotes.optional(),
  checked: fields.checked.optional(),
  baseUpdatedAt: z.number().int().optional(),
}).refine((value) => Object.keys(value).length > 0, 'empty_update');

const COLUMNS = 'id, game_id, question, table_ruling, details, categories_json, player_counts_json, edition_notes_json, checked_at, created_at, updated_at, created_by, review_status, visibility';
const SELECT = `SELECT ${COLUMNS} FROM uncertain_rules`;
const uniqueSorted = (values: number[] | undefined) => values && Array.from(new Set(values)).sort((a, b) => a - b);

// The game list's uncertain column: every game with uncertain rules, including games that have no
// published rule yet and so are missing from the public game catalog.
uncertainRulesRoutes.get('/api/uncertain-rules/summary', requireRole('editor'), async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  const enabled = c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1';
  if (!admin && !enabled) return c.json({ error: 'forbidden' }, 403);
  const { predicate, bindings } = questionAccess(user, enabled);
  setNoCache(c);
  const { results } = await getDatabase(c).statement(`
    SELECT g.id AS game_id, g.slug, g.display_name, g.english_name,
      counts.uncertain_count, counts.unchecked_count, counts.latest_updated_at
    FROM (
      SELECT game_id, COUNT(*) AS uncertain_count, SUM(CASE WHEN checked_at IS NULL THEN 1 ELSE 0 END) AS unchecked_count,
        MAX(updated_at) AS latest_updated_at
      FROM uncertain_rules INDEXED BY idx_uncertain_rules_game ${admin ? '' : `WHERE ${predicate}`} GROUP BY game_id
    ) counts
    CROSS JOIN games g ON g.id = counts.game_id
    WHERE g.merged_into_game_id IS NULL${admin ? '' : " AND g.visibility = 'public'"}
  `).bind(...(admin ? [] : bindings)).all<{ game_id: string; slug: string; display_name: string; english_name: string | null; uncertain_count: number; unchecked_count: number; latest_updated_at: number }>();
  return c.json({ games: (results ?? []).map((row): UncertainGameSummary => ({
    gameId: row.game_id, slug: row.slug, displayName: row.display_name, englishName: row.english_name,
    uncertainCount: row.uncertain_count, uncheckedCount: row.unchecked_count, latestUpdatedAt: row.latest_updated_at,
  })) });
});

uncertainRulesRoutes.get('/api/games/:id/uncertain-rules', requireUser, async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  const enabled = c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1';
  if (!admin && !enabled) return c.json({ error: 'forbidden' }, 403);
  setNoCache(c);
  const db = getDatabase(c);
  const game = await db.statement(`SELECT id FROM games WHERE id = ? AND merged_into_game_id IS NULL AND (visibility = 'public' OR ? = 1)`)
    .bind(c.req.param('id'), Number(admin)).first<{ id: string }>();
  if (!game) return c.json({ error: 'game_not_found' }, 404);
  const list = admin
    ? db.statement(`${SELECT} INDEXED BY idx_uncertain_rules_game WHERE game_id = ? ORDER BY created_at, id`).bind(game.id)
    : db.statement(`
      ${SELECT} INDEXED BY idx_uncertain_rules_public_game WHERE game_id = ?1 AND visibility = 'public'
      UNION ALL
      ${SELECT} INDEXED BY idx_uncertain_rules_private_owner_game WHERE game_id = ?1 AND visibility = 'private' AND created_by = ?2
      ${isTrustedEditor(user) ? `UNION ALL
      ${SELECT} INDEXED BY idx_uncertain_rules_pending_game WHERE game_id = ?1 AND review_status = 'pending' AND visibility = 'private' AND created_by <> ?2` : ''}
      ORDER BY created_at, id
    `).bind(game.id, user.id);
  const { results } = await list.all<UncertainRuleRow>();
  return c.json({ uncertainRules: (results ?? []).map(row => toUncertainRule(row, user)) });
});

uncertainRulesRoutes.post('/api/uncertain-rules', requireUser, async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  const enabled = c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1';
  if (!admin && !enabled) return c.json({ error: 'forbidden' }, 403);
  const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || (!admin && !parsed.data.idempotencyKey)) return c.json({ error: 'invalid_uncertain_rule' }, 400);
  const db = getDatabase(c);
  const input = parsed.data;
  if (input.expectedAuthorId && input.expectedAuthorId !== user.id) return c.json({ error: 'submission_account_changed' }, 409);
  const key = input.idempotencyKey;
  const findReceipt = () => db.statement(`SELECT s.id, s.game_id, g.slug FROM uncertain_rule_submissions s
    CROSS JOIN games g ON g.id = s.game_id WHERE s.author_id = ? AND s.idempotency_key = ?`)
    .bind(user.id, key).first<{ id: string; game_id: string; slug: string }>();
  const replay = async (receipt: NonNullable<Awaited<ReturnType<typeof findReceipt>>>) => {
    const { results } = await db.statement(`${SELECT} WHERE submission_id = ? ORDER BY created_at, id`).bind(receipt.id).all<UncertainRuleRow>();
    return c.json({ uncertainRules: (results ?? []).map(row => toUncertainRule(row, user)), gameId: receipt.game_id, gameSlug: receipt.slug, gameCreated: false, reused: true });
  };
  const original = key && await findReceipt();
  if (original) return replay(original);
  const trusted = isTrustedEditor(user);
  const quota = trusted ? undefined : await queryContributionQuota(db, user.id, 'question');
  if (quota && input.rules.length > quota.remainingRules) return c.json({ error: 'PENDING_RULE_LIMIT_REACHED', quota }, 409);
  const timestamp = now();
  const target = input.gameId
    ? await db.statement(`SELECT id, slug FROM games WHERE id = ? AND merged_into_game_id IS NULL AND (visibility = 'public' OR ? = 1)`)
      .bind(input.gameId, Number(admin)).first<{ id: string; slug: string }>()
    : null;
  if (input.gameId && !target) return c.json({ error: 'game_not_found' }, 404);
  const resolved = target ? { game: target, statements: [], created: false } : await findOrCreateGameByName(db, input.newGame!, user, timestamp);
  if ((resolved.created || ('reopened' in resolved && resolved.reopened)) && quota && !quota.remainingGames) return c.json({ error: 'PENDING_GAME_LIMIT_REACHED', quota }, 409);
  const submissionId = key ? createId('uqsub') : null;
  const rows: UncertainRuleRow[] = input.rules.map((rule, index) => ({
    id: createId('uncertain'),
    game_id: resolved.game.id,
    question: rule.question,
    table_ruling: rule.tableRuling || null,
    details: rule.details || null,
    categories_json: listJson(rule.categories && Array.from(new Set(rule.categories))),
    player_counts_json: listJson(uniqueSorted(rule.playerCounts)),
    edition_notes_json: listJson(rule.editionNotes && Array.from(new Set(rule.editionNotes))),
    checked_at: rule.checked ? timestamp : null,
    // Distinct times keep the record's order, since a game's list is ordered by creation.
    created_at: timestamp + index,
    updated_at: timestamp + index,
    created_by: user.id,
    review_status: initialReviewStatus(user),
    visibility: enabled && trusted ? 'public' : 'private',
  }));
  try {
    await getDatabase(c).batch([
      ...resolved.statements,
      ...(submissionId ? [db.statement('INSERT INTO uncertain_rule_submissions (id, author_id, idempotency_key, game_id) VALUES (?, ?, ?, ?)')
        .bind(submissionId, user.id, key, resolved.game.id)] : []),
      ...rows.map((row) => db.statement(`INSERT INTO uncertain_rules (${COLUMNS}, submission_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(row.id, row.game_id, row.question, row.table_ruling, row.details, row.categories_json, row.player_counts_json, row.edition_notes_json,
          row.checked_at, row.created_at, row.updated_at, row.created_by, row.review_status, row.visibility, submissionId)),
    ]);
  } catch (error) {
    const receipt = key && await findReceipt();
    if (receipt) return replay(receipt);
    const code = contributionErrorCode(error);
    if (code) return c.json({ error: code, quota: await queryContributionQuota(db, user.id, 'question') }, 409);
    throw error;
  }
  return c.json({ uncertainRules: rows.map(row => toUncertainRule(row, user)), gameId: resolved.game.id, gameSlug: resolved.game.slug,
    gameCreated: resolved.created, gameReopened: 'reopened' in resolved && resolved.reopened === true, reused: false }, 201);
});

uncertainRulesRoutes.patch('/api/games/:id/uncertain-rules/:ruleId', requireUser, async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  const enabled = c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1';
  if (!admin && !enabled) return c.json({ error: 'forbidden' }, 403);
  const parsed = updateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_uncertain_rule' }, 400);
  const db = getDatabase(c);
  const { predicate, bindings } = questionAccess(user, enabled);
  const current = await db.statement(`${SELECT} WHERE id = ? AND game_id = ?${admin ? '' : ` AND ${predicate}
    AND EXISTS (SELECT 1 FROM games WHERE id = uncertain_rules.game_id AND visibility = 'public' AND merged_into_game_id IS NULL)`}`)
    .bind(c.req.param('ruleId'), c.req.param('id'), ...(admin ? [] : bindings)).first<UncertainRuleRow>();
  if (!current) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const input = parsed.data;
  if (!questionActions(current, user).canEdit) return c.json({ error: 'forbidden' }, 403);
  if (input.baseUpdatedAt !== undefined && input.baseUpdatedAt !== current.updated_at) return c.json({ error: 'rule_changed_while_editing' }, 409);
  const needsReview = !isTrustedEditor(user) && current.visibility === 'public';
  const timestamp = Math.max(now(), current.updated_at + 1);
  const keep = <T>(value: T | undefined, next: (value: T) => string | null, fallback: string | null) => value === undefined ? fallback : next(value);
  const updated: UncertainRuleRow = {
    ...current,
    question: input.question ?? current.question,
    table_ruling: keep(input.tableRuling, (value) => value || null, current.table_ruling),
    details: keep(input.details, (value) => value || null, current.details),
    categories_json: keep(input.categories, (value) => listJson(Array.from(new Set(value))), current.categories_json),
    player_counts_json: keep(input.playerCounts, (value) => listJson(uniqueSorted(value)), current.player_counts_json),
    edition_notes_json: keep(input.editionNotes, (value) => listJson(Array.from(new Set(value))), current.edition_notes_json),
    checked_at: input.checked === undefined ? current.checked_at : input.checked ? timestamp : null,
    updated_at: timestamp,
  };
  try {
    const saved = await db.statement(`UPDATE uncertain_rules SET question = ?,
        table_ruling = CASE WHEN ? THEN ? ELSE table_ruling END, details = ?, categories_json = ?, player_counts_json = ?,
        edition_notes_json = ?, checked_at = ?, updated_at = ?, review_status = ?, visibility = ?,
        reviewed_at = CASE WHEN ? THEN NULL ELSE reviewed_at END
        WHERE id = ? AND game_id = ? AND updated_at = ? RETURNING ${COLUMNS}`)
      .bind(updated.question, Number(input.tableRuling !== undefined), updated.table_ruling, updated.details, updated.categories_json,
        updated.player_counts_json, updated.edition_notes_json, updated.checked_at, updated.updated_at,
        needsReview ? 'pending' : current.review_status, needsReview ? 'private' : current.visibility, Number(needsReview),
        updated.id, updated.game_id, current.updated_at)
      .first<UncertainRuleRow>();
    if (!saved) return c.json({ error: 'rule_changed_while_editing' }, 409);
    return c.json({ uncertainRule: toUncertainRule(saved, user) });
  } catch (error) {
    if (String(error).includes('uncertain_original_has_votes')) return c.json({ error: 'uncertain_original_has_votes' }, 409);
    if (String(error).includes('uncertain_option_limit')) return c.json({ error: 'uncertain_option_limit' }, 409);
    if (contributionErrorCode(error)) return c.json({ error: 'PENDING_RULE_LIMIT_REACHED', quota: await queryContributionQuota(db, user.id, 'question') }, 409);
    throw error;
  }
});

uncertainRulesRoutes.post('/api/games/:id/uncertain-rules/:ruleId/review', requireRole('editor'), async (c) => {
  const user = c.get('user')!;
  if (c.env?.ENABLE_UNCERTAIN_SUBMISSIONS !== '1' && !user.roles.includes('admin')) return c.json({ error: 'forbidden' }, 403);
  const parsed = z.object({ baseUpdatedAt: z.number().int() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_review' }, 400);
  const timestamp = Math.max(now(), parsed.data.baseUpdatedAt + 1);
  const admin = user.roles.includes('admin');
  const gameId = c.req.param('id');
  const ruleId = c.req.param('ruleId');
  const [gameReviewResult, reviewed] = await getDatabase(c).batch([
    getDatabase(c).statement(`UPDATE games SET review_status = 'reviewed', reviewed_by = ?,
        reviewed_by_nickname = (SELECT nickname FROM users WHERE id = ? AND show_nickname = 1), reviewed_at = ?
      WHERE id = ? AND review_status = 'pending' AND visibility = 'public' AND merged_into_game_id IS NULL
        AND EXISTS (SELECT 1 FROM uncertain_rules WHERE id = ? AND game_id = ? AND review_status = 'pending' AND updated_at = ?)
      RETURNING reviewed_at, reviewed_by_nickname`)
      .bind(user.id, user.id, timestamp, gameId, ruleId, gameId, parsed.data.baseUpdatedAt),
    getDatabase(c).statement(`UPDATE uncertain_rules SET review_status = 'reviewed',
        visibility = 'public', reviewed_at = ?, updated_at = ?
      WHERE id = ? AND game_id = ? AND review_status = 'pending' AND updated_at = ?
        AND (? = 1 OR EXISTS (SELECT 1 FROM games WHERE id = uncertain_rules.game_id AND visibility = 'public' AND merged_into_game_id IS NULL))
      RETURNING ${COLUMNS}`).bind(timestamp, timestamp, ruleId, gameId, parsed.data.baseUpdatedAt, Number(admin)),
  ]);
  const saved = reviewed.results?.[0] as UncertainRuleRow | undefined;
  if (!saved) return c.json({ error: 'rule_changed_while_editing' }, 409);
  const game = gameReviewResult.results?.[0] as { reviewed_at: number; reviewed_by_nickname: string | null } | undefined;
  return c.json({ uncertainRule: toUncertainRule(saved, user), ...(game ? { gameReview: {
    reviewStatus: 'reviewed', reviewedAt: game.reviewed_at, reviewedByNickname: game.reviewed_by_nickname ?? undefined,
  } } : {}) });
});

uncertainRulesRoutes.delete('/api/games/:id/uncertain-rules/:ruleId', requireUser, async (c) => {
  const user = c.get('user')!;
  const admin = user.roles.includes('admin');
  if (!admin && c.env?.ENABLE_UNCERTAIN_SUBMISSIONS !== '1') return c.json({ error: 'forbidden' }, 403);
  const baseUpdatedAt = (await c.req.json<{ baseUpdatedAt?: number }>().catch(() => null))?.baseUpdatedAt ?? null;
  if (baseUpdatedAt !== null && !Number.isSafeInteger(baseUpdatedAt)) return c.json({ error: 'invalid_uncertain_rule' }, 400);
  const deleted = await getDatabase(c).statement(`DELETE FROM uncertain_rules WHERE id = ? AND game_id = ?
    AND (? IS NULL OR updated_at = ?)
    AND (? = 1 OR (review_status = 'pending' AND (created_by = ? OR ? = 1)))`)
    .bind(c.req.param('ruleId'), c.req.param('id'), baseUpdatedAt, baseUpdatedAt, Number(admin), user.id, Number(isTrustedEditor(user))).run();
  if (!deleted.meta?.changes) {
    return baseUpdatedAt === null ? c.json({ error: 'uncertain_rule_not_found' }, 404) : c.json({ error: 'rule_changed_while_editing' }, 409);
  }
  return c.json({ ok: true });
});

uncertainRulesRoutes.route('/', uncertainRuleDiscovery);
export { uncertainRulesRoutes };
