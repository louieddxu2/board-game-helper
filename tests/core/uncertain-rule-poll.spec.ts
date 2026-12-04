import { expect, test, type Locator } from '@playwright/test';
import type { UncertainRule } from '../../src/shared/types';

for (const mobile of [true, false]) {
  const device = mobile ? 'mobile' : 'desktop';
  const options = { hasTouch: mobile, isMobile: mobile, viewport: { width: mobile ? 373 : 1280, height: 754 } };
  const activate = (control: Locator) => mobile ? control.tap() : control.click();

  test.describe(`${device} rule poll`, () => {
    test.use(options);

    test('votes on an expanded private question and denies an unrelated member', { tag: '@ui' }, async ({ page, browser, baseURL }) => {
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const record = await page.request.post('/api/uncertain-rules', { data: {
        newGame: { displayName: `投票測試 ${crypto.randomUUID().slice(0, 8)}` },
        rules: [{ question: '同分時怎麼領獎？', tableRuling: '平分獎勵' }],
      } });
      expect(record.status()).toBe(201);
      const { gameSlug, uncertainRules: [rule] } = await record.json() as { gameSlug: string; uncertainRules: UncertainRule[] };
      const api = `/api/uncertain-rules/${rule.id}/poll`;
      const reads: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'GET' && new URL(request.url()).pathname === api) reads.push(request.url());
      });
      await page.goto(`/games/${gameSlug}`);
      await activate(page.getByRole('button', { name: '顯示', exact: true }));
      await activate(page.getByRole('menuitemradio', { name: '不確定的桌遊規則' }));
      await expect(page.getByText('同分時怎麼領獎？')).toBeVisible();
      expect(reads).toHaveLength(0);

      const memberContext = await browser.newContext({ ...options, baseURL });
      try {
        expect((await memberContext.request.get(api)).status()).toBe(401);
        await memberContext.addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
        expect((await memberContext.request.get(api)).status()).toBe(404);

        await activate(page.getByRole('button', { name: '玩法投票', exact: true }));
        await expect(page.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' })).toBeVisible();
        expect(reads).toHaveLength(1);
        await activate(page.getByRole('button', { name: '新增玩法' }));
        const field = page.getByRole('textbox', { name: '玩法' });
        await expect(field).toBeFocused();
        await page.keyboard.insertText('待替換的草稿');
        await page.route(`**${api}/options`, (route) => route.abort(), { times: 1 });
        await activate(page.getByRole('button', { name: '儲存玩法' }));
        await expect(page.getByRole('alert')).toHaveText('玩法儲存失敗，請再試一次。');
        await expect(field).toHaveValue('待替換的草稿');
        await activate(field);
        await page.keyboard.insertText('各拿一分');
        await expect(field).toHaveValue('各拿一分');
        await activate(page.getByRole('button', { name: '儲存玩法' }));
        await expect(page.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' })).toBeVisible();

        expect((await memberContext.request.post(`${api}/options`, { data: { id: crypto.randomUUID(), statement: '不可新增' } })).status()).toBe(404);
        expect((await memberContext.request.put(`${api}/vote`, { data: { previousOptionId: null, optionId: 'original' } })).status()).toBe(404);
        await activate(page.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' }));
        await expect(page.getByRole('button', { name: '撤回投票：平分獎勵，1 票' })).toBeVisible();
        await activate(page.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' }));
        await expect(page.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' })).toBeVisible();
        expect(reads).toHaveLength(1);
        await page.reload();
        await activate(page.getByRole('button', { name: '玩法投票', exact: true }));
        await activate(page.getByRole('button', { name: '撤回投票：各拿一分，1 票' }));
        await expect(page.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' })).toBeVisible();
      } finally {
        await memberContext.close();
      }
    });
  });
}
