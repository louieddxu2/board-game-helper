import { api } from './api';
import type { DraftRecord, PendingContribution } from './localDb';
import type { QuestionDraftRecord } from './uncertainRuleDraft';

export const pendingContributionDraft = async (item: PendingContribution): Promise<DraftRecord | QuestionDraftRecord> => {
  const { gameId, newGame } = item.payload;
  const detail = gameId ? await api.game(gameId, false).then(result => result.game).catch(() => undefined) : undefined;
  const game = detail && { id: detail.id, slug: detail.slug, displayName: detail.displayName, englishName: detail.englishName,
    ruleCount: detail.ruleCount, updatedAt: detail.updatedAt };
  const gameQuery = game?.displayName ?? newGame?.displayName ?? '';
  const englishName = newGame?.englishName ?? '';
  if (item.kind === 'question') {
    const entries = item.payload.rules.map(rule => ({
      id: crypto.randomUUID(), checked: Boolean(rule.checked),
      draft: { question: rule.question, tableRuling: rule.tableRuling ?? '', details: rule.details ?? '',
        categories: rule.categories ?? [], playerCounts: rule.playerCounts ?? [], editionNotes: rule.editionNotes ?? [] },
    }));
    return { id: '', game, gameQuery, englishName, entries, activeId: entries[0].id };
  }
  const tagIds = [...new Set(item.payload.rules.flatMap(rule => rule.tagIds ?? []))];
  const tags = tagIds.length ? (await api.tags(tagIds)).tags : [];
  const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));
  const rules = item.payload.rules.map(rule => ({
    ...rule, id: crypto.randomUUID(),
    tagSelections: [
      ...(rule.tagIds ?? []).map(id => ({ id, name: tagNames.get(id) ?? id })),
      ...(rule.newTagNames ?? rule.tagNames ?? []).map(name => ({ name })),
    ],
  }));
  return { id: '', game, gameQuery, englishName, rules, sourceLabel: item.payload.sourceLabel, sourceUrl: item.payload.sourceUrl, updatedAt: Date.now() };
};
