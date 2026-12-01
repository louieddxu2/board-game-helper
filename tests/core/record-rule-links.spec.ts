import { expect, test, type Locator, type Page } from '@playwright/test';
import type { GameDetail, SubmissionInput } from '../../src/shared/types';

const source = '先檢查 Town Hall 的位置。';
const target = 'Town Hall 在這一局不算城市。';
const link = { start: source.indexOf('Town Hall'), text: 'Town Hall' };

const createGame = async (page: Page, statements = [target]) => {
  const response = await page.request.post('/api/submissions', { data: {
    newGame: { displayName: `規則關聯 ${crypto.randomUUID()}` }, idempotencyKey: crypto.randomUUID(), rules: statements.map(statement => ({ statement })),
  } });
  expect(response.status()).toBe(201);
  return await response.json() as { gameId: string; gameSlug: string; ruleIds: string[] };
};

const expectFieldInUpperHalf = async (field: Locator) => {
  await expect.poll(() => field.evaluate(input => {
    const bounds = input.getBoundingClientRect();
    const header = document.querySelector('.site-header')!.getBoundingClientRect();
    const submit = document.querySelector('.sticky-submit')!.getBoundingClientRect();
    const viewport = window.visualViewport!;
    const top = Math.max(header.bottom, viewport.offsetTop);
    const bottom = Math.min(submit.top, viewport.offsetTop + viewport.height);
    return bounds.top >= top && bounds.bottom <= bottom && (bounds.top + bounds.bottom) / 2 <= (top + bottom) / 2;
  })).toBe(true);
};

