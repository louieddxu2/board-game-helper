import type { FeaturedUncertainGame, RecentUncertainQuestion } from '../../src/shared/contentTypes';
import { toUncertainRule, type UncertainRuleRow } from './uncertainRuleRecord';
import type { Database } from './database';
import { weeklyGameViews } from './gameViews';
import { DAY_MS, HOME_RECENT_GAMES, HOME_RECENT_SCAN, taiwanDayStart } from './homeRecentGames';

type AddedQuestion = RecentUncertainQuestion & { gameId: string };

const homeQuestionScope = {
  admin: {
    predicate: "review_status <> 'pending'",
    addedIndex: 'idx_uncertain_admin_added',
    updatedGameIndex: 'idx_uncertain_admin_game_updated',
    addedGameIndex: 'idx_uncertain_rules_game',
  },
  member: {
    predicate: "visibility = 'public'",
    addedIndex: 'idx_uncertain_public_added',
    updatedGameIndex: 'idx_uncertain_public_recent',
    addedGameIndex: 'idx_uncertain_rules_public_game',
  },
} as const;

export const queryRecentHomeQuestions = async (db: Database, admin: boolean): Promise<RecentUncertainQuestion[]> => {
  const { predicate, addedIndex, addedGameIndex } = homeQuestionScope[admin ? 'admin' : 'member'];
  const { results = [] } = await db.statement(`
    WITH recent AS MATERIALIZED (
      SELECT id, game_id, question, created_at FROM uncertain_rules INDEXED BY ${addedIndex}
      WHERE ${predicate} ORDER BY created_at DESC, id DESC LIMIT ?
    )
    SELECT q.id, q.game_id AS gameId, g.slug AS gameSlug, g.display_name AS gameName, q.question, q.created_at AS createdAt
    FROM recent q CROSS JOIN games g ON g.id = q.game_id
    WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL
    ORDER BY q.created_at DESC, q.id DESC
  `).bind(HOME_RECENT_SCAN).all<AddedQuestion>();
  const picked = new Map<string, RecentUncertainQuestion>();
  for (const { gameId, ...question } of results) {
    if (!picked.has(gameId)) picked.set(gameId, question);
    if (picked.size === HOME_RECENT_GAMES) break;
  }
  if (picked.size === 0) return [];

  const games = [...picked];
  const counts = await db.batch(games.map(([gameId, question]) => {
    const dayStart = taiwanDayStart(question.createdAt);
    return db.statement(`
      SELECT COUNT(*) AS count FROM uncertain_rules INDEXED BY ${addedGameIndex}
      WHERE game_id = ? AND created_at >= ? AND created_at < ? AND ${predicate}
    `).bind(gameId, dayStart, dayStart + DAY_MS);
  }));
  return games.map(([, question], index) => ({
    ...question,
    addedCount: Math.max(1, Number((counts[index].results?.[0] as { count: number } | undefined)?.count ?? 1)),
  }));
};

const HOME_QUESTIONS_PER_GAME = 3;

/** The viewed games' newest questions, up to three per game with the game's total, as the rule rail shows rules. */
export const queryFeaturedHomeQuestions = async (db: Database, admin: boolean): Promise<FeaturedUncertainGame[]> => {
  const { predicate, updatedGameIndex } = homeQuestionScope[admin ? 'admin' : 'member'];
  const { results: games = [] } = await db.statement(`
    SELECT g.id AS gameId, g.slug AS gameSlug, g.display_name AS gameName, g.english_name AS gameEnglishName
    FROM (${weeklyGameViews}) views
    CROSS JOIN games g ON g.id = views.game_id
    WHERE g.visibility = 'public' AND g.merged_into_game_id IS NULL
      AND EXISTS (SELECT 1 FROM uncertain_rules INDEXED BY ${updatedGameIndex} WHERE game_id = g.id AND ${predicate})
    ORDER BY views.view_count DESC, views.last_view_at DESC, g.id
    LIMIT ?
  `).bind(HOME_RECENT_GAMES).all<{ gameId: string; gameSlug: string; gameName: string; gameEnglishName: string | null }>();
  if (games.length === 0) return [];
  const reads = await db.batch(games.flatMap(({ gameId }) => [
    db.statement(`
      SELECT id, game_id, question, table_ruling, details, categories_json, player_counts_json, edition_notes_json,
        checked_at, created_at, updated_at, created_by, review_status, visibility
      FROM uncertain_rules INDEXED BY ${updatedGameIndex}
      WHERE game_id = ? AND ${predicate} ORDER BY updated_at DESC, id DESC LIMIT ${HOME_QUESTIONS_PER_GAME}
    `).bind(gameId),
    db.statement(`SELECT COUNT(*) AS count FROM uncertain_rules INDEXED BY ${updatedGameIndex} WHERE game_id = ? AND ${predicate}`).bind(gameId),
  ]));
  return games.map(({ gameEnglishName, ...game }, index) => {
    const questions = ((reads[index * 2].results ?? []) as UncertainRuleRow[]).map(row => toUncertainRule(row));
    const count = Number((reads[index * 2 + 1].results?.[0] as { count: number } | undefined)?.count ?? questions.length);
    return { ...game, ...(gameEnglishName ? { gameEnglishName } : {}), questionCount: Math.max(count, questions.length), questions };
  });
};
