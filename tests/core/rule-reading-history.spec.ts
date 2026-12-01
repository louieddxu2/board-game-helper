import { expect, test, type Locator, type Page } from '@playwright/test';

const source = '閱讀位置測試：先確認起始手牌，再檢查港口。';
const target = '起始手牌為兩張牌。';
const createGame = async (page: Page) => {
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  const created = await page.request.post('/api/submissions', { data: {
    newGame: { displayName: `返回閱讀 ${crypto.randomUUID()}` }, idempotencyKey: crypto.randomUUID(),
    rules: [{ statement: target, playerCounts: [4] }, ...Array.from({ length: 12 }, (_, index) => ({
      statement: `閱讀位置測試第 ${index + 1} 條：每回合需要檢查場上的船隻、城市與牌堆。`, playerCounts: [2],
    }))],
  } });
  expect(created.status()).toBe(201);
  const game = await created.json() as { gameId: string; gameSlug: string; ruleIds: string[] };
  const response = await page.request.post('/api/submissions', { data: {
    gameId: game.gameId, idempotencyKey: crypto.randomUUID(), rules: [{ statement: source, playerCounts: [2],
      details: '繼續閱讀這條規則的補充說明，並確認不同人數的例外。\n'.repeat(16),
      ruleLinks: [{ start: source.indexOf('起始手牌'), text: '起始手牌', targetRuleId: game.ruleIds[0] }],
    }],
  } });
  expect(response.status()).toBe(201);
  return { ...game, sourceId: (await response.json() as { ruleIds: string[] }).ruleIds[0] };
};

// Observe scrolling until it has settled; never retry the user's link or Back action.
const settleScroll = async (page: Page) => {
  await page.locator('.rule-card').evaluateAll(cards => Promise.all(cards.flatMap(card => card.getAnimations().map(animation => animation.finished))));
  await page.evaluate(() => new Promise<void>(resolve => {
  let previous = window.scrollY;
  let stableFrames = 0;
  const tick = () => {
    stableFrames = Math.abs(window.scrollY - previous) < 0.5 ? stableFrames + 1 : 0;
    previous = window.scrollY;
    if (stableFrames >= 6) resolve(); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
};

for (const mobile of [true, false]) {
  test.describe(mobile ? 'mobile reading history' : 'desktop reading history', () => {
    test.use({ viewport: { width: mobile ? 373 : 1280, height: 754 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    for (const entry of ['ordinary', 'shared', 'filtered'] as const) {
      test(`returns to the expanded source and reading position from a ${entry} game URL`, { tag: '@ui' }, async ({ page }) => {
        const activate = (control: Locator) => mobile ? control.tap() : control.click();
        const game = await createGame(page);
        const path = `/games/${game.gameSlug}`;
        const startUrl = path + (entry === 'shared' ? `#rule-${game.sourceId}` : entry === 'filtered' ? '?players=2&find=閱讀位置測試' : '');
        await page.goto(startUrl);
        const sourceCard = page.locator(`[id="rule-${game.sourceId}"]`);
        const targetCard = page.locator(`[id="rule-${game.ruleIds[0]}"]`);
        if (entry !== 'shared') await activate(sourceCard);
        await expect(sourceCard).toHaveClass('rule-card');
        const link = sourceCard.getByRole('link', { name: '起始手牌' });
        await expect(link).toHaveCSS('text-decoration-style', 'wavy');
        await settleScroll(page);
        // Read at an offset distinct from the card's default expansion alignment.
        await link.evaluate(element => window.scrollBy({ top: element.getBoundingClientRect().top - 180, behavior: 'instant' }));
        await settleScroll(page);
        const before = await page.evaluate(() => window.scrollY);
        const linkTop = (await link.boundingBox())!.y;
        expect(before).toBeGreaterThan(100);
        await activate(link);
        if (mobile) {
          await expect(page).toHaveURL(new URL(startUrl, page.url()).href);
          const preview = page.getByRole('region', { name: '關聯規則：起始手牌' });
          await expect(preview).toBeVisible();
          await activate(preview.getByRole('link', { name: '前往規則' }));
        }
        await expect(page).toHaveURL(new RegExp(`#rule-${game.ruleIds[0]}$`));
        await expect(targetCard).toHaveClass('rule-card');
        await expect(sourceCard).toHaveClass('rule-card-compact');
        await settleScroll(page);
        // This traverses actual browser history, including the entry without a rule hash.
        await page.goBack();
        await expect(page).toHaveURL(new URL(startUrl, page.url()).href);
        await expect(sourceCard).toHaveClass('rule-card');
        await settleScroll(page);
        expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(2);
        expect(Math.abs((await link.boundingBox())!.y - linkTop)).toBeLessThanOrEqual(2);
        if (entry === 'filtered') {
          await expect(page.getByRole('searchbox', { name: '關鍵字搜尋' })).toHaveValue('閱讀位置測試');
          await expect(targetCard).toHaveCount(0);
        } else await expect(targetCard).toHaveClass('rule-card-compact');
        // Forward then Back must restore the same entry again, without another link click.
        await page.goForward();
        await expect(targetCard).toHaveClass('rule-card');
        await settleScroll(page);
        await page.goBack();
        await expect(sourceCard).toHaveClass('rule-card');
        await settleScroll(page);
        expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(2);
      });
    }
  });
}
