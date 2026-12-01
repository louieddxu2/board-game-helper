import { expect, test, type Locator, type Page } from '@playwright/test';

const mistake = '容易把鎮公所當作一座城市。';
const lastLine = '以上是鎮公所的所有例外。';

const openLinkedRule = async (page: Page) => {
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  const gameResponse = await page.request.post('/api/submissions', { data: {
    newGame: { displayName: `規則預覽 ${crypto.randomUUID()}` }, idempotencyKey: crypto.randomUUID(),
    rules: [{ statement: 'Town Hall 在這一局不算城市。', commonMistake: mistake,
      details: '建造階段與終局計分分開核對，先比較卡片上的城市圖示再依各階段處理。\n'.repeat(18) + lastLine }],
  } });
  expect(gameResponse.status()).toBe(201);
  const game = await gameResponse.json() as { gameId: string; gameSlug: string; ruleIds: string[] };
  const target = game.ruleIds[0];
  const statement = '先檢查 Town Hall 的位置。';
  const submission = await page.request.post('/api/submissions', { data: {
    gameId: game.gameId, idempotencyKey: crypto.randomUUID(),
    rules: [{ statement, ruleLinks: [{ start: statement.indexOf('Town Hall'), text: 'Town Hall', targetRuleId: target }] }],
  } });
  expect(submission.status()).toBe(201);
  const { ruleIds: [source] } = await submission.json() as { ruleIds: string[] };
  const initialUrl = `/games/${game.gameSlug}#rule-${source}`;
  await page.goto(initialUrl);
  const card = page.locator(`[id="rule-${source}"]`);
  const term = card.getByRole('link', { name: 'Town Hall' });
  await expect(term).toBeInViewport();
  // Place the word after the automatic deep-link scroll, as a reader would after scrolling the page.
  await term.evaluate(node => window.scrollBy({ top: node.getBoundingClientRect().top - window.innerHeight * 0.55, behavior: 'instant' }));
  return { card, term, target, initialUrl };
};

const previewOn = (page: Page) => page.getByRole('region', { name: '關聯規則：Town Hall' });
const scrollTop = (element: Locator) => element.evaluate(node => node.scrollTop);

test.use({ serviceWorkers: 'block' });

test.describe('mouse preview', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('hovers to read all sections, wheels inside the card and clicks the source word to jump', { tag: '@ui' }, async ({ page }) => {
    const { card, term, target, initialUrl } = await openLinkedRule(page);
    const preview = previewOn(page);
    await term.hover();
    await expect(preview).toBeVisible();
    await expect(page).toHaveURL(initialUrl);
    await expect(preview.getByText('Town Hall 在這一局不算城市。')).toBeVisible();
    await expect(preview.getByText(mistake)).toBeVisible();
    await expect(preview.getByRole('heading', { name: '補充說明' })).toBeVisible();
    await expect(preview.getByText(lastLine, { exact: false })).toHaveCount(1);
    await expect(preview.getByRole('link', { name: '前往規則' })).toHaveCount(0);
    const body = preview.locator('.related-rule-preview-body');
    const termBox = (await term.boundingBox())!;
    const previewBox = (await preview.boundingBox())!;
    const side = await preview.getAttribute('data-side');
    expect(side === 'above' ? previewBox.y + previewBox.height <= termBox.y : previewBox.y >= termBox.y + termBox.height).toBe(true);
    await body.hover();
    const readingY = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 660);
    await expect.poll(() => scrollTop(body)).toBeGreaterThan(80);
    await page.mouse.wheel(0, 4000);
    await expect.poll(() => body.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThan(2);
    await page.mouse.wheel(0, 400);
    expect(await page.evaluate(() => window.scrollY)).toBe(readingY);
    await page.mouse.move(4, 4);
    await expect(preview).toHaveCount(0);

    await term.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(term).toBeFocused();
    await expect(preview).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(body).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(term).toBeFocused();

    await term.hover();
    await expect(preview).toBeVisible();
    await term.click();
    await expect(page).toHaveURL(new RegExp(`#rule-${target}$`, 'u'));
    await expect(page.locator(`[id="rule-${target}"]`)).toHaveClass('rule-card');
    await page.goBack();
    await expect(page).toHaveURL(initialUrl);
    await expect(card).toHaveClass('rule-card');
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeCloseTo(Math.round(readingY), 0);
  });
});

test.describe('touch preview', () => {
  test.use({ viewport: { width: 373, height: 754 }, hasTouch: true, isMobile: true });

  test('taps to preview and keeps the jump at the bottom right while the text scrolls', { tag: '@ui' }, async ({ page }) => {
    const { term, target, initialUrl } = await openLinkedRule(page);
    const preview = previewOn(page);
    await term.tap();
    await expect(page).toHaveURL(initialUrl);
    await expect(preview).toBeVisible();
    const jump = preview.getByRole('link', { name: '前往規則' });
    await expect(jump).toBeInViewport();
    const { cardBox, jumpBox } = await preview.evaluate(node => ({
      cardBox: node.getBoundingClientRect().toJSON(), jumpBox: node.querySelector('footer a')!.getBoundingClientRect().toJSON(),
    }));
    const termBox = (await term.boundingBox())!;
    expect(cardBox.x).toBeGreaterThanOrEqual(0);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(373);
    expect(jumpBox.x + jumpBox.width).toBeGreaterThan(cardBox.x + cardBox.width - 20);
    expect(jumpBox.y + jumpBox.height).toBeCloseTo(cardBox.y + cardBox.height, -1);
    const tip = await preview.evaluate(node => Number.parseFloat(getComputedStyle(node).getPropertyValue('--rule-preview-tip')));
    expect(cardBox.x + tip).toBeGreaterThanOrEqual(termBox.x);
    expect(cardBox.x + tip).toBeLessThanOrEqual(termBox.x + termBox.width);

    const body = preview.locator('.related-rule-preview-body');
    const bodyBox = (await body.boundingBox())!;
    const originalY = await page.evaluate(() => window.scrollY);
    const touch = await page.context().newCDPSession(page);
    await body.evaluate(node => {
      node.addEventListener('scrollend', () => node.setAttribute('data-scroll-ended', ''), { once: true });
    });
    const point = { x: bodyBox.x + bodyBox.width / 2, y: bodyBox.y + bodyBox.height - 16 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    for (const distance of [40, 85, 130]) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y - distance }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => scrollTop(body)).toBeGreaterThan(60);
    await expect(body).toHaveAttribute('data-scroll-ended', '');
    expect(await page.evaluate(() => window.scrollY)).toBe(originalY);
    expect((await jump.boundingBox())!.y).toBeCloseTo(jumpBox.y);
    await term.tap();
    await expect(preview).toHaveCount(0);
    await term.tap();
    await expect(preview).toBeVisible();
    await page.touchscreen.tap(3, 150);
    await expect(preview).toHaveCount(0);
    await term.tap();
    await expect(preview).toBeVisible();
    await jump.tap();
    await expect(page).toHaveURL(new RegExp(`#rule-${target}$`, 'u'));
    await expect(page.locator(`[id="rule-${target}"]`)).toHaveClass('rule-card');
  });
});
