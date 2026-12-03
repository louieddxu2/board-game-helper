import type { UncertainGameSummary, UncertainRule } from '../shared/types';
import type { UncertainRuleInput } from '../shared/submissionTypes';
import { mutation, uncachedRead } from './api';
import { localDb } from './localDb';

type GameTarget = { gameId?: string; newGame?: { displayName: string; englishName?: string } };

const path = (gameId: string, ruleId?: string) =>
  `/api/games/${encodeURIComponent(gameId)}/uncertain-rules${ruleId ? `/${encodeURIComponent(ruleId)}` : ''}`;

export const uncertainRulesApi = {
  summary: () => uncachedRead<{ games: UncertainGameSummary[] }>('/api/uncertain-rules/summary', 'uncertain counts are read only for authorized editors when the game list opens'),
  list: (gameId: string) => uncachedRead<{ uncertainRules: UncertainRule[] }>(path(gameId), 'uncertain rules are filtered by permission when the per-game list opens'),
  /** Records several questions for one game: an existing one by id, or a new one by name (the server reuses a game that already has that name). */
  create: async (target: GameTarget, rules: UncertainRuleInput[], idempotencyKey?: string) => {
    const response = await mutation<{ uncertainRules: UncertainRule[]; gameSlug: string; gameCreated: boolean; reused?: boolean }>('/api/uncertain-rules', {
      method: 'POST', body: JSON.stringify({ ...target, rules, idempotencyKey }),
    });
    // The game list syncs on its own every ten minutes; a game created just now must be searchable at once.
    if (response.gameCreated || (response.reused && target.newGame)) await localDb.invalidateGameCatalogSync().catch(() => undefined);
    return response;
  },
  update: (gameId: string, ruleId: string, input: Partial<UncertainRuleInput> & { baseUpdatedAt?: number }) =>
    mutation<{ uncertainRule: UncertainRule }>(path(gameId, ruleId), { method: 'PATCH', body: JSON.stringify(input) }),
  review: (gameId: string, ruleId: string, baseUpdatedAt: number) =>
    mutation<{ uncertainRule: UncertainRule }>(`${path(gameId, ruleId)}/review`, { method: 'POST', body: JSON.stringify({ baseUpdatedAt }) }),
  remove: (gameId: string, ruleId: string, input: { baseUpdatedAt?: number } = {}) =>
    mutation<{ ok: true }>(path(gameId, ruleId), { method: 'DELETE', body: JSON.stringify(input) }),
};
