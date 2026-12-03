import type { ContributionReviewStatus, RuleCategory, SessionUser, UncertainRule } from '../../src/shared/types';
import { questionActions } from './uncertainRuleAccess';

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
  created_by: string;
  review_status: ContributionReviewStatus;
  visibility: 'private' | 'public';
}

const parseList = <T>(json: string | null): T[] => {
  try { const value = json ? JSON.parse(json) : []; return Array.isArray(value) ? value : []; } catch { return []; }
};

export const toUncertainRule = (row: UncertainRuleRow, user?: SessionUser): UncertainRule => {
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
    ...(row.review_status !== 'not_required' ? { reviewStatus: row.review_status } : {}),
    ...(user ? questionActions(row, user) : {}),
  };
};
