import { Hono } from 'hono';
import { z } from 'zod';
import { FLOW_STAGES, RULE_CATEGORIES, type FlowStage, type GameDetail, type GameSummary, type HomePayload, type HomeIDPayload, type ReviewBatch, type ReviewContent as SharedReviewContent, type ReviewProposal, type RuleCard, type RuleCategory, type TagSummary, type UserRole } from '../../src/shared/types';
import { requireRole, type AppContext, type AppVariables } from '../auth';
import type { Database, DatabaseStatement, D1Result } from '../data/database';
import { getDatabase } from '../data/database';
import { assertMutationOrigin, cleanOptional, createId, normalizeEmail, normalizeText, now, sha256Hex, slugify, trustedOrigins } from '../utils';
import { normalizedReviewContent, REVIEW_FORMAT, REVIEW_SCHEMA_VERSION, reviewContentHash, reviewContentSchema, reviewFileSchema, sameReviewContent, type ReviewContent, type ReviewFile } from '../review';
import { parseReviewCsv, serializeReviewCsv } from '../review-csv';
import type { GameEntityKind } from '../../src/shared/gameEntity';
import { parseStoredRuleLinks } from '../data/ruleLinks';

export const setNoCache = (c: AppContext) => {
  c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  c.header('Pragma', 'no-cache');
  c.header('Expires', '0');
};

export const ruleSelect = `
  SELECT r.id, r.game_id, r.statement, r.common_mistake, r.details,
    r.flow_stage, r.categories_json, r.player_counts_json, r.edition_notes_json, r.edition_note, r.status,
    r.created_by, r.created_at, r.updated_at, r.editor_ids_json, r.importance_count,
    r.review_status, r.reviewed_by, r.reviewed_by_nickname, r.reviewed_at,
    r.tag_ids_json, r.source_label, r.source_url
  FROM rules r
`;

export const gameRuleSelect = `
  SELECT r.id, r.game_id, r.statement, r.common_mistake, r.details, r.rule_links_json,
    r.flow_stage, r.categories_json, r.player_counts_json, r.edition_notes_json, r.edition_note, r.status,
    r.created_by, r.created_at, r.updated_at, r.editor_ids_json, r.importance_count, r.tag_ids_json,
    r.review_status, r.reviewed_by, r.reviewed_by_nickname, r.reviewed_at,
    r.source_label, r.source_url
  FROM rules r
`;

export const homeRuleSelect = ruleSelect.replace(
  'FROM rules r',
  ', g.display_name, g.slug FROM rules r',
);

export interface RuleRow {
  id: string;
  game_id: string;
  statement: string;
  rule_links_json?: string | null;
  common_mistake: string | null;
  details: string | null;
  flow_stage: FlowStage;
  categories_json: string | null;
  player_counts_json: string | null;
  edition_notes_json: string | null;
  edition_note: string | null;
  status: 'draft' | 'published' | 'hidden';
  source_label?: string | null;
  source_url?: string | null;
  created_by: string | null;
  editor_ids_json?: string | null;
  review_status?: 'not_required' | 'pending' | 'reviewed' | null;
  reviewed_by?: string | null;
  reviewed_by_nickname?: string | null;
  reviewed_at?: number | null;
  created_at: number;
  updated_at: number;
  importance_count: number;
  tag_ids_json: string | null;
  sources_json?: string | null;
}

export const parseRuleTagIds = (row: Pick<RuleRow, 'tag_ids_json'>): string[] => {
  try {
    const value = JSON.parse(row.tag_ids_json ?? '[]');
    return Array.isArray(value) ? value.filter((tagId): tagId is string => typeof tagId === 'string') : [];
  } catch {
    return [];
  }
};

export const cleanRuleCategories = (values: unknown): RuleCategory[] => Array.from(new Set(
  (Array.isArray(values) ? values : []).filter((value): value is RuleCategory =>
    typeof value === 'string' && RULE_CATEGORIES.includes(value as RuleCategory)),
));

export const cleanDetectionKeywords = (values: unknown): string[] => Array.from(new Map(
  (Array.isArray(values) ? values : [])
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.normalize('NFKC').trim().slice(0, 80))
    .filter(Boolean)
    .map((value) => [normalizeText(value), value] as const),
).values()).slice(0, 50);

export const parseRuleCategories = (row: Pick<RuleRow, 'categories_json'>): RuleCategory[] => {
  try { return cleanRuleCategories(JSON.parse(row.categories_json ?? '[]')); }
  catch { return []; }
};

export const parsePlayerCounts = (row: Pick<RuleRow, 'player_counts_json'>): number[] => {
  try {
    const value = JSON.parse(row.player_counts_json ?? '[]');
    return Array.isArray(value)
      ? Array.from(new Set(value.filter((count): count is number => Number.isInteger(count) && count >= 1 && count <= 8))).sort((a, b) => a - b)
      : [];
  } catch { return []; }
};

