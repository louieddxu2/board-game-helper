import type { GameSummary, RuleCategory } from '../shared/types';
import type { UncertainSubmissionInput } from '../shared/submissionTypes';

export interface UncertainRuleDraft {
  question: string;
  tableRuling: string;
  details: string;
  categories: RuleCategory[];
  playerCounts: number[];
  editionNotes: string[];
}

export interface UncertainEntry { id: string; draft: UncertainRuleDraft; checked: boolean; automaticEdition?: string }

export interface QuestionDraftRecord {
  id: string;
  game?: GameSummary;
  gameQuery: string;
  englishName: string;
  entries: UncertainEntry[];
  activeId: string;
  lastSubmission?: UncertainSubmissionInput;
}

export const uncertainRuleInput = (draft: UncertainRuleDraft) => ({
  question: draft.question.trim(),
  tableRuling: draft.tableRuling.trim(),
  details: draft.details.trim(),
  categories: draft.categories,
  playerCounts: draft.playerCounts,
  editionNotes: draft.editionNotes,
});

export const questionInputs = (entries: UncertainEntry[]) => entries.filter(entry => entry.draft.question.trim())
  .map(entry => ({ ...uncertainRuleInput(entry.draft), checked: entry.checked }));

export const isIncompleteQuestion = ({ draft, checked, automaticEdition }: UncertainEntry) => !draft.question.trim()
  && Boolean(draft.tableRuling.trim() || draft.details.trim() || draft.categories.length || draft.playerCounts.length
    || draft.editionNotes.some(name => name !== automaticEdition) || checked);

export const sameQuestionSubmission = (left: Omit<UncertainSubmissionInput, 'idempotencyKey'>, right: Omit<UncertainSubmissionInput, 'idempotencyKey'>) =>
  left.gameId === right.gameId && left.newGame?.displayName === right.newGame?.displayName
  && left.newGame?.englishName === right.newGame?.englishName && JSON.stringify(left.rules) === JSON.stringify(right.rules);

export const questionDraftTarget = (draft: Pick<QuestionDraftRecord, 'game' | 'gameQuery' | 'englishName'>) => draft.game
  ? { gameId: draft.game.id } : { newGame: { displayName: draft.gameQuery.trim(), ...(draft.englishName.trim() ? { englishName: draft.englishName.trim() } : {}) } };
