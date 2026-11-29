import { expect, test, type Page } from '@playwright/test';
import type { GameDetail, TagSummary } from '../../src/shared/types';

test.use({ viewport: { width: 373, height: 754 }, deviceScaleFactor: 2.9, isMobile: true, hasTouch: true, serviceWorkers: 'block' });

const game: GameDetail = {
  id: 'drawer-game', slug: 'drawer-game', displayName: '聖瑪利亞號', ruleCount: 3, updatedAt: 1, aliases: [],
  rules: [
    { id: 'drawer-rule-1', gameId: 'drawer-game', statement: '起始有的那片Town Hall不算是城市（不算入某些以城市為目標的計分條件）。', status: 'published', importanceCount: 0, tags: [], sourceLinks: [] },
    { id: 'drawer-rule-2', gameId: 'drawer-game', statement: '大教堂只能蓋在自己城市的旁邊，不能蓋在別人的城市旁。', details: '五人局可以蓋在中立城市旁。', status: 'published', importanceCount: 2, tags: [], sourceLinks: [] },
    { id: 'drawer-rule-3', gameId: 'drawer-game', statement: '船隻移動時不能穿越其他玩家的船，但可以停在同一格。', status: 'published', importanceCount: 1, tags: [], sourceLinks: [] },
  ],
};

const openRecordPage = async (page: Page, tags: TagSummary[] = []) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: {
    user: { id: 'drawer-editor', roles: ['editor'], maskedEmail: 'e***r@example.com', nickname: '東東', showNickname: true },
    googleClientId: null, localDevLogin: false,
  } }));
  await page.route(/\/api\/games\/drawer-game(\?.*)?$/, (route) => route.fulfill({ json: { game, rulesComplete: true } }));
  await page.route('**/api/tags/changes?*', (route) => route.fulfill({ json: {
    changes: tags.map((tag, index) => ({ tagId: tag.id, catalogVersion: index + 1, deleted: false, tag })),
    throughVersion: tags.length, hasMore: false,
  } }));
  await page.goto('/add?game=drawer-game');
  const open = page.getByRole('button', { name: '對照既有規則 3' });
  await expect(open).toBeVisible();
  return open;
};

const drawer = (page: Page) => page.getByRole('dialog', { name: '聖瑪利亞號・既有 3 條規則' });
const drawerLayer = (page: Page) => page.locator('.existing-rules-layer');
// The drawer slides in; gestures are measured from where it rests.
const settled = async (page: Page) => {
  const panel = drawer(page);
  await expect(panel).toBeVisible();
  await panel.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  return panel;
};

const observeDrawerTransitions = (page: Page) => page.evaluate(() => {
  document.addEventListener('transitionrun', (event) => {
    const panel = event.target;
    if (!(panel instanceof HTMLElement) || !panel.matches('.existing-rules-drawer') || event.propertyName !== 'transform') return;
    const direction = panel.parentElement?.dataset.open === 'true' ? 'enter' : 'exit';
    document.body.setAttribute(`data-drawer-${direction}`, 'true');
  });
});

test('keeps the comparison button above the first collapsed rule and only shows the expanded rule’s trash button', { tag: '@ui' }, async ({ page }) => {
  const open = await openRecordPage(page);
  await expect(page.locator('.list-heading')).toHaveText('這次玩錯的規則對照既有規則 3');
  const field = page.getByLabel('正確規則 *');
  await field.tap();
  await page.keyboard.insertText('第一條草稿');
  await page.getByRole('button', { name: '＋新增一條規則' }).tap();
  await expect(field).toBeFocused();
  const first = page.getByRole('button', { name: '第一條草稿' });
  const remove = page.getByRole('button', { name: '移除第 2 條' });
  const number = page.locator('.rule-input.active .rule-number');
  await expect(first).toBeVisible();
  await expect(page.getByRole('button', { name: '移除第 1 條' })).toHaveCount(0);
  const [openerBox, firstBox, removeBox, numberBox] = await Promise.all([open.boundingBox(), first.boundingBox(), remove.boundingBox(), number.boundingBox()]);
  expect(openerBox!.y + openerBox!.height).toBeLessThanOrEqual(firstBox!.y + 0.5);
  expect(removeBox!.y).toBeGreaterThanOrEqual(numberBox!.y + numberBox!.height - 0.5);
  expect(Math.abs(removeBox!.x + removeBox!.width / 2 - numberBox!.x - numberBox!.width / 2)).toBeLessThan(1);
  await open.tap({ position: { x: openerBox!.width / 2, y: openerBox!.height - 3 } });
  const panel = await settled(page);
  await panel.getByRole('button', { name: '關閉' }).tap();
  await expect(drawerLayer(page)).toHaveCount(0);
  await remove.tap();
  await expect(field).toHaveValue('第一條草稿');
  await expect(page.locator('.rule-input')).toHaveCount(1);
});

