import type { RuleCategory, UncertainRule } from '../../src/shared/types';

export interface UncertainRuleRow {
  id: string;
  game_id: string;
  question: string;
  table_ruling: string | null;
  details: string | null;
  categories_json: string | null;
  player_counts_json: string | null;
  edition_notes_json: string | null;
  checked_at: number | null;
  created_at: number;
  updated_at: number;
  poll_shared: number;
}

const parseList = <T>(json: string | null): T[] => {
  try { const value = json ? JSON.parse(json) : []; return Array.isArray(value) ? value : []; } catch { return []; }
};

export const toUncertainRule = (row: UncertainRuleRow): UncertainRule => {
  const categories = parseList<RuleCategory>(row.categories_json);
  const playerCounts = parseList<number>(row.player_counts_json);
  const editionNotes = parseList<string>(row.edition_notes_json);
  return {
    id: row.id,
    gameId: row.game_id,
    question: row.question,
    ...(row.table_ruling ? { tableRuling: row.table_ruling } : {}),
    ...(row.details ? { details: row.details } : {}),
    ...(categories.length ? { categories } : {}),
    ...(playerCounts.length ? { playerCounts } : {}),
    ...(editionNotes.length ? { editionNotes } : {}),
    checkedAt: row.checked_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.poll_shared ? { pollShared: true } : {}),
  };
};
