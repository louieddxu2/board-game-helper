import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SubmissionInput } from '../../src/shared/types';

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 754 } });

const createGame = async (page: Page, name: string, rules: SubmissionInput['rules']) => {
  const displayName = `${name} ${crypto.randomUUID().slice(0, 8)}`;
  const response = await page.request.post('/api/submissions', { data: {
    newGame: { displayName }, idempotencyKey: crypto.randomUUID(), rules,
  } });
  expect(response.status()).toBe(201);
  const { gameId, gameSlug } = await response.json() as { gameId: string; gameSlug: string };
  return { gameId, gameSlug, displayName };
};

for (const mobile of [true, false]) {
  test.describe(mobile ? 'mobile record controls' : 'desktop record controls', () => {
    test.use({ viewport: { width: mobile ? 373 : 1280, height: 754 }, isMobile: mobile, hasTouch: mobile });
    const activate = (control: Locator) => mobile ? control.tap() : control.click();

    test('dismisses the resource list from its own backdrop and preserves it under other dialogs', { tag: '@ui' }, async ({ page }) => {
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const game = await createGame(page, '資源清單', [{ statement: '開始時每人抽一張。' }]);
      const url = 'https://example.com/rules';
      expect((await page.request.post(`/api/games/${game.gameId}/external-resources`, { data: {
        name: '官方規則', category: 'teaching', url,
      } })).status()).toBe(201);
      await page.goto(`/games/${game.gameSlug}`);
      const gameUrl = page.url();
      const open = page.getByRole('button', { name: /^外部資源/ });
      const list = page.getByRole('dialog', { name: '外部資源', exact: true });
      const tapBackdrop = () => mobile ? page.touchscreen.tap(5, 5) : page.mouse.click(5, 5);

      await activate(open);
      await activate(list.getByText('官方規則', { exact: true }));
      await expect(list).toBeVisible();
      await tapBackdrop();
      await expect(list).toHaveCount(0);
      await expect(page).toHaveURL(gameUrl);

      await activate(open);
      await activate(list.getByRole('button', { name: '關閉外部資源' }));
      await expect(list).toHaveCount(0);
      await activate(open);
      await activate(list.getByRole('button', { name: '關閉', exact: true }));
      await expect(list).toHaveCount(0);
      await activate(open);
      await page.goBack();
      await expect(list).toHaveCount(0);
      await expect(page).toHaveURL(gameUrl);

      await activate(open);
      await activate(list.getByRole('button', { name: '新增', exact: true }));
      const add = page.getByRole('dialog', { name: '新增外部資源' });
      await expect(add.getByRole('textbox', { name: '名稱' })).toBeFocused();
      await tapBackdrop();
      await expect(add).toBeVisible();
      await page.goBack();
      await expect(add).toHaveCount(0);
      await expect(list).toBeVisible();

      const external = list.getByRole('button', { name: url });
      await expect(external).toHaveCSS('text-decoration-style', 'solid');
      await activate(external);
      const confirm = page.getByRole('alertdialog', { name: '即將離開本站' });
      await expect(confirm).toBeVisible();
      await tapBackdrop();
      await expect(confirm).toHaveCount(0);
      await expect(list).toBeVisible();
      await tapBackdrop();
      await expect(list).toHaveCount(0);
    });

    test('recovers the unfinished question and saves both questions while skipping an unused row', { tag: '@ui' }, async ({ page }) => {
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const game = await createGame(page, '不確定練習', [{ statement: '開始時每人抽一張。' }]);
      await page.addInitScript(() => localStorage.setItem('site_mode', 'uncertain'));
      const recordUrl = `/add?game=${encodeURIComponent(game.gameSlug)}`;
      await page.goto(recordUrl);
      await expect(page.getByRole('heading', { name: '記錄不確定的規則' })).toBeVisible();
      await expect(page.getByLabel('遊戲名稱', { exact: true })).toHaveValue(game.displayName);
      const question = page.getByRole('textbox', { name: /不確定的問題/ });
      const add = page.getByRole('button', { name: '＋新增一題' });
      await activate(question);
      await page.keyboard.insertText('怎麼補牌？');
      await activate(add);
      await expect(question).toBeFocused();
      const tableRuling = page.getByRole('textbox', { name: '我傾向這樣玩' });
      await activate(tableRuling);
      await page.keyboard.insertText('同分就平分獎勵');
      await activate(add);
      await expect(question).toBeFocused();

      const saves: unknown[] = [];
      page.on('request', request => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/uncertain-rules') saves.push(request.postDataJSON());
      });
      await activate(page.getByRole('button', { name: '儲存 1 題' }));
      await expect(page).toHaveURL(/\/add\?game=/u);
      await expect(page.getByRole('alert')).toHaveText('第 2 題還沒填問題');
      await expect(tableRuling).toHaveValue('同分就平分獎勵');
      await expect(question).toBeFocused();
      expect(saves).toHaveLength(0);
      await page.keyboard.insertText('同分怎麼算？');
      await expect(page.getByRole('alert')).toHaveCount(0);
      const saved = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/uncertain-rules');
      await activate(page.getByRole('button', { name: '儲存 2 題' }));
      const response = await saved;
      expect(response.status()).toBe(201);
      expect((await response.json()).uncertainRules).toEqual([
        expect.objectContaining({ question: '怎麼補牌？' }),
        expect.objectContaining({ question: '同分怎麼算？', tableRuling: '同分就平分獎勵' }),
      ]);
      expect(saves).toHaveLength(1);
      await expect(page).toHaveURL(`/games/${encodeURIComponent(game.gameSlug)}`);
      await expect(page.getByText('我傾向這樣玩：同分就平分獎勵')).toBeVisible();

      const savedQuestion = page.locator('.uncertain-rule-item').filter({ hasText: '同分怎麼算？' });
      await activate(savedQuestion.getByRole('button', { name: '編輯' }));
      const editor = page.getByRole('dialog', { name: '編輯不確定的規則' });
      await expect(editor.getByRole('textbox', { name: /不確定的問題/ })).toBeFocused();
      const savedPreference = editor.getByRole('textbox', { name: '我傾向這樣玩' });
      await expect(savedPreference).toHaveValue('同分就平分獎勵');
      await activate(savedPreference);
      await page.keyboard.insertText('各');
      await expect(savedPreference).toHaveValue('各');
      await activate(editor.getByRole('button', { name: '取消' }));
    });

    test('reopens a clean comparison and shows an unfiltered one-rule game after switching', { tag: '@ui' }, async ({ page }) => {
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const publicTag = await page.request.post('/api/admin/tags', { data: { name: '魔法計分', isPublic: true } });
      expect(publicTag.ok()).toBe(true);
      const first = await createGame(page, '比較甲', [
        { statement: '魔法牌可以計分', newTagNames: ['魔法計分'] },
        ...Array.from({ length: 8 }, (_, index) => ({ statement: `一般規則 ${index}` })),
      ]);
      const second = await createGame(page, '比較乙', [{ statement: '乙的唯一規則', newTagNames: ['魔法計分'] }]);
      await page.goto(`/add?game=${encodeURIComponent(first.gameSlug)}`);
      const open = page.getByRole('button', { name: '對照既有規則 9' });
      const panel = page.getByRole('dialog', { name: /既有 9 條規則/ });
      const search = panel.getByRole('searchbox');
      const tag = panel.getByRole('button', { name: /^#魔法計分/ });
      const narrow = async () => {
        await activate(tag);
        await expect(tag).toHaveAttribute('aria-pressed', 'true');
        await activate(search);
        await expect(search).toBeFocused();
        await page.keyboard.insertText('魔法牌');
        await expect(panel.locator('.existing-rule')).toHaveCount(1);
      };
      const close = async () => {
        await activate(panel.getByRole('button', { name: '關閉', exact: true }));
        await expect(page.locator('.existing-rules-layer')).toHaveCount(0);
      };
      await activate(open);
      await narrow();
      await close();
      await activate(open);
      await expect(search).toHaveValue('');
      await expect(tag).toHaveAttribute('aria-pressed', 'false');
      await expect(panel.locator('.existing-rule')).toHaveCount(9);
      await narrow();
      await close();

      await activate(page.getByRole('button', { name: '重新選擇' }));
      const gameSearch = page.getByRole('combobox', { name: '搜尋遊戲名稱' });
      await activate(gameSearch);
      await page.keyboard.press('Control+A');
      await page.keyboard.insertText(second.displayName);
      await activate(page.getByRole('option', { name: second.displayName }));
      await activate(page.getByRole('button', { name: '對照既有規則 1' }));
      const secondPanel = page.getByRole('dialog', { name: /既有 1 條規則/ });
      await expect(secondPanel.getByRole('searchbox')).toHaveCount(0);
      await expect(secondPanel.getByRole('button', { name: /^#魔法計分/ })).toHaveAttribute('aria-pressed', 'false');
      await expect(secondPanel.getByRole('button', { name: /乙的唯一規則/ })).toBeVisible();
    });
  });
}

for (const { platform, shortcut, keys } of [
  { platform: 'Win32', shortcut: 'Ctrl+K', keys: 'Control+k' },
  { platform: 'MacIntel', shortcut: '⌘K', keys: 'Meta+k' },
]) {
  test(`${platform} search displays the shortcut that opens the dialog`, { tag: '@ui' }, async ({ page }) => {
    if (process.platform !== 'win32' || platform !== 'Win32') {
      await page.addInitScript(platformName => Object.defineProperty(navigator, 'platform', { get: () => platformName }), platform);
    }
    await page.goto('/');
    await page.getByRole('navigation', { name: '主要導覽', exact: true }).getByRole('button', { name: '搜尋' }).click();
    const dialog = page.getByRole('dialog', { name: /搜尋遊戲/ });
    await expect(dialog.getByRole('heading')).toHaveText(`搜尋遊戲 ${shortcut}`);
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await page.keyboard.insertText('魔');
    await expect(dialog.getByRole('combobox')).toHaveValue('魔');
    await dialog.getByRole('button', { name: '關閉搜尋' }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press(keys);
    await expect(dialog.getByRole('heading')).toHaveText(`搜尋遊戲 ${shortcut}`);
    await expect(dialog.getByRole('combobox')).toBeFocused();
  });
}
