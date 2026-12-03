import type { SessionUser, UncertainRuleOption, UncertainRuleVoteResult } from '../../src/shared/types';
import type { Database, DatabaseStatement } from './database';
import { questionAccess } from './uncertainRuleAccess';

interface OptionRow {
  id: string;
  statement: string;
  archived: number;
  vote_count: number;
}

const optionColumns = 'id, statement, archived, vote_count';
const toOption = (row: OptionRow): UncertainRuleOption => ({
  id: row.id, statement: row.statement, archived: Boolean(row.archived), voteCount: row.vote_count,
});

export const readPollAccess = async (db: Database, id: string, user: SessionUser, enabled = false) => {
  const canManage = user.roles.includes('admin');
  const { predicate, bindings } = questionAccess(user, enabled);
  const visibleGame = enabled && !canManage
    ? " AND EXISTS (SELECT 1 FROM games WHERE id = uncertain_rules.game_id AND visibility = 'public' AND merged_into_game_id IS NULL)" : '';
  const question = await db.statement(`
    SELECT id, created_by FROM uncertain_rules WHERE id = ?${canManage ? '' : ` AND ${predicate}`}${visibleGame}
  `).bind(id, ...(canManage ? [] : bindings)).first<{ id: string; created_by: string }>();
  if (!question) return null;
  const canAddOption = canManage || user.roles.includes('editor') || question.created_by === user.id;
  return { question, canAddOption, canManage };
};

const myVote = (db: Database, userId: string, id: string) => db.statement(
  'SELECT option_id FROM uncertain_rule_votes WHERE user_id = ? AND question_id = ?',
).bind(userId, id);

export const readPollOptions = async (db: Database, id: string, userId: string) => {
  const [options, vote] = await db.batch([
    db.statement(`SELECT ${optionColumns} FROM uncertain_rule_options WHERE question_id = ? ORDER BY created_at, id`).bind(id),
    myVote(db, userId, id),
  ]);
  return {
    options: ((options.results ?? []) as OptionRow[]).map(toOption),
    myOptionId: (vote.results?.[0] as { option_id: string } | undefined)?.option_id ?? null,
  };
};

export const addPollOption = async (db: Database, questionId: string, id: string, statement: string, timestamp: number) => {
  const inserted = await db.statement(`
    INSERT INTO uncertain_rule_options (question_id, id, statement, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (question_id, id) DO NOTHING RETURNING ${optionColumns}
  `).bind(questionId, id, statement, timestamp).first<OptionRow>();
  const row = inserted ?? await db.statement(`SELECT ${optionColumns} FROM uncertain_rule_options WHERE question_id = ? AND id = ?`)
    .bind(questionId, id).first<OptionRow>();
  return row?.statement === statement ? toOption(row) : null;
};

export const archivePollOption = async (db: Database, questionId: string, id: string, archived: boolean) => {
  const row = await db.statement(`
    UPDATE uncertain_rule_options SET archived = ? WHERE question_id = ? AND id = ? RETURNING ${optionColumns}
  `).bind(Number(archived), questionId, id).first<OptionRow>();
  return row ? toOption(row) : null;
};

export const removeEmptyPollOption = async (db: Database, questionId: string, id: string) => {
  const result = await db.statement(`DELETE FROM uncertain_rule_options
    WHERE question_id = ? AND id = ? AND id <> 'original' AND vote_count = 0`).bind(questionId, id).run();
  return Boolean(result.meta?.changes);
};

export const setPollVote = async (
  db: Database, id: string, userId: string, previous: string | null, next: string | null,
): Promise<UncertainRuleVoteResult | null> => {
  // The caller's last selection is the compare-and-set value. It also bounds the
  // readback to two indexed rows, including when another tab changes the vote.
  const write: DatabaseStatement = next === null
    ? db.statement('DELETE FROM uncertain_rule_votes WHERE user_id = ? AND question_id = ? AND option_id = ?').bind(userId, id, previous)
    : db.statement(`
        INSERT INTO uncertain_rule_votes (user_id, question_id, option_id)
        SELECT ?, question_id, id FROM uncertain_rule_options
        WHERE question_id = ? AND id = ? AND archived = 0
          AND (SELECT option_id FROM uncertain_rule_votes WHERE user_id = ? AND question_id = ?) IS ?
        ON CONFLICT (user_id, question_id) DO UPDATE SET option_id = excluded.option_id
        WHERE uncertain_rule_votes.option_id <> excluded.option_id
      `).bind(userId, id, next, userId, id, previous);
  const [, vote, counts] = await db.batch([
    write,
    myVote(db, userId, id),
    db.statement('SELECT id, vote_count FROM uncertain_rule_options WHERE question_id = ? AND id IN (?, ?)')
      .bind(id, previous, next),
  ]);
  const myOptionId = (vote.results?.[0] as { option_id: string } | undefined)?.option_id ?? null;
  if (myOptionId !== next) return null;
  return {
    myOptionId,
    counts: ((counts.results ?? []) as Pick<OptionRow, 'id' | 'vote_count'>[]).map((row) => ({ id: row.id, voteCount: row.vote_count })),
  };
};
