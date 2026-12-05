import { expect, test, type Page } from '@playwright/test';
import type { ContributionsPayload, UncertainRule } from '../../src/shared/types';

const enabled = process.env.CORE_TEST_ENABLE_UNCERTAIN_SUBMISSIONS === '1';

const displayButton = (page: Page) => page.getByRole('button', { name: '顯示', exact: true });
const chooseDisplay = async (page: Page, label: string) => {
  await displayButton(page).click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
};

test('ordinary members have no question entry or discovery requests when the feature is off', async ({ page, baseURL }) => {
  test.skip(enabled, 'Requires the default Worker');
  await page.context().addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
  const discovery: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/uncertain-rules')) discovery.push(request.url()); });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '帳號', exact: true }).first()).toBeVisible();
  await expect(displayButton(page)).toHaveCount(0);
  expect(discovery).toHaveLength(0);
  expect((await page.request.get('/api/uncertain-rules/catalog')).status()).toBe(403);
  expect((await page.request.post('/api/uncertain-rules', { data: {} })).status()).toBe(403);
});

test('the admin home can open recent private questions from both display modes', { tag: '@ui' }, async ({ page }) => {
  test.skip(enabled, 'Requires the default Worker with private admin questions');
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  const record = await page.request.post('/api/uncertain-rules', { data: {
    newGame: { displayName: `近期不確定規則 ${crypto.randomUUID().slice(0, 8)}` },
    rules: [{ question: '起始玩家可以先拿獎勵嗎？' }, { question: '補牌前需要棄牌嗎？' }],
  } });
  expect(record.status()).toBe(201);
  const { gameSlug, uncertainRules } = await record.json() as { gameSlug: string; uncertainRules: UncertainRule[] };

  await page.goto('/');
  const recent = page.getByRole('region', { name: '近期新增的不確定規則' }).getByRole('link', { name: /補牌前需要棄牌嗎？/ });
  await expect(recent).toHaveCount(0);
  await chooseDisplay(page, '全部');
  await expect(recent).toBeVisible();
  const added = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
  await expect(recent.locator('time')).toHaveText(`${added.format(uncertainRules[1].createdAt)} 新增 2 題`);
  await chooseDisplay(page, '不確定的桌遊規則');
  await expect(recent).toHaveAttribute('href', `/games/${encodeURIComponent(gameSlug)}#question-${uncertainRules[1].id}`);
  await expect(recent.locator('time')).toHaveText(`${added.format(uncertainRules[1].createdAt)} 新增 2 題`);
  await recent.click();
  await expect(page.getByText('起始玩家可以先拿獎勵嗎？')).toBeVisible();
  await expect(page.getByText('補牌前需要棄牌嗎？')).toBeVisible();
});