export const cleanEditionNotes = (values: string[] | undefined): string[] => Array.from(new Map((values ?? [])
  .map((name) => name.normalize('NFKC').trim().slice(0, 300))
  .filter(Boolean)
  .map((name) => [normalizeText(name), name] as const)).values()).slice(0, 20);

export const parseEditionNotes = (row: Pick<RuleRow, 'edition_notes_json' | 'edition_note'>): string[] => {
  try {
    const values = JSON.parse(row.edition_notes_json ?? '[]');
    if (Array.isArray(values) && values.length) {
      return cleanEditionNotes(values.filter((value): value is string => typeof value === 'string'));
    }
  } catch { /* fall back to the legacy single value */ }
  return cleanEditionNotes(row.edition_note ? [row.edition_note] : []);
};

export const resolveRuleTags = async (db: Database, rows: RuleRow[]): Promise<Map<string, TagSummary>> => {
  const tagIds = Array.from(new Set(rows.flatMap(parseRuleTagIds)));
  if (!tagIds.length) return new Map();
  const placeholders = tagIds.map(() => '?').join(',');
  const result = await db.statement(`
    SELECT t.id, t.slug, t.name, t.is_public, t.category_hints_json, t.detection_keywords_json
    FROM tags t
    WHERE t.id IN (${placeholders})
  `).bind(...tagIds).all<{ id: string; slug: string; name: string; is_public: number | null; category_hints_json: string | null; detection_keywords_json: string | null }>();
  return new Map((result.results ?? []).map((tag) => [tag.id, {
    id: tag.id,
    slug: tag.slug,
    name: tag.name,
    isPublic: Boolean(tag.is_public),
    categoryHints: (() => {
      try { return cleanRuleCategories(JSON.parse(tag.category_hints_json ?? '[]')); }
      catch { return []; }
    })(),
    detectionKeywords: (() => {
      try { return cleanDetectionKeywords(JSON.parse(tag.detection_keywords_json ?? '[]')); }
      catch { return []; }
    })(),
  }]));
};

export const publicNicknameIds = (rows: RuleRow[]): string[] => Array.from(new Set(rows.flatMap((row) => {
  let editorIds: string[] = [];
  try {
    const parsed = JSON.parse(row.editor_ids_json ?? '[]');
    if (Array.isArray(parsed)) editorIds = parsed.filter((id): id is string => typeof id === 'string');
  } catch { /* malformed historical metadata is treated as empty */ }
  return [...(row.created_by ? [row.created_by] : []), ...(row.reviewed_by ? [row.reviewed_by] : []), ...editorIds];
})));

// D1 rejects statements with more than 100 bound parameters.
export const NICKNAME_LOOKUP_BATCH_SIZE = 100;

export const resolvePublicNicknames = async (db: Database, rows: RuleRow[]): Promise<Map<string, string>> => {
  const ids = publicNicknameIds(rows);
  if (!ids.length) return new Map();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += NICKNAME_LOOKUP_BATCH_SIZE) chunks.push(ids.slice(i, i + NICKNAME_LOOKUP_BATCH_SIZE));
  // Pin the primary key so contributor lookups never become a users table scan.
  const results = await Promise.all(chunks.map((chunk) => db.statement(`
    SELECT id, nickname FROM users INDEXED BY sqlite_autoindex_users_1
    WHERE show_nickname = 1 AND nickname IS NOT NULL
      AND id IN (${chunk.map(() => '?').join(',')})
  `).bind(...chunk).all<{ id: string; nickname: string }>()));
  return new Map(results.flatMap((result) => result.results ?? []).map((user) => [user.id, user.nickname]));
};

