import { expect, test } from '@playwright/test';
import type { ContributionsPayload, UncertainRule } from '../../src/shared/types';

test('an ordinary member has separate six-record allowances and can retry and submit for review', async ({ page, browser, baseURL }) => {
  test.skip(process.env.CORE_TEST_ENABLE_UNCERTAIN_SUBMISSIONS !== '1', 'Requires the local Worker with question submissions enabled');

  const editor = await browser.newContext({ baseURL });
  try {
    expect((await editor.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const gameName = `待審核流程 ${crypto.randomUUID().slice(0, 8)}`;
    const setup = await editor.request.post('/api/submissions', { data: {
      newGame: { displayName: gameName }, idempotencyKey: crypto.randomUUID(), rules: [{ statement: '起始規則。' }],
    } });
    expect(setup.status()).toBe(201);
    const { gameId, gameSlug } = await setup.json() as { gameId: string; gameSlug: string };
    await page.context().addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
    const ordinary = await page.request.post('/api/submissions', { data: {
      gameId, idempotencyKey: crypto.randomUUID(),
      rules: Array.from({ length: 6 }, (_, index) => ({ statement: `一般規則 ${index + 1}。` })),
    } });
    expect(ordinary.status()).toBe(201);
    const { quota } = await ordinary.json() as ContributionsPayload;
    expect(quota).toMatchObject({ pendingRules: 6, remainingRules: 0, ruleLimit: 6 });

    const gamePath = `/games/${gameSlug}`;
    const questionPath = '/api/uncertain-rules';
    const questionListPath = `/api/games/${gameId}/uncertain-rules`;
    await page.goto(`/add?game=${gameSlug}`);
    await expect(page.getByText('未審核規則 6 / 6')).toBeVisible();
    await page.getByRole('button', { name: '切換到不確定的桌遊規則' }).click();
    await expect(page.getByText('未審核問題 0 / 6')).toBeVisible();
    const question = page.getByRole('textbox', { name: /不確定的問題/ });
    await question.click();
    await page.keyboard.insertText('同分時怎麼算？');
    await page.getByRole('button', { name: '切換到玩錯的桌遊規則' }).click();
    await expect(page.getByText('未審核規則 6 / 6')).toBeVisible();
    await page.getByRole('button', { name: '切換到不確定的桌遊規則' }).click();
    await expect(question).toHaveValue('同分時怎麼算？');

    let originalKey = '';
    await page.route(`**${questionPath}`, async route => {
      originalKey = route.request().postDataJSON().idempotencyKey;
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    const send = page.getByRole('button', { name: '送出 1 題' });
    await send.click();
    await expect(page.getByText('暫時無法送出，已保留在此裝置待重試。')).toBeVisible();
    const replay = page.waitForResponse(response => new URL(response.url()).pathname === questionPath && response.request().method() === 'POST');
    await send.click();
    const result = await replay;
    expect(result.status()).toBe(200);
    expect(result.request().postDataJSON().idempotencyKey).toBe(originalKey);
    const { uncertainRules: [saved] } = await result.json() as { uncertainRules: UncertainRule[] };
    expect(saved.reviewStatus).toBe('pending');
    await expect(page).toHaveURL(gamePath);
    await expect(page.getByText('同分時怎麼算？')).toBeVisible();

    const add = (count: number) => page.request.post(questionPath, { data: {
      gameId, idempotencyKey: crypto.randomUUID(),
      rules: Array.from({ length: count }, (_, index) => ({ question: `後續問題 ${index + 1}` })),
    } });
    expect((await add(5)).status()).toBe(201);
    const full = await add(1);
    expect(full.status()).toBe(409);
    expect(await full.json()).toMatchObject({ error: 'PENDING_RULE_LIMIT_REACHED', quota: { pendingRules: 6, remainingRules: 0 } });

    const editorPage = await editor.newPage();
    await editorPage.goto('/catalog?pending=1');
    await editorPage.getByRole('button', { name: '切換到不確定的桌遊規則' }).click();
    await expect(editorPage.getByText(gameName)).toBeVisible();
    expect((await page.request.get(questionListPath)).ok()).toBe(true);
    await editorPage.goto(gamePath);
    const row = editorPage.locator(`#question-${saved.id}`);
    await row.getByRole('button', { name: '通過審核' }).click();
    await expect(row.getByRole('button', { name: '通過審核' })).toHaveCount(0);
    expect((await add(1)).status()).toBe(201);
    const formal = await page.request.get('/api/account/contributions');
    expect(await formal.json()).toMatchObject({ quota: { pendingRules: 6, remainingRules: 0 } });
  } finally {
    await editor.close();
  }
});
