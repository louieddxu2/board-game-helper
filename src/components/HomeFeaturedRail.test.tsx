// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test } from 'vitest';
import { HomeFeaturedRail } from './HomeFeaturedRail';

afterEach(cleanup);

test('names a lone featured game in the swipeable tab row', () => {
  render(<MemoryRouter><HomeFeaturedRail label="近期常被查閱的遊戲"
    games={[{ id: 'g1', name: '唯一的遊戲', href: '/games/g1', content: <p>內容</p> }]} /></MemoryRouter>);
  const tab = screen.getByRole('tab', { name: '唯一的遊戲' });
  expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tablist', { name: '近期常被查閱的遊戲' })).toContainElement(tab);
});
