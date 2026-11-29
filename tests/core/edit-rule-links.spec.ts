import { expect, test, type Page } from '@playwright/test';

const original = '確認本回合是否結束。';
const statement = 'Town Hall 有特例。航海許可可以延後檢查。';
const town = 'Town Hall 在這一局不算城市。';
const permits = ['航海許可在港口取得。', '換發航海許可時記得繳費。'];

const submitGame = async (page: Page, statements: string[]) => {
  const response = await page.request.post('/api/submissions', { data: {
    newGame: { displayName: `編輯關聯 ${crypto.randomUUID()}` }, idempotencyKey: crypto.randomUUID(),
    rules: statements.map(text => ({ statement: text })),
  } });
  expect(response.status()).toBe(201);
  return await response.json() as { gameSlug: string; ruleIds: string[] };
};

test.use({ serviceWorkers: 'block' });

test('saves and removes rule links through the editor and validates link spans and targets', async ({ page }) => {
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  const { gameSlug, ruleIds: [id, townId] } = await submitGame(page, [original, town, ...permits]);
  const { ruleIds: [foreign] } = await submitGame(page, [town]);
  const ruleUrl = `/api/rules/${id}`;
  const link = { start: 0, text: 'Town Hall', targetRuleId: townId };
  const edit = (ruleLinks: typeof link[]) => page.request.patch(ruleUrl, { data: { statement, ruleLinks } });
  expect((await edit([{ ...link, start: 1 }])).status()).toBe(400);
  for (const targetRuleId of [id, foreign]) {
    const response = await edit([{ ...link, targetRuleId }]);
    expect(response.status()).toBe(409);
    expect((await response.json()).error).toBe('invalid_rule_link_target');
  }

  await page.goto(`/games/${gameSlug}#rule-${id}`);
  const card = page.locator(`[id="rule-${id}"]`);
  const editButton = card.getByRole('button', { name: '編輯', exact: true });
  const editor = page.getByRole('dialog', { name: '編輯規則' });
  const panel = page.getByRole('dialog', { name: '加入關聯規則' });
  await editButton.click();
  const field = editor.getByRole('textbox', { name: '正確規則' });
  await field.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(`  ${statement}  `);
  await expect(field).toHaveValue(`  ${statement}  `);
  const action = editor.getByRole('button', { name: /^關聯規則/ });
  await expect(action).toHaveCount(0);
  await editor.getByRole('textbox', { name: '補充說明' }).click();
  await expect(action).toHaveAccessibleName('關聯規則，有候選');
  await action.click();
  await expect(panel.getByRole('heading', { name: '目前規則' })).toBeVisible();
  for (const target of [town, ...permits]) await expect(panel.getByText(target)).toBeVisible();
  await panel.getByRole('listitem').filter({ hasText: town }).getByRole('button', { name: '建立', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(action).toBeFocused();
  await expect(action).toHaveAccessibleName('關聯規則，已建立 1 條');
  const inlinePreview = editor.locator('.rule-statement-preview');
  await expect(inlinePreview.locator('span')).toHaveText('Town Hall');
  expect((await (await page.request.get(ruleUrl)).json()).rule.statement).toBe(original);

  const sendEdit = async () => {
    const patched = page.waitForResponse(response => response.url().endsWith(ruleUrl) && response.request().method() === 'PATCH');
    await editor.getByRole('button', { name: '儲存修改' }).click();
    return patched;
  };
  expect((await page.request.post(`/api/rules/${townId}/hide`, { data: {} })).ok()).toBe(true);
  expect((await sendEdit()).status()).toBe(409);
  await expect(page.getByText('有關聯規則已無法連結。請移除該連結後再儲存。')).toBeVisible();
  await expect(action).toHaveAccessibleName('關聯規則，已建立 1 條');
  expect((await page.request.post(`/api/rules/${townId}/restore`, { data: {} })).ok()).toBe(true);
  const save = async () => {
    const response = await sendEdit();
    expect(response.ok()).toBe(true);
    await expect(editor).toHaveCount(0);
    return (await response.json()).rule;
  };
  expect((await save()).ruleLinks).toEqual([link]);
  expect((await (await page.request.get(ruleUrl)).json()).rule.ruleLinks).toEqual([link]);
  await expect(card.getByRole('link', { name: 'Town Hall' })).toBeVisible();

  await editButton.click();
  await expect(action).toHaveAccessibleName('關聯規則，已建立 1 條');
  await action.click();
  await panel.getByRole('button', { name: '已建立，移除連結' }).click();
  await panel.getByRole('button', { name: '關閉', exact: true }).click();
  await expect(inlinePreview).toHaveCount(0);
  expect((await save()).ruleLinks).toBeUndefined();
  expect((await (await page.request.get(ruleUrl)).json()).rule.ruleLinks).toBeUndefined();
});

test.describe('mobile rule editor', () => {
  test.use({ viewport: { width: 373, height: 754 }, isMobile: true, hasTouch: true });

  test('keeps the link opener beside the caption and scrolls focused fields inside the editor', { tag: '@ui' }, async ({ page }) => {
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const { gameSlug, ruleIds: [id] } = await submitGame(page, [statement, town]);
    const nickname = '每週五都會帶好多款桌遊來聚會';
    await page.route(`**/api/rules/${id}/contributor`, route => route.fulfill({ json: {
      contributor: { id: 'test-contributor', nickname, maskedEmail: 't***@example.test', deleted: false },
    } }));
    await page.route('**/api/tags/changes?*', route => route.fulfill({ json: {
      changes: [{ tagId: 'scoring-editor', catalogVersion: 1, deleted: false, tag: { id: 'scoring-editor', slug: 'scoring-editor', name: '計分' } }], throughVersion: 1, hasMore: false,
    } }));
    await page.goto(`/games/${gameSlug}#rule-${id}`);
    await page.locator(`[id="rule-${id}"]`).getByRole('button', { name: '編輯', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: '編輯規則' });
    const titleRow = editor.locator('.modal-heading');
    const contributor = titleRow.getByText(`提交者 · ${nickname}`, { exact: true });
    await expect(contributor).toBeVisible();
    await expect(titleRow.getByRole('button', { name: '關閉編輯視窗' })).toBeInViewport();
    await expect(editor.getByText('t***@example.test')).toHaveCount(0);
    const opener = editor.getByRole('button', { name: '關聯規則，有候選' });
    const caption = editor.locator('label', { hasText: /^正確規則$/ });
    const field = editor.getByRole('textbox', { name: '正確規則' });
    const [actionBox, captionBox, fieldBox] = await Promise.all([opener.boundingBox(), caption.boundingBox(), field.boundingBox()]);
    expect(actionBox!.x).toBeGreaterThan(captionBox!.x + captionBox!.width);
    expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(fieldBox!.y);
    expect(actionBox!.x + actionBox!.width).toBeCloseTo(fieldBox!.x + fieldBox!.width, 0);
    await opener.tap();
    const panel = page.getByRole('dialog', { name: '加入關聯規則' });
    await expect(panel.getByText(town)).toBeVisible();
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(opener).toBeFocused();

    const details = editor.getByRole('textbox', { name: '補充說明' });
    await details.tap();
    await expect(details).toBeFocused();
    const documentScroll = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperties(viewport, { offsetTop: { configurable: true, value: 44 }, height: { configurable: true, value: 320 } });
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect.poll(() => details.evaluate(input => {
      const box = input.getBoundingClientRect();
      const viewport = window.visualViewport!;
      const modal = input.closest('[role="dialog"]')!.getBoundingClientRect();
      return box.top >= modal.top && box.bottom <= modal.bottom && box.top + box.bottom <= 2 * viewport.offsetTop + viewport.height;
    })).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(documentScroll);
    await page.keyboard.insertText('在原視窗內輸入');
    await expect(details).toHaveValue('在原視窗內輸入');
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Reflect.deleteProperty(viewport, 'offsetTop');
      Reflect.deleteProperty(viewport, 'height');
      viewport.dispatchEvent(new Event('resize'));
    });

    const tags = editor.getByRole('combobox', { name: /標籤/ });
    await tags.scrollIntoViewIfNeeded();
    const box = (await tags.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const point = { x: box.x + 25, y: box.y + box.height / 2 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await expect(tags).toHaveAttribute('aria-expanded', 'false');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y - 70 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(tags).toHaveAttribute('aria-expanded', 'false');
    await tags.tap();
    await expect(page.getByRole('option', { name: '#計分' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tags).toHaveAttribute('aria-expanded', 'false');
    await expect(editor).toBeVisible();
  });
});
