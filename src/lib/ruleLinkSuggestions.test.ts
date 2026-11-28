import { expect, test } from 'vitest';
import type { RuleCard } from '../shared/types';
import { locateRuleLinks, rebaseRuleLinks } from '../shared/ruleLinks';
import { includeEstablishedRuleLinks, suggestRuleLinks } from './ruleLinkSuggestions';

const card = (id: string, statement: string, extra: Partial<RuleCard> = {}): RuleCard => ({
  id, statement, gameId: 'game', tags: [], sourceLinks: [], status: 'published', ...extra,
});

test('returns exact draft text with nearby context ranking the more relevant rule first', () => {
  const draft = '在秘密工坊，工程師圖板上的戲法卡只增加空間上限。放到戲院時，戲法標記的朝向依戲院規則處理。';
  const suggestions = suggestRuleLinks(draft, [
    card('engineer', '準備工程師專家版圖上的戲法卡時，會多疊放一個戲法標記。'),
    card('theater', '放置戲法標記在戲院時，標記上的戲法類型圖案必須朝向連結圓圈開口。'),
    card('hidden', '戲法標記的朝向', { status: 'hidden' }),
  ]);
  expect(suggestions.map(item => [item.text, ...item.candidates.map(target => target.ruleId)])).toEqual([
    ['工程師', 'engineer'], ['戲法標記', 'theater', 'engineer'],
  ]);
  for (const item of suggestions) expect(draft.slice(item.start, item.start + item.text.length)).toBe(item.text);
});

test('finds named phrases in supplemental text and skips generic terms', () => {
  const rules = [card('hall', '這張板塊不算城市。', { details: '起始的 Town Hall 是例外。' })];
  expect(suggestRuleLinks('先檢查 Town Hall 的位置。', rules)).toEqual([
    { start: 4, text: 'Town Hall', candidates: [{ ruleId: 'hall', field: 'details', match: 'Town Hall' }] },
  ]);
  expect(suggestRuleLinks('這個規則呢？', rules)).toEqual([]);
});

test('retains established targets for review and preserves their offsets through edits', () => {
  const statement = '先檢查 Town Hall 的位置。';
  const link = { start: 4, text: 'Town Hall', targetRuleId: 'hall' };
  expect(includeEstablishedRuleLinks([], [link])).toEqual([
    { start: 4, text: 'Town Hall', candidates: [{ ruleId: 'hall', field: 'statement' }] },
  ]);
  expect(rebaseRuleLinks(statement, `提醒：${statement}`, [link])).toEqual([{ ...link, start: 7 }]);
  expect(rebaseRuleLinks(statement, statement.replace('Hall', 'Gate'), [link])).toEqual([]);
  expect(locateRuleLinks(statement, [link, { ...link, targetRuleId: 'other' }])).toEqual([link]);
});