for (const mobile of [true, false]) {
  test.describe(mobile ? 'mobile rule links' : 'desktop rule links', () => {
    test.use({ serviceWorkers: 'block', viewport: { width: mobile ? 373 : 1280, height: 844 }, isMobile: mobile, hasTouch: mobile });

    test('suggests after leaving the field and establishes a link only on the explicit action', mobile ? {} : { tag: '@ui' }, async ({ page }) => {
      const activate = (control: Locator) => mobile ? control.tap() : control.click();
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const game = await createGame(page);
      await page.goto(`/add?game=${encodeURIComponent(game.gameSlug)}`);
      await expect(page.getByRole('button', { name: '對照既有規則 1' })).toBeVisible();
      const field = page.getByRole('textbox', { name: '正確規則 *' });
      await activate(field);
      await expect(field).toBeFocused();
      await page.keyboard.insertText(source);
      const action = page.getByRole('button', { name: /第 1 條的關聯規則/ });
      await expect(action).toHaveCount(0);
      const box = (await field.boundingBox())!;
      const details = page.getByRole('textbox', { name: '補充說明' });
      await activate(details);
      await expect(action).toContainText('?');
      const inlinePreview = page.locator('.rule-statement-preview');
      await expect(inlinePreview).toHaveCount(0);
      const actionBox = (await action.boundingBox())!;
      const numberRail = (await page.locator('.rule-input-rail').boundingBox())!;
      const label = (await action.locator('span').boundingBox())!;
      const indicator = (await action.locator('b').boundingBox())!;
      expect(actionBox.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(actionBox.width).toBeLessThanOrEqual(26);
      expect(indicator.y).toBeGreaterThanOrEqual(label.y + label.height);
      await expect(action.locator('span')).toHaveCSS('font-size', '13px');
      expect(actionBox.x + actionBox.width / 2 - (box.x + box.width)).toBeCloseTo(box.x - (numberRail.x + numberRail.width / 2));
      expect((await field.boundingBox())!.width).toBe(box.width);
      expect((await details.boundingBox())!.width).toBe(box.width);

      await activate(action);
      const drawer = page.getByRole('dialog', { name: '加入關聯規則' });
      const word = drawer.getByRole('button', { name: /^1 Town Hall/ });
      await expect(word).toHaveAttribute('aria-pressed', 'true');
      await expect(word.locator('span')).toHaveCSS('text-decoration-style', 'wavy');
      await expect(word.locator('small')).toHaveCSS('height', '12px');
      await expect(drawer.getByText(target)).toBeVisible();
      await activate(drawer.getByRole('button', { name: '關閉', exact: true }));
      await expect(page.locator('.existing-rules-layer')).toHaveCount(0);
      await expect(action).toContainText('?');

      await activate(action);
      await activate(drawer.getByRole('button', { name: '建立', exact: true }));
      await expect(word).toHaveAccessibleName('1 Town Hall，已建立連結');
      await expect(word.locator('span')).toHaveCSS('text-decoration-style', 'wavy');
      await activate(drawer.getByRole('button', { name: '關閉', exact: true }));
      await expect(page.locator('.existing-rules-layer')).toHaveCount(0);
      await expect(action).toHaveAccessibleName('第 1 條的關聯規則，已建立 1 條');
      await expect(inlinePreview.locator('span')).toHaveText('Town Hall');
      await expect(inlinePreview.locator('span')).toHaveCSS('text-decoration-style', 'wavy');
      await expect(field).toHaveValue(source);
      if (!mobile) {
        await activate(page.getByRole('button', { name: '＋新增一條規則' }));
        await expect(page.getByRole('button', { name: source, exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /第 2 條的關聯規則/ })).toHaveCount(0);
        await activate(action);
        await expect(drawer.getByRole('heading', { name: '第 1 條草稿' })).toBeVisible();
        await activate(drawer.getByRole('button', { name: '已建立，移除連結' }));
        await activate(drawer.getByRole('button', { name: '關閉', exact: true }));
        await expect(page.locator('.existing-rules-layer')).toHaveCount(0);
        await expect(action).toContainText('?');
        return;
      }

      await expect(page.getByRole('status', { name: '草稿儲存狀態' })).toContainText('草稿已儲存於');
      await page.reload();
      await expect(field).toHaveValue(source);
      await expect(inlinePreview.locator('span')).toHaveText('Town Hall');
      await expect(action).toHaveAccessibleName('第 1 條的關聯規則，已建立 1 條');

      const foreign = await createGame(page);
      const request: SubmissionInput = {
        idempotencyKey: crypto.randomUUID(), gameId: game.gameId,
        rules: [{ statement: source, ruleLinks: [{ ...link, targetRuleId: foreign.ruleIds[0] }] }],
      };
      const rejected = await page.request.post('/api/submissions', { data: request });
      expect(rejected.status()).toBe(409);
      expect((await rejected.json()).error).toBe('invalid_rule_link_target');
      const invalidOffset = await page.request.post('/api/submissions', { data: {
        ...request, rules: [{ statement: source, ruleLinks: [{ ...link, start: 0, targetRuleId: game.ruleIds[0] }] }],
      } });
      expect(invalidOffset.status()).toBe(400);

      const posted = page.waitForResponse(response => response.url().endsWith('/api/submissions') && response.request().method() === 'POST');
      await activate(page.getByRole('button', { name: '送出 1 條規則' }));
      const response = await posted;
      expect(response.status()).toBe(201);
      const submitted = await response.json() as { ruleIds: string[] };
      const retry = await page.request.post('/api/submissions', { data: response.request().postDataJSON() });
      expect(retry.ok()).toBeTruthy();
      expect((await retry.json()).reused).toBe(true);
      const gameResponse = await page.request.get(`/api/games/${game.gameSlug}`);
      const detail = (await gameResponse.json()).game as GameDetail;
      expect(detail.rules.filter(rule => rule.statement === source)).toHaveLength(1);
      expect(detail.rules.find(rule => rule.id === submitted.ruleIds[0])?.ruleLinks).toEqual([{ ...link, targetRuleId: game.ruleIds[0] }]);

      const sourceCard = page.locator(`[id="rule-${submitted.ruleIds[0]}"]`);
      const renderedLink = sourceCard.getByRole('link', { name: 'Town Hall' });
      await expect(renderedLink).toBeVisible();
      await expect(renderedLink).toHaveCSS('text-decoration-style', 'wavy');
      await activate(renderedLink);
      await page.getByRole('region', { name: '關聯規則：Town Hall' }).getByRole('link', { name: '前往規則' }).tap();
      await expect(page).toHaveURL(new RegExp(`#rule-${game.ruleIds[0]}$`, 'u'));
      await expect(page.locator(`[id="rule-${game.ruleIds[0]}"]`)).toHaveClass('rule-card');

      const sourceUrl = `/api/rules/${submitted.ruleIds[0]}`;
      expect((await (await page.request.get(sourceUrl)).json()).rule.ruleLinks)
        .toEqual([{ ...link, targetRuleId: game.ruleIds[0] }]);
      expect((await page.request.post(`/api/rules/${game.ruleIds[0]}/hide`, { data: {} })).ok()).toBe(true);
      expect((await (await page.request.get(sourceUrl)).json()).rule.ruleLinks).toBeUndefined();
    });
  });
}

test.describe('mobile record editor', () => {
  test.use({ serviceWorkers: 'block', viewport: { width: 373, height: 667 }, isMobile: true, hasTouch: true });

  test('shows all matching statements together and links each marked term independently', { tag: '@ui' }, async ({ page }) => {
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const sailingRules = ['航海許可在港口取得。', '換發航海許可時記得繳費。'];
    const game = await createGame(page, [target, ...sailingRules]);
    await page.goto(`/add?game=${encodeURIComponent(game.gameSlug)}`);
    await expect(page.getByRole('button', { name: '對照既有規則 3' })).toBeVisible();
    await page.getByRole('textbox', { name: '正確規則 *' }).tap();
    await page.keyboard.insertText('Town Hall 有特例。航海許可可以延後檢查。');
    await page.getByRole('textbox', { name: '補充說明' }).tap();
    const action = page.getByRole('button', { name: /第 1 條的關聯規則/ });
    await action.tap();
    const drawer = page.getByRole('dialog', { name: '加入關聯規則' });
    for (const statement of [target, ...sailingRules]) {
      await expect(drawer.getByText(statement)).toBeVisible();
    }
    const townWord = drawer.getByRole('button', { name: '1 Town Hall' });
    const sailingWord = drawer.getByRole('button', { name: '2 航海許可' });
    await sailingWord.tap();
    await expect(sailingWord).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.getByText(target)).toBeVisible();
    for (const statement of [target, sailingRules[1]]) {
      const row = drawer.getByRole('listitem').filter({ hasText: statement });
      await row.getByRole('button', { name: '建立', exact: true }).tap();
      await expect(row.getByRole('button', { name: '已建立，移除連結' })).toBeVisible();
    }
    const oldTarget = drawer.getByRole('listitem').filter({ hasText: sailingRules[1] });
    const newTarget = drawer.getByRole('listitem').filter({ hasText: sailingRules[0] });
    await newTarget.getByRole('button', { name: '改連到這條', exact: true }).tap();
    await expect(newTarget.getByRole('button', { name: '已建立，移除連結' })).toHaveAttribute('aria-pressed', 'true');
    await expect(oldTarget.getByRole('button', { name: '改連到這條', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(drawer.getByRole('button', { name: '已建立，移除連結' })).toHaveCount(2);
    await expect(newTarget).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath('replaced-link.png') });
    await expect(drawer.locator('.rule-link-groups')).toHaveJSProperty('scrollWidth', await drawer.locator('.rule-link-groups').evaluate(el => el.clientWidth));
    await expect(townWord).toHaveAccessibleName('1 Town Hall，已建立連結');
    await expect(sailingWord).toHaveAccessibleName('2 航海許可，已建立連結');
    await drawer.getByRole('button', { name: '關閉', exact: true }).tap();
    await expect(action).toHaveAccessibleName('第 1 條的關聯規則，已建立 2 條');
    const field = page.getByRole('textbox', { name: '正確規則 *' });
    await expect(page.locator('.rule-statement-preview span')).toHaveText(['Town Hall', '航海許可']);
    await field.tap();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText('\n續寫規則測試。'.repeat(10));
    await expect.poll(() => field.evaluate(element => {
      const field = element as HTMLTextAreaElement;
      const preview = field.parentElement!.querySelector<HTMLElement>('.rule-statement-preview-text')!;
      return field.scrollTop > 0 && new DOMMatrix(getComputedStyle(preview).transform).f === -field.scrollTop;
    })).toBe(true);
    await expect(page.locator('.rule-statement-preview span')).toHaveText(['Town Hall', '航海許可']);
  });

  test('keeps the rule preview fixed while candidates scroll and gives long rule text its own scroll', { tag: '@ui' }, async ({ page }) => {
    await page.setViewportSize({ width: 373, height: 540 });
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const game = await createGame(page, [target, 'Town Hall 計分時使用。', 'Town Hall 不能被拆除。',
      '航海許可在港口取得。', '換發航海許可時記得繳費。', '失去航海許可需要重新申請。']);
    await page.goto(`/add?game=${encodeURIComponent(game.gameSlug)}`);
    await expect(page.getByRole('button', { name: '對照既有規則 6' })).toBeVisible();
    await page.getByRole('textbox', { name: '正確規則 *' }).tap();
    await page.keyboard.insertText('Town Hall 有特例。航海許可可以延後檢查。\n' + '每回合結束前再次確認牌堆以及棄牌。\n'.repeat(18));
    await page.getByRole('textbox', { name: '補充說明' }).tap();
    await page.getByRole('button', { name: /第 1 條的關聯規則/ }).tap();
    const drawer = page.getByRole('dialog', { name: '加入關聯規則' });
    await expect(drawer).toBeVisible();
    await drawer.evaluate(panel => Promise.all(panel.getAnimations().map(animation => animation.finished)));
    const header = drawer.getByRole('heading', { name: '加入關聯規則' });
    const preview = drawer.getByRole('region', { name: '第 1 條草稿' });
    const text = preview.locator('p');
    const groups = drawer.locator('.rule-link-groups');
    const headerTop = (await header.boundingBox())!.y;
    const previewTop = (await preview.boundingBox())!.y;
    const scrollTop = (region: Locator) => region.evaluate(element => element.scrollTop);
    const touch = await page.context().newCDPSession(page);
    const swipeUp = async (region: Locator) => {
      const box = (await region.boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height - 12 };
      await region.evaluate(element => {
        element.addEventListener('scrollend', () => element.setAttribute('data-scroll-ended', ''), { once: true });
      });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      for (const distance of [35, 70, 100]) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y - distance }] });
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(region).toHaveAttribute('data-scroll-ended', '');
    };

    await swipeUp(groups);
    await expect.poll(() => scrollTop(groups)).toBeGreaterThan(25);
    expect(await scrollTop(text)).toBe(0);
    expect((await header.boundingBox())!.y).toBeCloseTo(headerTop);
    expect((await preview.boundingBox())!.y).toBeCloseTo(previewTop);

    await preview.getByRole('button', { name: '1 Town Hall' }).tap();
    await expect.poll(() => scrollTop(groups)).toBe(0);
    await swipeUp(text);
    await expect.poll(() => scrollTop(text)).toBeGreaterThan(25);
    expect(await scrollTop(groups)).toBe(0);
    expect((await preview.boundingBox())!.y).toBeCloseTo(previewTop);
  });

  test('brings the second expanded rule field below the mobile header and into the upper half', { tag: '@ui' }, async ({ page }) => {
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const game = await createGame(page);
    await page.goto(`/add?game=${encodeURIComponent(game.gameSlug)}`);
    await expect(page.getByRole('button', { name: '對照既有規則 1' })).toBeVisible();
    const field = page.getByRole('textbox', { name: '正確規則 *' });
    const add = page.getByRole('button', { name: '＋新增一條規則' });
    await field.tap();
    await page.keyboard.insertText('第一條測試規則。');
    await add.tap();
    await expect(field).toBeFocused();
    await page.keyboard.insertText('第二條測試規則。');
    await page.getByRole('button', { name: '第一條測試規則。' }).tap();
    const second = page.getByRole('button', { name: '第二條測試規則。' });
    await second.evaluate(button => {
      const footer = document.querySelector('.sticky-submit')!.getBoundingClientRect();
      window.scrollBy({ top: button.getBoundingClientRect().bottom - footer.top + 8, behavior: 'instant' });
    });
    await second.tap();
    await expect(field).toHaveValue('第二條測試規則。');
    await expect(field).toBeFocused();
    await expectFieldInUpperHalf(field);
    await expect.poll(() => field.evaluate(input => {
      const caption = input.closest('.rule-input-statement')!.getBoundingClientRect();
      return caption.top >= document.querySelector('.site-header')!.getBoundingClientRect().bottom;
    })).toBe(true);
  });

  test('realigns focused text fields after the browser shrinks and pans the visual viewport', { tag: '@ui' }, async ({ page }) => {
    await page.setViewportSize({ width: 373, height: 844 });
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const game = await createGame(page);
    await page.goto(`/add?game=${encodeURIComponent(game.gameSlug)}`);
    await expect(page.getByRole('button', { name: '對照既有規則 1' })).toBeVisible();
    const details = page.getByRole('textbox', { name: '補充說明' });
    await details.tap();
    await expect(details).toBeFocused();
    await details.evaluate(field => {
      const viewport = window.visualViewport!;
      Object.defineProperties(viewport, {
        offsetTop: { configurable: true, value: 40 },
        height: { configurable: true, value: 286 },
      });
      window.scrollBy({ top: field.getBoundingClientRect().top - 244, behavior: 'instant' });
      viewport.dispatchEvent(new Event('resize'));
      viewport.dispatchEvent(new Event('scroll'));
    });
    await expectFieldInUpperHalf(details);
    await page.keyboard.insertText('保留原本的輸入與焦點');
    await expect(details).toHaveValue('保留原本的輸入與焦點');

    await page.evaluate(() => {
      Reflect.deleteProperty(window.visualViewport!, 'height');
      Reflect.deleteProperty(window.visualViewport!, 'offsetTop');
    });
    const sourceUrl = page.getByRole('textbox', { name: '資料網址' });
    for (const field of [page.getByRole('combobox', { name: /標籤/ }), sourceUrl]) {
      await field.evaluate(input => {
        const footerTop = document.querySelector('.sticky-submit')!.getBoundingClientRect().top;
        window.scrollBy({ top: input.getBoundingClientRect().bottom - footerTop + 12, behavior: 'instant' });
      });
      await field.tap();
      await expect(field).toBeFocused();
      await expectFieldInUpperHalf(field);
    }

    const scrollBefore = await page.evaluate(() => window.scrollY);
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 365, y: 195 }] });
    for (const y of [245, 295, 345]) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 365, y }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(scrollBefore - 70);
    await expect(sourceUrl).toBeFocused();
    await sourceUrl.tap();
    await expectFieldInUpperHalf(sourceUrl);
  });
});
