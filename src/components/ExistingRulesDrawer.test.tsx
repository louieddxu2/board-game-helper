import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { RuleCard } from '../shared/types';
import { ExistingRulesDrawer } from './ExistingRulesDrawer';
import type { RuleLinkDraft } from './RuleLinkDrawerContent';

vi.mock('../workspace/useWorkspaceBrowserBack', () => ({ useWorkspaceBrowserBack: vi.fn() }));
afterEach(cleanup);

const scoring = { id: 'scoring', slug: 'scoring', name: '計分' };
const setup = { id: 'setup', slug: 'setup', name: '設置' };
const rules: RuleCard[] = Array.from({ length: 9 }, (_, index) => ({
  id: `rule-${index}`, gameId: 'game', statement: index === 0 ? '魔法牌可以計分' : `一般規則 ${index}`,
  status: 'published', importanceCount: 0, tags: [index < 2 ? scoring : setup], sourceLinks: [],
}));
const drawer = (items: RuleCard[], gameId = 'game', linkDraft?: RuleLinkDraft) =>
  <ExistingRulesDrawer open gameId={gameId} gameName="遊戲" rules={items} linkDraft={linkDraft} onClose={() => undefined} />;
const search = () => screen.getByRole('searchbox');
const tag = (name: string) => screen.getByRole('button', { name: new RegExp(`^#${name}`) });

test('a live update keeps available filters and drops a query or tag when its control is lost', async () => {
  const user = userEvent.setup();
  const { rerender } = render(drawer(rules));
  await user.click(tag('計分'));
  await user.type(search(), '魔法牌');
  expect(screen.queryByText('一般規則 1')).not.toBeInTheDocument();

  rerender(drawer(rules.map((rule, index) => index === 0 ? { ...rule, statement: '魔法牌也可計分' } : rule)));
  expect(search()).toHaveValue('魔法牌');
  expect(tag('計分')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('魔法牌也可計分')).toBeVisible();

  rerender(drawer(rules.slice(0, 3)));
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(tag('計分')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('一般規則 1')).toBeVisible();
  expect(screen.queryByText('一般規則 2')).not.toBeInTheDocument();

  rerender(drawer(rules.slice(2)));
  expect(screen.queryByRole('button', { name: '清除所有篩選' })).not.toBeInTheDocument();
  expect(screen.getByText('一般規則 2')).toBeVisible();
  rerender(drawer(rules));
  expect(search()).toHaveValue('');
  expect(tag('計分')).toHaveAttribute('aria-pressed', 'false');
});

test('changing game or switching between comparison and link content resets the comparison state', async () => {
  const user = userEvent.setup();
  const { rerender } = render(drawer(rules));
  await user.click(tag('計分'));
  await user.type(search(), '魔法牌');
  rerender(drawer(rules, 'another-game'));
  expect(search()).toHaveValue('');
  expect(tag('計分')).toHaveAttribute('aria-pressed', 'false');

  await user.type(search(), '魔法牌');
  rerender(drawer(rules, 'another-game', { id: 'draft', statement: '魔法牌', links: [], suggestions: [], onToggle: vi.fn() }));
  expect(screen.getByRole('heading', { name: '加入關聯規則' })).toHaveFocus();
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  rerender(drawer(rules, 'another-game'));
  expect(search()).toHaveValue('');
});