test('opens beside the draft at 85% width, ranks the resembling rule first and expands a rule in place', { tag: '@ui' }, async ({ page }) => {
  const open = await openRecordPage(page);
  await observeDrawerTransitions(page);
  await page.getByLabel('正確規則 *').fill('起始那片 Town Hall 不算城市');
  await open.tap();
  const panel = await settled(page);
  await expect(page.locator('body')).toHaveAttribute('data-drawer-enter', 'true');
  expect(await panel.evaluate((element) => Math.round(element.getBoundingClientRect().width))).toBe(Math.round(373 * 0.85));
  const items = panel.locator('.existing-rule');
  await expect(items.first()).toContainText('可能與第 1 條相似');
  await expect(items.nth(1)).toContainText('大教堂');
  const firstHeight = await items.nth(1).evaluate((element) => element.getBoundingClientRect().height);
  await expect(items.nth(1).getByText('五人局可以蓋在中立城市旁。', { exact: false })).toHaveCount(0);
  await items.nth(1).tap();
  await expect(items.nth(1)).toContainText('補充說明　五人局可以蓋在中立城市旁。');
  const statementBox = (await items.nth(1).locator('.existing-rule-statement').boundingBox())!;
  const noteBox = (await items.nth(1).locator('.existing-rule-details').boundingBox())!;
  expect(noteBox.y).toBeGreaterThanOrEqual(statementBox.y + statementBox.height);
  await page.screenshot({ path: test.info().outputPath('comparison-details.png') });
  await expect(items.nth(1)).toHaveAttribute('aria-expanded', 'true');
  expect(await items.nth(1).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(firstHeight);
  await expect(page).toHaveURL(/\/add\?game=drawer-game$/);
});

for (const way of ['swipe', 'backdrop', 'back'] as const) {
  test(`closes with a ${way} and takes the first tap on the form right after`, { tag: '@ui' }, async ({ page }) => {
    const open = await openRecordPage(page);
    await observeDrawerTransitions(page);
    await open.tap();
    const panel = await settled(page);
    if (way === 'swipe') {
      const box = (await panel.boundingBox())!;
      const client = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => client.send('Input.dispatchTouchEvent', {
        type, touchPoints: x === undefined ? [] : [{ x, y: box.y + 200, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
      });
      await touch('touchStart', box.x + 40);
      await touch('touchMove', box.x + 90);
      await touch('touchMove', box.x + 160);
      await expect.poll(async () => (await panel.boundingBox())!.x - box.x).toBeCloseTo(120, -1);
      const opacity = await drawerLayer(page).locator('.existing-rules-backdrop').evaluate((node) => Number(getComputedStyle(node).opacity));
      expect(opacity).toBeLessThan(1);
      expect(opacity).toBeGreaterThan(0);
      await touch('touchEnd');
    } else if (way === 'backdrop') {
      await page.touchscreen.tap(20, 300);
    } else {
      await page.goBack();
    }
    await expect(page.locator('body')).toHaveAttribute('data-drawer-exit', 'true');
    await expect(drawerLayer(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/add\?game=drawer-game$/);
    const field = page.getByLabel('正確規則 *');
    await field.tap();
    await expect(field).toBeFocused();
  });
}

test('slides back into place after a short drag without expanding the touched rule', { tag: '@ui' }, async ({ page }) => {
  const open = await openRecordPage(page);
  await open.tap();
  const panel = await settled(page);
  const box = (await panel.boundingBox())!;
  const item = panel.locator('.existing-rule').first();
  const itemBox = (await item.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const firstPoint = { x: itemBox.x + 40, y: itemBox.y + 24, id: 1 };
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [firstPoint] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...firstPoint, x: firstPoint.x + 42 }] });
  await expect.poll(async () => (await panel.boundingBox())!.x - box.x).toBeCloseTo(42, -1);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await panel.boundingBox())!.x).toBeCloseTo(box.x, 0);
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  await item.tap();
  await expect(item).toHaveAttribute('aria-expanded', 'true');
});

