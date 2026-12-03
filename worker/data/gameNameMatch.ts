import { normalizeName } from '../../src/shared/nameNormalization';
import type { Database } from './database';

export interface NamedGame {
  id: string;
  slug: string;
}

// An OR across games and their aliases scans every game. Bind the normalized
// name twice: each branch searches its own index.
const EXACT_GAME_NAME_IDS = `
  SELECT id FROM games INDEXED BY idx_games_normalized_name WHERE normalized_name = ?
  UNION
  SELECT game_id FROM game_aliases INDEXED BY idx_game_aliases_search WHERE normalized_alias = ?
`;

/**
 * Find the public game a new-game submission already names by its stored name or an alias,
 * using only indexed lookups. The record page matches a typed name against the local catalog,
 * English names included, before it submits, so it sends the existing game's id; this check
 * only covers what the page could not, without reading the whole catalog on the server.
 */
export const findGameByRequestedName = async (
  db: Database,
  names: Array<string | undefined>,
  emptyGameOwner?: string,
): Promise<NamedGame | null> => {
  const keys = Array.from(new Set(names.map((name) => (name ? normalizeName(name) : '')).filter(Boolean)));
  for (const key of keys) {
    const game = await db.statement(`
      SELECT g.id, g.slug FROM games g INDEXED BY sqlite_autoindex_games_1
      WHERE g.merged_into_game_id IS NULL
        AND ${emptyGameOwner ? "g.visibility = 'hidden' AND g.contribution_empty = 1 AND g.created_by = ?" : "g.visibility = 'public'"}
        AND g.id IN (${EXACT_GAME_NAME_IDS})
      ORDER BY g.id LIMIT 1
    `).bind(...(emptyGameOwner ? [emptyGameOwner, key, key] : [key, key])).first<NamedGame>();
    if (game) return game;
  }
  return null;
};

export const reopenEmptyContributionGame = (db: Database, gameId: string, timestamp: number) =>
  db.statement(`UPDATE games SET visibility = 'public', contribution_empty = 0, updated_at = ?
    WHERE id = ? AND contribution_empty = 1 AND visibility = 'hidden'`).bind(timestamp, gameId);
