import { expect, test, type Locator, type Page } from '@playwright/test';
import type { GameDetail, SubmissionInput } from '../../src/shared/types';

const source = '先檢查 Town Hall 的位置。';
const target = 'Town Hall 在這一局不算城市。';
const link = { start: source.indexOf('Town Hall'), text: 'Town Hall' };

const createGame = async (page: Page) => {
  const response = await page.request.post('/api/submissions', { data: {
    newGame: { displayName: `規則關聯 ${crypto.randomUUID()}` }, idempotencyKey: crypto.randomUUID(), rules: [{ statement: target }],
  } });
  expect(response.status()).toBe(201);
  return await response.json() as { gameId: string; gameSlug: string; ruleIds: string[] };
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
      await activate(page.getByRole('textbox', { name: '補充說明' }));
      await expect(action).toContainText('?');
      const actionBox = (await action.boundingBox())!;
      expect(actionBox.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect((await field.boundingBox())!.width).toBe(box.width);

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
      await activate(drawer.getByRole('button', { name: '關閉', exact: true }));
      await expect(page.locator('.existing-rules-layer')).toHaveCount(0);
      await expect(action).toHaveAccessibleName('第 1 條的關聯規則，已建立 1 條');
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
      await activate(renderedLink);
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
