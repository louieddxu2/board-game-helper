import type { GameSummary, UncertainGameSummary, UncertainRule } from '../shared/types';
import type { UncertainHomeQuestions } from '../shared/contentTypes';
import type { SubmissionRequestOptions, UncertainRuleInput } from '../shared/submissionTypes';
import { mutation, uncachedRead } from './api';
import { localDb } from './localDb';

type GameTarget = { gameId?: string; newGame?: { displayName: string; englishName?: string } };

const path = (gameId: string, ruleId?: string) =>
  `/api/games/${encodeURIComponent(gameId)}/uncertain-rules${ruleId ? `/${encodeURIComponent(ruleId)}` : ''}`;

export const uncertainRulesApi = {
  summary: () => uncachedRead<{ games: UncertainGameSummary[] }>('/api/uncertain-rules/summary', 'uncertain counts are read only for authorized editors when the game list opens'),
  catalog: (after?: string) => uncachedRead<{ games: UncertainGameSummary[]; next?: string }>(
    `/api/uncertain-rules/catalog${after ? `?after=${encodeURIComponent(after)}` : ''}`, 'member question catalog is loaded one page at a time'),
  recent: (includeFeatured = false) => uncachedRead<UncertainHomeQuestions>(
    `/api/uncertain-rules/recent${includeFeatured ? '?include=featured' : ''}`, 'home questions are requested when the display includes questions'),
  list: (gameId: string) => uncachedRead<{ uncertainRules: UncertainRule[] }>(path(gameId), 'uncertain rules are filtered by permission when the per-game list opens'),
  /** Records several questions for one game: an existing one by id, or a new one by name (the server reuses a game that already has that name). */
  create: async (target: GameTarget, rules: UncertainRuleInput[], idempotencyKey?: string, options?: SubmissionRequestOptions) => {
    const response = await mutation<{ uncertainRules: UncertainRule[]; gameSlug: string; gameCreated: boolean; gameReopened?: boolean; reused?: boolean }>('/api/uncertain-rules', {
      method: 'POST', body: JSON.stringify({ ...target, rules, idempotencyKey, expectedAuthorId: options?.expectedAuthorId }), signal: options?.signal,
    });
    // The game list syncs on its own every ten minutes; a game created just now must be searchable at once.
    if (response.gameCreated || response.gameReopened || (response.reused && target.newGame)) await localDb.invalidateGameCatalogSync().catch(() => undefined);
    return response;
  },
  update: (gameId: string, ruleId: string, input: Partial<UncertainRuleInput> & { baseUpdatedAt?: number }) =>
    mutation<{ uncertainRule: UncertainRule }>(path(gameId, ruleId), { method: 'PATCH', body: JSON.stringify(input) }),
  review: async (gameId: string, ruleId: string, baseUpdatedAt: number) => {
    const result = await mutation<{ uncertainRule: UncertainRule; gameReview?: Pick<GameSummary, 'reviewStatus' | 'reviewedAt' | 'reviewedByNickname'> }>(
      `${path(gameId, ruleId)}/review`, { method: 'POST', body: JSON.stringify({ baseUpdatedAt }) },
    );
    if (result.gameReview) await localDb.invalidateGame(gameId).catch(() => undefined);
    return result;
  },
  remove: (gameId: string, ruleId: string, input: { baseUpdatedAt?: number } = {}) =>
    mutation<{ ok: true }>(path(gameId, ruleId), { method: 'DELETE', body: JSON.stringify(input) }),
};