test('keeps a vertical scroll of the list from closing the drawer', { tag: '@ui' }, async ({ page }) => {
  await page.setViewportSize({ width: 373, height: 270 });
  const open = await openRecordPage(page);
  await open.tap();
  const panel = await settled(page);
  const list = panel.locator('.existing-rules-list');
  const box = (await list.boundingBox())!;
  const startY = box.y + box.height - 15;
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: x === undefined ? [] : [{ x, y: y!, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
  });
  await touch('touchStart', box.x + 60, startY);
  await touch('touchMove', box.x + 70, startY - 45);
  await touch('touchMove', box.x + 80, startY - 100);
  await touch('touchEnd');
  await expect(panel).toBeVisible();
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
});

const sampleTag = { id: 'scoring', slug: 'scoring', name: '計分' };

test('keeps tag suggestions closed through a swipe and a long press, then opens on a tap', { tag: '@ui' }, async ({ page }) => {
  await openRecordPage(page, [sampleTag]);
  await expect(page.getByRole('button', { name: '加入標籤 計分' })).toBeVisible();
  const field = page.getByRole('combobox', { name: /標籤/ });
  await field.scrollIntoViewIfNeeded();
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  const point = async () => {
    const box = (await field.boundingBox())!;
    return { x: box.x + 30, y: box.y + box.height / 2 };
  };

  const start = await point();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await touch('touchStart', start);
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  for (const distance of [40, 85, 130]) await touch('touchMove', { ...start, y: start.y - distance });
  await touch('touchEnd');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore + 50);
  await expect(field).toHaveAttribute('aria-expanded', 'false');

  await field.scrollIntoViewIfNeeded();
  await touch('touchStart', await point());
  await page.waitForTimeout(550);
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  await touch('touchEnd');
  await expect(field).toHaveAttribute('aria-expanded', 'false');

  await field.tap();
  await expect(field).toBeFocused();
  await expect(page.getByRole('option', { name: '#計分' })).toBeVisible();
  await page.keyboard.insertText('計');
  await expect(field).toHaveValue('計');
});

test.describe('desktop with reduced motion', () => {
  test.use({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false });

  test('opens on click and restores focus on close without animating', { tag: '@ui' }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const open = await openRecordPage(page);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    await observeDrawerTransitions(page);
    await open.click();
    const panel = drawer(page);
    await expect(panel.getByRole('heading')).toBeFocused();
    await expect(panel).toHaveCSS('transition-duration', '0s');
    await panel.getByRole('button', { name: '關閉' }).click();
    await expect(drawerLayer(page)).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(page.locator('body')).not.toHaveAttribute('data-drawer-enter', 'true');
    await expect(page.locator('body')).not.toHaveAttribute('data-drawer-exit', 'true');
  });

  test('opens tag suggestions on click and filters immediately when the user types', { tag: '@ui' }, async ({ page }) => {
    await openRecordPage(page, [sampleTag]);
    const field = page.getByRole('combobox', { name: /標籤/ });
    await field.click();
    await expect(field).toBeFocused();
    await expect(page.getByRole('option', { name: '#計分' })).toBeVisible();
    await page.keyboard.insertText('計');
    await expect(field).toHaveValue('計');
  });
});
