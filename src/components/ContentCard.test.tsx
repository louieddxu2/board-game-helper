// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RuleCard as RuleCardType, UncertainRule } from '../shared/types';
import { QuestionCard } from './QuestionCard';
import { RuleCard } from './RuleCard';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rule = {
  id: 'r1', gameId: 'g1', statement: '第一行', commonMistake: '第二行', details: '第三行', status: 'published',
  playerCounts: [2], editionNotes: ['基本版'], tags: [], categories: [], reviewStatus: 'pending', sourceLinks: [],
} as unknown as RuleCardType;
const question: UncertainRule = {
  id: 'q1', gameId: 'g1', question: '第一行', tableRuling: '第二行', details: '第三行', playerCounts: [2], editionNotes: ['基本版'],
  reviewStatus: 'pending', checkedAt: null, createdAt: 1, updatedAt: 1,
};

/** The card's element and class tree, without text and without the vote, which is the one part allowed to differ. */
const skeleton = (root: Element): string => {
  if (root.matches('.importance-button, .importance-count')) return '';
  const children = Array.from(root.children).map(skeleton).filter(Boolean).join('');
  return `<${root.tagName.toLowerCase()} ${root.getAttribute('class') ?? ''}>${children}</>`;
};

test('a rule and a question render the same card, differing only in the vote', () => {
  const { container: ruleCard } = render(<MemoryRouter><RuleCard rule={rule} gameName="遊戲" gameHref="/games/g" hideTitle previewLines={6} onToggleImportance={() => undefined} /></MemoryRouter>);
  const { container: questionCard } = render(<MemoryRouter><QuestionCard question={question} gameName="遊戲" gameHref="/games/g" hideTitle previewLines={6} onPoll={() => undefined} /></MemoryRouter>);
  const ruleArticle = ruleCard.querySelector('article')!;
  const questionArticle = questionCard.querySelector('article')!;
  // A note's classes name its kind (玩錯情況, 傾向玩法 or 補充說明); everything else must match exactly.
  const normalize = (tree: string) => tree
    .replace(/rule-details-note question-ruling-note|rule-details-note|mistake(?=>| )/g, 'note')
    .replace(/mistake-badge|details-badge/g, 'note-badge').replace(/mistake-text|details-text/g, 'note-text');
  expect(normalize(skeleton(questionArticle))).toBe(normalize(skeleton(ruleArticle)));
  expect(ruleArticle.querySelector('.importance-button')).toHaveTextContent('重要！');
  expect(questionArticle.querySelector('.importance-button')).toHaveTextContent('玩法投票');
});
