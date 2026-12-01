import { expect, test, type Locator } from '@playwright/test';
import type { UncertainRule } from '../../src/shared/types';

for (const mobile of [true, false]) {
  const device = mobile ? 'mobile' : 'desktop';
  const options = { hasTouch: mobile, isMobile: mobile, viewport: { width: mobile ? 373 : 1280, height: 754 } };
  const activate = (control: Locator) => mobile ? control.tap() : control.click();

  test.describe(`${device} rule poll`, () => {
    test.use(options);

    test('opens a single shared poll and lets a member vote on an editor’s option', { tag: '@ui' }, async ({ page, browser, baseURL }) => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
      const record = await page.request.post('/api/uncertain-rules', { data: {
        newGame: { displayName: `投票測試 ${crypto.randomUUID().slice(0, 8)}` },
        rules: [{ question: '同分時怎麼領獎？', tableRuling: '平分獎勵' }],
      } });
      expect(record.status()).toBe(201);
      const { gameSlug, uncertainRules: [rule] } = await record.json() as { gameSlug: string; uncertainRules: UncertainRule[] };
      const api = `/api/uncertain-rules/${rule.id}/poll`;
      const href = `/questions/${rule.id}`;
      const reads: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'GET' && new URL(request.url()).pathname === api) reads.push(request.url());
      });
      await page.goto(`/games/${gameSlug}`);
      await activate(page.getByRole('button', { name: '切換到不確定的桌遊規則' }));
      await expect(page.getByText('同分時怎麼領獎？')).toBeVisible();
      expect(reads).toHaveLength(0);

      const memberContext = await browser.newContext({ ...options, baseURL });
      const editorContext = await browser.newContext({ ...options, baseURL });
      try {
        const member = await memberContext.newPage();
        await member.goto(href);
        await expect(member.getByRole('link', { name: '登入參與玩法投票' })).toHaveAttribute('href', `/login?returnTo=${encodeURIComponent(href)}`);
        await memberContext.addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
        expect((await member.request.get(api)).status()).toBe(404);

        await activate(page.getByRole('button', { name: '玩法投票', exact: true }));
        await expect(page.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' })).toBeVisible();
        expect(reads).toHaveLength(1);
        await activate(page.getByRole('button', { name: '開放會員試投' }));
        await activate(page.getByRole('button', { name: '複製試投連結' }));
        await expect(page.getByText('已複製試投連結')).toBeVisible();
        const sharedLink = await page.evaluate(() => navigator.clipboard.readText());
        expect(sharedLink).toBe(new URL(href, baseURL).href);

        await editorContext.addCookies([{ name: 'wbr_session', value: 'core-poll-editor-session', url: baseURL! }]);
        const editor = await editorContext.newPage();
        await editor.goto(sharedLink);
        await activate(editor.getByRole('button', { name: '新增玩法' }));
        const field = editor.getByRole('textbox', { name: '玩法' });
        await expect(field).toBeFocused();
        await editor.keyboard.insertText('待替換的草稿');
        await editor.route(`**${api}/options`, (route) => route.abort(), { times: 1 });
        await activate(editor.getByRole('button', { name: '儲存玩法' }));
        await expect(editor.getByRole('alert')).toHaveText('玩法儲存失敗，請再試一次。');
        await expect(field).toHaveValue('待替換的草稿');
        await activate(field);
        await editor.keyboard.insertText('各拿一分');
        await expect(field).toHaveValue('各拿一分');
        await activate(editor.getByRole('button', { name: '儲存玩法' }));
        await expect(editor.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' })).toBeVisible();

        await member.reload();
        await expect(member.getByRole('heading', { name: '同分時怎麼領獎？' })).toBeVisible();
        await expect(member.getByRole('button', { name: '新增玩法' })).toHaveCount(0);
        const denied = await member.request.post(`${api}/options`, { data: { id: crypto.randomUUID(), statement: '不可新增' } });
        expect(denied.status()).toBe(403);
        await activate(member.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' }));
        await expect(member.getByRole('button', { name: '撤回投票：平分獎勵，1 票' })).toBeVisible();
        await activate(member.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' }));
        await expect(member.getByRole('button', { name: '我傾向這樣玩：平分獎勵，0 票' })).toBeVisible();
        await member.reload();
        await activate(member.getByRole('button', { name: '撤回投票：各拿一分，1 票' }));
        await expect(member.getByRole('button', { name: '我傾向這樣玩：各拿一分，0 票' })).toBeVisible();

        await activate(page.getByRole('button', { name: '關閉會員試投' }));
        await expect(page.getByRole('button', { name: '開放會員試投' })).toBeVisible();
        await member.reload();
        await expect(member.getByRole('alert')).toHaveText('找不到這題，或這題尚未開放給你。');
      } finally {
        await memberContext.close();
        await editorContext.close();
      }
    });
  });
}