export const toRule = (row: RuleRow, tagMap = new Map<string, TagSummary>(), nicknameMap = new Map<string, string>(), publishedRuleIds?: ReadonlySet<string>): RuleCard => {
  const tagIds = parseRuleTagIds(row);
  const editionNotes = parseEditionNotes(row);
  const ruleLinks = publishedRuleIds && parseStoredRuleLinks(row.rule_links_json, row.statement)
    .filter(link => link.targetRuleId !== row.id && publishedRuleIds.has(link.targetRuleId));
  let editorIds: string[] = [];
  try {
    const parsed = JSON.parse(row.editor_ids_json ?? '[]');
    if (Array.isArray(parsed)) editorIds = parsed.filter((id): id is string => typeof id === 'string');
  } catch { /* malformed historical metadata is treated as empty */ }
  return ({
    id: row.id,
    gameId: row.game_id,
    statement: row.statement,
    ...(ruleLinks?.length ? { ruleLinks } : {}),
    commonMistake: row.common_mistake ?? undefined,
    details: row.details ?? undefined,
    flowStage: row.flow_stage && row.flow_stage !== 'uncategorized' ? row.flow_stage : undefined,
    categories: parseRuleCategories(row),
    playerCounts: parsePlayerCounts(row),
    editionNotes,
    editionNote: editionNotes[0],
    sourceLabel: row.source_label ?? undefined,
    sourceUrl: row.source_url ?? undefined,
    sourceLinks: (() => {
      try {
        const links = JSON.parse(row.sources_json ?? '[]') as RuleCard['sourceLinks'];
        return links.length ? links : (row.source_url ? [{ label: row.source_label ?? undefined, url: row.source_url }] : []);
      } catch { return row.source_url ? [{ label: row.source_label ?? undefined, url: row.source_url }] : []; }
    })(),
    status: row.status,
    createdBy: row.created_by ?? undefined,
    createdByNickname: row.created_by ? nicknameMap.get(row.created_by) : undefined,
    editedByNicknames: Array.from(new Set(editorIds.map((id) => nicknameMap.get(id)).filter((name): name is string => Boolean(name)))),
    reviewStatus: row.review_status ?? 'not_required',
    reviewedByNickname: row.reviewed_by && nicknameMap.has(row.reviewed_by)
      ? (row.reviewed_by_nickname ?? nicknameMap.get(row.reviewed_by))
      : undefined,
    reviewedAt: row.reviewed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    importanceCount: Number(row.importance_count ?? 0),
    tagIds,
    tags: tagIds.map((tagId) => tagMap.get(tagId)).filter((tag): tag is TagSummary => Boolean(tag)),
  });
};