test.describe('question-only home on a phone', () => {
  test.use({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });

  test('keeps recently viewed questions above the recent additions and remembers a swipe visit', { tag: '@ui' }, async ({ page }) => {
    test.skip(enabled, 'Requires the default Worker with private admin questions');
    expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    await page.addInitScript(() => localStorage.setItem('home_view_mode', 'explore'));
    const suffix = crypto.randomUUID().slice(0, 8);
    const names = [`第一款 ${suffix}`, `第二款 ${suffix}`, `尚未瀏覽 ${suffix}`];
    for (const name of names) {
      const entry = await page.request.post('/api/uncertain-rules', { data: {
        newGame: { displayName: name }, rules: [{ question: `${name} 如何結算？` }],
      } });
      expect(entry.status()).toBe(201);
      if (name === names[2]) continue;
      const { gameId } = await entry.json() as { gameId: string };
      expect((await page.request.post('/api/submissions', { data: {
        gameId, idempotencyKey: crypto.randomUUID(), rules: [{ statement: `${name} 的已確認規則。` }],
      } })).status()).toBe(201);
      expect((await page.request.post(`/api/games/${gameId}/view`, { data: {} })).ok()).toBe(true);
    }

    await page.goto('/');
    const browsing = page.getByRole('region', { name: '近期常被查閱的遊戲' });
    await expect(browsing.getByText(`${names[1]} 的已確認規則。`, { exact: true })).toBeVisible();
    await expect(browsing.locator('.home-question-card')).toHaveCount(0);
    await displayButton(page).tap();
    await page.getByRole('menuitemradio', { name: '全部' }).tap();
    await expect(browsing.getByRole('tablist')).toHaveCount(2);
    await expect(browsing.getByText(`${names[1]} 的已確認規則。`, { exact: true })).toBeVisible();
    await expect(browsing.getByText(`${names[1]} 如何結算？`, { exact: true })).toBeVisible();

    await displayButton(page).tap();
    await page.getByRole('menuitemradio', { name: '不確定的桌遊規則' }).tap();
    const tabs = browsing.getByRole('tablist', { name: '近期常被查閱的遊戲', exact: true });
    await expect(tabs.getByRole('tab', { name: names[1], exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(browsing.getByText(`${names[1]} 的已確認規則。`, { exact: true })).toHaveCount(0);
    await expect(tabs.getByRole('tab', { name: names[2], exact: true })).toHaveCount(0);
    const additions = page.getByRole('region', { name: '近期新增的不確定規則' });
    await expect(additions.getByRole('link').first()).toContainText(names[2]);
    expect((await browsing.boundingBox())!.y).toBeLessThan((await additions.boundingBox())!.y);
    const history = page.getByRole('navigation', { name: '最近看過的遊戲' });
    await expect(history).toHaveCount(0);

    const rail = browsing.locator('.home-featured-rail');
    const box = (await rail.boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: x === undefined ? [] : [{ x, y: box.y + box.height / 2 }],
    });
    await touch('touchStart', box.x + box.width * 0.85);
    for (const position of [0.7, 0.55, 0.4, 0.25, 0.1]) await touch('touchMove', box.x + box.width * position);
    await touch('touchEnd');
    await expect(tabs.getByRole('tab', { name: names[0], exact: true })).toHaveAttribute('aria-selected', 'true');
    const card = rail.getByText(`${names[0]} 如何結算？`, { exact: true });
    await expect(card).toBeInViewport({ ratio: 0.9 });
    const firstGame = rail.locator('.home-rail-game').filter({ hasText: names[0] });
    await firstGame.getByRole('button', { name: '玩法投票' }).tap();
    const poll = page.getByRole('dialog', { name: '玩法投票' });
    await expect(poll).toContainText(`${names[0]} 如何結算？`);
    await expect(poll.getByText('目前還沒有玩法選項。')).toBeVisible();
    await expect(page).toHaveURL(/\/$/u);
    await poll.getByRole('button', { name: '關閉' }).tap();
    await expect(poll).toHaveCount(0);
    await card.tap();
    await expect(page.locator('.uncertain-rule-item').getByText(`${names[0]} 如何結算？`, { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '不確定的桌遊規則首頁' }).tap();
    await expect(history.getByRole('link', { name: names[0] })).toBeVisible();
  });
});

test('an ordinary member has separate six-record allowances and can retry and submit for review', async ({ page, browser, baseURL }) => {
  test.skip(!enabled, 'Requires the local Worker with question submissions enabled');

  const editor = await browser.newContext({ baseURL });
  try {
    expect((await editor.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    const gameName = `待審核流程 ${crypto.randomUUID().slice(0, 8)}`;
    const setup = await editor.request.post('/api/submissions', { data: {
      newGame: { displayName: gameName }, idempotencyKey: crypto.randomUUID(), rules: [{ statement: '起始規則。' }],
    } });
    expect(setup.status()).toBe(201);
    const { gameId, gameSlug, ruleIds: [startingRule] } = await setup.json() as { gameId: string; gameSlug: string; ruleIds: string[] };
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
    const kinds = page.getByRole('navigation', { name: '記錄類型' });
    await chooseDisplay(page, '不確定的桌遊規則');
    await expect(page.getByText('未審核規則 6 / 6')).toBeVisible();
    await kinds.getByRole('link', { name: '不確定的規則' }).click();
    await expect(page.getByText('未審核問題 0 / 6')).toBeVisible();
    const question = page.getByRole('textbox', { name: /不確定的問題/ });
    await question.click();
    await page.keyboard.insertText('同分時怎麼算？');
    await kinds.getByRole('link', { name: '玩錯的規則' }).click();
    await expect(page.getByText('未審核規則 6 / 6')).toBeVisible();
    await kinds.getByRole('link', { name: '不確定的規則' }).click();
    await expect(question).toHaveValue('同分時怎麼算？');
    await chooseDisplay(page, '玩錯的桌遊規則');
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
    await page.context().addCookies([{ name: 'wbr_session', value: 'core-question-observer-session', url: baseURL! }]);
    await send.click();
    await expect(page.getByText('登入帳號已變更，記錄已留在原帳號的待送清單。')).toBeVisible();
    expect(await (await page.request.get('/api/account/contributions?kind=question')).json())
      .toMatchObject({ quota: { pendingRules: 0 } });
    await page.context().addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
    const replay = page.waitForResponse(response => new URL(response.url()).pathname === questionPath && response.request().method() === 'POST');
    await send.click();
    const result = await replay;
    expect(result.status()).toBe(200);
    expect(result.request().postDataJSON().idempotencyKey).toBe(originalKey);
    const { uncertainRules: [saved] } = await result.json() as { uncertainRules: UncertainRule[] };
    expect(saved.reviewStatus).toBe('pending');
    await expect(page).toHaveURL(`${gamePath}#question-${saved.id}`);
    await expect(page.getByText('同分時怎麼算？')).toBeVisible();
    await displayButton(page).click();
    await expect(page.getByRole('menuitemradio', { name: '不確定的桌遊規則', checked: true })).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => localStorage.getItem('site_mode'))).toBe('wrong');
    await expect(page.getByText('起始規則。')).toHaveCount(0);

    const add = (count: number) => page.request.post(questionPath, { data: {
      gameId, idempotencyKey: crypto.randomUUID(),
      rules: Array.from({ length: count }, (_, index) => ({ question: `後續問題 ${index + 1}` })),
    } });
    await page.goto(`/add?kind=question&game=${gameSlug}`);
    await expect(page.getByText('未審核問題 1 / 6')).toBeVisible();
    await question.click();
    await page.keyboard.insertText('等待名額的問題');
    expect((await add(5)).status()).toBe(201);
    const full = await add(1);
    expect(full.status()).toBe(409);
    expect(await full.json()).toMatchObject({ error: 'PENDING_RULE_LIMIT_REACHED', quota: { pendingRules: 6, remainingRules: 0 } });
    await send.click();
    await expect(page.getByText('未審核問題已達上限。', { exact: true }).first()).toBeVisible();
    await page.goto('/account');
    const pending = page.locator('#pending-submissions');
    await expect(pending.getByText('等待名額的問題')).toBeVisible();
    await expect(pending.getByText('此類待審額度已滿。')).toBeVisible();
    await pending.getByRole('button', { name: '編輯' }).click();
    await page.getByRole('button', { name: '開啟待送紀錄' }).click();
    await expect(question).toHaveValue('等待名額的問題');

    const editorPage = await editor.newPage();
    await editorPage.goto('/catalog?pending=1');
    await expect(editorPage.getByText(gameName)).toBeVisible();
    expect((await page.request.get(questionListPath)).ok()).toBe(true);
    await editorPage.goto(`${gamePath}#question-${saved.id}`);
    const row = editorPage.locator('.uncertain-rule-item', { has: editorPage.locator(`#question-${saved.id}`) });
    await row.getByRole('button', { name: '通過審核' }).click();
    await expect(row.getByRole('button', { name: '通過審核' })).toHaveCount(0);
    expect((await add(1)).status()).toBe(201);
    const formal = await page.request.get('/api/account/contributions');
    expect(await formal.json()).toMatchObject({ quota: { pendingRules: 6, remainingRules: 0 } });

    await chooseDisplay(page, '全部');
    await page.goto(gamePath);
    await expect(page.getByText('起始規則。')).toBeVisible();
    await expect(page.getByText('同分時怎麼算？')).toBeVisible();
    await page.goto('/contributions?kind=question');
    await expect(page.getByText('未審核問題 6 / 6')).toBeVisible();
    await chooseDisplay(page, '不確定的桌遊規則');
    const contributionKinds = page.getByRole('navigation', { name: '投稿類型' });
    await contributionKinds.getByRole('link', { name: '玩錯的規則' }).click();
    await expect(page.getByText('未審核規則 6 / 6')).toBeVisible();
    await page.goto(`${gamePath}#rule-${startingRule}`);
    await expect(page.getByText('起始規則。').first()).toBeVisible();
    await expect(page.getByText('同分時怎麼算？')).toHaveCount(0);
    await displayButton(page).click();
    await expect(page.getByRole('menuitemradio', { name: '玩錯的桌遊規則', checked: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('site_mode'))).toBe('uncertain');
  } finally {
    await editor.close();
  }
});

test('withdrawing an empty new game releases its slot and approval exposes the reopened game to members', async ({ page, browser, baseURL }) => {
  test.skip(!enabled, 'Requires the local Worker with question submissions enabled');
  const editor = await browser.newContext({ baseURL });
  try {
    expect((await editor.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
    await page.context().addCookies([{ name: 'wbr_session', value: 'core-question-observer-session', url: baseURL! }]);
    const name = `只有問題的遊戲 ${crypto.randomUUID().slice(0, 6)}`;
    const post = () => page.request.post('/api/uncertain-rules', { data: {
      newGame: { displayName: name }, idempotencyKey: crypto.randomUUID(), rules: [{ question: '何時補牌？', tableRuling: '回合結束' }],
    } });
    const first = await post();
    expect(first.status()).toBe(201);
    const { gameId, gameSlug, uncertainRules: [original] } = await first.json() as { gameId: string; gameSlug: string; uncertainRules: UncertainRule[] };
    const path = `/api/games/${gameId}/uncertain-rules`;
    expect((await page.request.delete(`${path}/${original.id}`)).ok()).toBe(true);
    expect(await (await page.request.get('/api/account/contributions?kind=question')).json())
      .toMatchObject({ quota: { pendingGames: 0 } });
    const repost = await post();
    expect(repost.status()).toBe(201);
    const { uncertainRules: [question] } = await repost.json() as { uncertainRules: UncertainRule[] };
    expect(question.gameId).toBe(gameId);

    await page.context().addCookies([{ name: 'wbr_session', value: 'core-poll-member-session', url: baseURL! }]);
    expect(await (await page.request.get('/api/uncertain-rules/catalog')).json())
      .toMatchObject({ games: expect.not.arrayContaining([expect.objectContaining({ gameId })]) });
    const approval = await editor.request.post(`${path}/${question.id}/review`, { data: { baseUpdatedAt: question.updatedAt } });
    expect(approval.status()).toBe(200);
    expect(await (await page.request.get(`/api/games/${gameSlug}`)).json()).toMatchObject({ game: { reviewStatus: 'reviewed' } });
    await page.goto('/catalog');
    await chooseDisplay(page, '不確定的桌遊規則');
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    const homeRuleReads: string[] = [];
    page.on('request', request => {
      if (['/api/home', '/api/account/home'].includes(new URL(request.url()).pathname)) homeRuleReads.push(request.url());
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '近期新增的不確定規則' })).toBeVisible();
    await page.getByRole('combobox', { name: '搜尋遊戲名稱' }).fill(name);
    await expect(page.getByRole('option', { name, exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: '搜尋遊戲名稱' }).press('Escape');
    const gameApiPath = `/api/games/${encodeURIComponent(gameSlug)}`;
    const detail = page.waitForRequest(request => new URL(request.url()).pathname === `${gameApiPath}/overview`, { timeout: 10_000 });
    const ruleReads: string[] = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname === gameApiPath) ruleReads.push(request.url());
    });
    await page.getByRole('region', { name: '近期新增的不確定規則' }).getByRole('link', { name: /何時補牌？/ }).click();
    await detail;
    await expect(page.getByText('何時補牌？')).toBeVisible();
    expect(ruleReads).toHaveLength(0);
    expect(homeRuleReads).toHaveLength(0);
  } finally {
    await editor.close();
  }
});