export const cleanTagNames = (names: string[] | undefined): string[] => Array.from(new Map((names ?? [])
  .map((name) => name.trim().replace(/^#/, '').slice(0, 40))
  .filter(Boolean)
  .map((name) => [normalizeText(name), name] as const)).values()).slice(0, 6);

export const cleanTagIds = (ids: string[] | undefined): string[] => Array.from(new Set(
  (ids ?? []).map((id) => id.trim()).filter(Boolean),
)).slice(0, 6);

export const tagWriteStatements = async (
  c: AppContext,
  ruleId: string,
  names: string[],
  userId: string,
  timestamp: number,
  replace = true,
  referencedTagIds: string[] = [],
) => {
  const statements: DatabaseStatement[] = replace
    ? [getDatabase(c).statement('DELETE FROM rule_tags WHERE rule_id = ?').bind(ruleId)]
    : [];
  const tagIds = cleanTagIds(referencedTagIds);
  const cleanedNames = cleanTagNames(names);
  const normalizedNames = cleanedNames.map((name) => normalizeText(name)).filter(Boolean);
  const existingByName = new Map<string, string>();
  if (normalizedNames.length) {
    const existing = await getDatabase(c).statement(`
      SELECT CASE WHEN status = 'merged' THEN merged_into_tag_id ELSE id END AS id, normalized_name
      FROM tags
      WHERE status IN ('active', 'merged')
        AND normalized_name IN (${normalizedNames.map(() => '?').join(',')})
    `).bind(...normalizedNames).all<{ id: string; normalized_name: string }>();
    for (const tag of existing.results ?? []) existingByName.set(tag.normalized_name, tag.id);
  }
  for (const name of cleanedNames) {
    const normalized = normalizeText(name);
    if (!normalized) continue;
    const existingId = existingByName.get(normalized);
    const suffix = (await sha256Hex(normalized)).slice(0, 20);
    const tagId = existingId ?? `tag_${suffix}`;
    if (!tagIds.includes(tagId)) tagIds.push(tagId);
    if (!existingId) {
      statements.push(getDatabase(c).statement(`
        INSERT OR IGNORE INTO tags (id, slug, name, normalized_name, created_by, created_at, updated_at, is_public)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      `).bind(tagId, slugify(name), name, normalized, userId, timestamp, timestamp));
    }
    statements.push(getDatabase(c).statement(`
      INSERT OR IGNORE INTO rule_tags (rule_id, tag_id, created_by, created_at) VALUES (?, ?, ?, ?)
    `).bind(ruleId, tagId, userId, timestamp));
  }
  statements.push(getDatabase(c).statement('UPDATE rules SET tag_ids_json = ? WHERE id = ?')
    .bind(JSON.stringify(tagIds), ruleId));
  return statements;
};

export interface GameRow {
  id: string;
  slug: string;
  display_name: string;
  english_name: string | null;
  aliases_str?: string | null;
  rule_count?: number | null;
  published_rule_count?: number | null;
  total_rule_count?: number | null;
  latest_rule_updated_at?: number | null;
  updated_at: number;
  rename_owner_id?: string | null;
  rename_locked?: number | null;
  visibility?: 'public' | 'hidden' | null;
  review_status?: 'not_required' | 'pending' | 'reviewed' | null;
  reviewed_by_nickname?: string | null;
  reviewed_at?: number | null;
  pending_rule_count?: number | null;
  entity_kind?: GameEntityKind | null;
  parent_game_id?: string | null;
  parent_game_name?: string | null;
  parent_game_slug?: string | null;
}

export const toGame = (row: GameRow): GameSummary => ({
  id: row.id,
  slug: row.slug,
  displayName: row.display_name,
  englishName: row.english_name ?? undefined,
  aliases: row.aliases_str ? row.aliases_str.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
  ruleCount: Number(row.rule_count ?? row.published_rule_count ?? 0),
  publishedRuleCount: Number(row.published_rule_count ?? row.rule_count ?? 0),
  totalRuleCount: Number(row.total_rule_count ?? row.rule_count ?? 0),
  latestRuleUpdatedAt: row.latest_rule_updated_at ?? undefined,
  updatedAt: row.updated_at,
  renameOwnerId: row.rename_owner_id ?? undefined,
  renameLocked: Boolean(row.rename_locked),
  visibility: row.visibility ?? undefined,
  reviewStatus: row.review_status ?? undefined,
  reviewedByNickname: row.reviewed_by_nickname ?? undefined,
  reviewedAt: row.reviewed_at ?? undefined,
  pendingRuleCount: row.pending_rule_count == null ? undefined : Number(row.pending_rule_count),
  entityKind: row.entity_kind ?? undefined,
  parentGameId: row.parent_game_id ?? undefined,
  parentGameName: row.parent_game_name ?? undefined,
  parentGameSlug: row.parent_game_slug ?? undefined,
});

export interface ReviewRuleRow {
  id: string;
  submission_id: string;
  game_id: string;
  game_name: string;
  game_slug: string;
  statement: string;
  rule_links_json?: string | null;
  common_mistake: string | null;
  details: string | null;
  flow_stage: FlowStage;
  categories_json: string | null;
  player_counts_json: string | null;
  edition_notes_json: string | null;
  edition_note: string | null;
  source_label: string | null;
  source_url: string | null;
  updated_at: number;
  tags_json: string | null;
}

export const reviewContentFromRow = (row: ReviewRuleRow): ReviewContent => normalizedReviewContent({
  statement: row.statement,
  commonMistake: row.common_mistake,
  details: row.details,
  flowStage: row.flow_stage,
  categories: (() => {
    try { return cleanRuleCategories(JSON.parse(row.categories_json ?? '[]')); }
    catch { return []; }
  })(),
  playerCounts: parsePlayerCounts(row),
  editionNotes: parseEditionNotes(row),
  editionNote: row.edition_note,
  sourceLabel: row.source_label,
  sourceUrl: row.source_url,
  tagNames: (() => {
    try {
      return (JSON.parse(row.tags_json ?? '[]') as Array<{ name: string }>).map((tag) => tag.name);
    } catch { return []; }
  })(),
});

export const reviewRuleSelect = `
  SELECT r.id, r.submission_id, r.game_id, g.display_name game_name, g.slug game_slug,
    r.statement, r.common_mistake, r.details, r.rule_links_json, r.flow_stage, r.categories_json, r.player_counts_json,
    r.edition_notes_json, r.edition_note, r.updated_at, r.source_label, r.source_url,
    (SELECT COALESCE(json_group_array(json_object('name', t.name)), '[]')
      FROM rule_tags rt JOIN tags t ON t.id = rt.tag_id
      WHERE rt.rule_id = r.id) AS tags_json
  FROM rules r
  JOIN games g ON g.id = r.game_id
`;


export interface LoggedQueryContext {
  reqPath: string;
  totalRowsRead: number;
  queries: Array<{ name: string; rowsRead: number }>;
}

export const logD1Query = <T extends D1Result<unknown>>(c: AppContext, queryName: string, result: T): T => {
  const meta = result?.meta as Record<string, unknown> | undefined;
  const rowsRead = Number(meta?.rows_read ?? meta?.rowsRead ?? meta?.rows_served ?? 0);
  // Per-query lines only while developing locally; the totals reach the response headers there too.
  if (c.env?.EXPOSE_D1_METRICS === '1') console.log(`[D1_METRICS] [${c.req.path}] ${queryName}: ${rowsRead} rows_read`);
  
  let ctx = c.get('d1Metrics');
  if (!ctx) {
    ctx = { reqPath: c.req.path, totalRowsRead: 0, queries: [] };
    c.set('d1Metrics', ctx);
  }
  ctx.totalRowsRead += rowsRead;
  ctx.queries.push({ name: queryName, rowsRead });
  c.header('X-D1-Rows-Read', String(ctx.totalRowsRead));
  
  return result;
};
