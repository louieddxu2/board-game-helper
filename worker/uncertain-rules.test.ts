// @vitest-environment node
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { createHarness } from '../scripts/attributeReplayTestHarness';
import type { AppVariables } from './auth';
import type { ContributionsPayload, UncertainRule } from '../src/shared/types';
import { deleteAccount } from './data/accountDeletion';
import { mergeGames } from './data/gameMerge';
import type { RouteEnv } from './env';
import { uncertainRulesRoutes } from './routes/uncertainRules';
import { uncertainRulePolls } from './routes/uncertainRulePolls';
import { contributionRoutes } from './routes/contributions';
import { rulesRoutes } from './routes/rules';
import { submissionsRoutes } from './routes/submissions';

type Role = 'admin' | 'editor';

const setup = () => {
  const h = createHarness();
  const [game, other] = h.sqlite.prepare(`SELECT id FROM games WHERE visibility = 'public' AND merged_into_game_id IS NULL LIMIT 2`).all() as Array<{ id: string }>;
  h.sqlite.exec(`INSERT INTO users(id, google_sub, email, email_normalized, created_at, last_login_at)
    VALUES('ur-admin', 'sub-ur-admin', 'ur-admin@example.invalid', 'ur-admin@example.invalid', 1, 1)`);
  const as = (user?: { id: string; roles: Role[] }, enabled = false) => {
    const app = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();
    app.use('*', async (c, next) => { c.set('database', h.gateway); if (user) c.set('user', user as never); await next(); });
    app.route('/', uncertainRulesRoutes);
    app.route('/', uncertainRulePolls);
    app.route('/', contributionRoutes);
    app.route('/', rulesRoutes);
    app.route('/', submissionsRoutes);
    const rateLimiter = { limit: async () => ({ success: true }) };
    const send = (url: string, method: string, body?: unknown) => app.request(url, {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    }, enabled ? { ENABLE_UNCERTAIN_SUBMISSIONS: '1', WRITE_RATE_LIMITER: rateLimiter, PUBLIC_RATE_LIMITER: rateLimiter } : undefined);
    // Creating sends one question as a one-item record to /api/uncertain-rules, under this game unless
    // the path is 'new'; the reply also carries that question as `uncertainRule` to keep the checks short.
    const createOne = async (path: string, body: Record<string, unknown>) => {
      const { gameId, newGame, ...rule } = body;
      const target = path === 'new' ? { ...(gameId ? { gameId } : {}), ...(newGame ? { newGame } : {}) } : { gameId: game.id };
      const response = await send('/api/uncertain-rules', 'POST', { ...target, rules: [rule] });
      if (!response.ok) return response;
      const payload = await response.json() as { uncertainRules: unknown[] };
      return new Response(JSON.stringify({ ...payload, uncertainRule: payload.uncertainRules[0] }), { status: response.status });
    };
    const request = (path: string, method = 'GET', body?: unknown) => method === 'POST'
      ? createOne(path, body as Record<string, unknown>)
      : send(`/api/games/${game.id}/uncertain-rules${path}`, method, body);
    return Object.assign(request, { send, record: (body: unknown) => send('/api/uncertain-rules', 'POST', body), summary: () => send('/api/uncertain-rules/summary', 'GET') });
  };
  const admin = as({ id: 'ur-admin', roles: ['admin'] });
  return { h, game, other, as, admin };
};

test('only admins can read or write uncertain rules', async () => {
  const { h, as, admin } = setup();
  const editor = as({ id: 'ur-editor', roles: ['editor'] });
  expect((await as()('')).status).toBe(401);
  expect((await editor('')).status).toBe(403);
  expect((await editor('', 'POST', { question: '可以嗎？' })).status).toBe(403);
  expect((await editor('/any', 'PATCH', { checked: true })).status).toBe(403);
  expect((await editor('/any', 'DELETE')).status).toBe(403);
  expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM uncertain_rules').get()).toEqual({ n: 0 });
  expect((await admin('')).status).toBe(200);
});

test('an admin records a question, marks it looked up, and clears it again', async () => {
  const { game, admin } = setup();
  const created = await admin('', 'POST', { question: '  急速運輸能啟動同一張牌兩次嗎？ ', tableRuling: '先當作不行' });
  expect(created.status).toBe(201);
  const { uncertainRule } = await created.json() as { uncertainRule: { id: string; checkedAt: number | null } };
  expect(uncertainRule).toMatchObject({ gameId: game.id, question: '急速運輸能啟動同一張牌兩次嗎？', tableRuling: '先當作不行', checkedAt: null });

  const checked = await (await admin(`/${uncertainRule.id}`, 'PATCH', { checked: true })).json() as { uncertainRule: { checkedAt: number | null } };
  expect(checked.uncertainRule.checkedAt).toEqual(expect.any(Number));
  const cleared = await (await admin(`/${uncertainRule.id}`, 'PATCH', { checked: false, tableRuling: '' })).json() as { uncertainRule: Record<string, unknown> };
  expect(cleared.uncertainRule.checkedAt).toBeNull();
  expect(cleared.uncertainRule).not.toHaveProperty('tableRuling');

  const listed = await (await admin('')).json() as { uncertainRules: Array<{ id: string }> };
  expect(listed.uncertainRules.map((rule) => rule.id)).toEqual([uncertainRule.id]);
  expect((await admin(`/${uncertainRule.id}`, 'DELETE')).status).toBe(200);
  expect((await admin(`/${uncertainRule.id}`, 'DELETE')).status).toBe(404);
});

test('a question created as already looked up carries that date', async () => {
  const { admin } = setup();
  const created = await (await admin('', 'POST', { question: '平手怎麼算？', checked: true })).json() as { uncertainRule: { checkedAt: number | null } };
  expect(created.uncertainRule.checkedAt).toEqual(expect.any(Number));
});

test('invalid input and unknown targets are refused', async () => {
  const { admin, h, other } = setup();
  expect((await admin('', 'POST', { question: '   ' })).status).toBe(400);
  expect((await admin('/missing', 'PATCH', {})).status).toBe(400);
  expect((await admin('/missing', 'PATCH', { checked: true })).status).toBe(404);
  h.sqlite.prepare(`INSERT INTO uncertain_rules(id, game_id, question, created_by, created_at, updated_at) VALUES('ur-other', ?, '別款', 'ur-admin', 1, 1)`).run(other.id);
  // A question is reachable only under its own game.
  expect((await admin('/ur-other', 'PATCH', { checked: true })).status).toBe(404);
  expect((await admin('/ur-other', 'DELETE')).status).toBe(404);
});

test('merging games keeps the questions, and deleting the account removes them', async () => {
  const { h, game, other } = setup();
  h.sqlite.prepare(`INSERT INTO uncertain_rules(id, game_id, question, created_by, created_at, updated_at) VALUES('ur-1', ?, '問題', 'ur-admin', 1, 1)`).run(game.id);
  await mergeGames(h.gateway, game.id, other.id);
  expect(h.sqlite.prepare('SELECT game_id FROM uncertain_rules WHERE id = ?').get('ur-1')).toEqual({ game_id: other.id });
  await deleteAccount(h.gateway, 'ur-admin', false);
  expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM uncertain_rules').get()).toEqual({ n: 0 });
});

test('a question carries the same optional settings as a recorded rule', async () => {
  const { admin } = setup();
  const created = await (await admin('', 'POST', {
    question: '平手怎麼算？', details: '終局', categories: ['flow_endgame_scoring'], playerCounts: [4, 2, 2], editionNotes: ['二版'],
  })).json() as { uncertainRule: { id: string } };
  expect(created.uncertainRule).toMatchObject({ details: '終局', categories: ['flow_endgame_scoring'], playerCounts: [2, 4], editionNotes: ['二版'] });
  const cleared = await (await admin(`/${created.uncertainRule.id}`, 'PATCH', { playerCounts: [], details: '' })).json() as { uncertainRule: Record<string, unknown> };
  expect(cleared.uncertainRule).not.toHaveProperty('playerCounts');
  expect(cleared.uncertainRule).not.toHaveProperty('details');
  expect(cleared.uncertainRule).toMatchObject({ categories: ['flow_endgame_scoring'], editionNotes: ['二版'] });
  expect((await admin('', 'POST', { question: '?', categories: ['rule_errata'] })).status).toBe(400);
  expect((await admin('', 'POST', { question: '?', playerCounts: [9] })).status).toBe(400);
});

test('a new game name creates a rule-less public game once, and the same name reuses it', async () => {
  const { h, admin } = setup();
  // The database lets only a trusted editor create a game without review.
  h.sqlite.exec(`INSERT INTO user_roles(user_id, role, granted_by, granted_at, revoked_at) VALUES('ur-admin', 'admin', NULL, 1, NULL)`);
  const first = await admin('new', 'POST', { newGame: { displayName: '不確定測試遊戲', englishName: 'Uncertain Test Game' }, question: '可以嗎？' });
  expect(first.status).toBe(201);
  const created = await first.json() as { uncertainRule: { gameId: string }; gameSlug: string; gameCreated: boolean };
  expect(created).toMatchObject({ gameSlug: 'uncertain-test-game', gameCreated: true });
  expect(h.sqlite.prepare('SELECT visibility, published_rule_count FROM games WHERE id = ?').get(created.uncertainRule.gameId))
    .toEqual({ visibility: 'public', published_rule_count: 0 });
  const again = await (await admin('new', 'POST', { newGame: { displayName: '不確定測試遊戲' }, question: '那這樣呢？' })).json() as { uncertainRule: { gameId: string }; gameCreated: boolean };
  expect(again).toMatchObject({ gameCreated: false, uncertainRule: { gameId: created.uncertainRule.gameId } });
  expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM games WHERE display_name = '不確定測試遊戲'").get()).toEqual({ n: 1 });
});

test('creating needs exactly one of a game id or a new game name', async () => {
  const { admin, game } = setup();
  expect((await admin('new', 'POST', { question: '?' })).status).toBe(400);
  expect((await admin('new', 'POST', { gameId: game.id, newGame: { displayName: 'x' }, question: '?' })).status).toBe(400);
  expect((await admin('new', 'POST', { gameId: 'missing', question: '?' })).status).toBe(404);
});

test('one record saves several questions for the game, in order, or none at all', async () => {
  const { admin, game, h } = setup();
  const saved = await admin.record({ gameId: game.id, rules: [{ question: '第一題' }, { question: '第二題', checked: true }, { question: '第三題' }] });
  expect(saved.status).toBe(201);
  const { uncertainRules } = await saved.json() as { uncertainRules: Array<{ question: string; checkedAt: number | null }> };
  expect(uncertainRules.map((rule) => [rule.question, rule.checkedAt === null])).toEqual([['第一題', true], ['第二題', false], ['第三題', true]]);
  const listed = await (await admin('')).json() as { uncertainRules: Array<{ question: string }> };
  expect(listed.uncertainRules.map((rule) => rule.question)).toEqual(['第一題', '第二題', '第三題']);
  // One invalid question refuses the whole record.
  expect((await admin.record({ gameId: game.id, rules: [{ question: '好的' }, { question: ' ' }] })).status).toBe(400);
  expect((await admin.record({ gameId: game.id, rules: [] })).status).toBe(400);
  expect((await admin.record({ gameId: game.id, rules: Array.from({ length: 21 }, (_, index) => ({ question: `第${index}題` })) })).status).toBe(400);
  expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM uncertain_rules').get()).toEqual({ n: 3 });
});

test('the game list counts each game’s uncertain rules for admins only', async () => {
  const { admin, as, game, other } = setup();
  await admin.record({ gameId: game.id, rules: [{ question: '一' }, { question: '二', checked: true }] });
  await admin.record({ gameId: other.id, rules: [{ question: '三', checked: true }] });
  const summary = await (await as({ id: 'ur-admin', roles: ['admin'] }).summary()).json() as { games: Array<{ gameId: string; uncertainCount: number; uncheckedCount: number }> };
  expect(summary.games.map(({ gameId, uncertainCount, uncheckedCount }) => ({ gameId, uncertainCount, uncheckedCount })).sort((a, b) => a.gameId.localeCompare(b.gameId)))
    .toEqual([{ gameId: game.id, uncertainCount: 2, uncheckedCount: 1 }, { gameId: other.id, uncertainCount: 1, uncheckedCount: 0 }].sort((a, b) => a.gameId.localeCompare(b.gameId)));
  expect((await as({ id: 'ur-editor', roles: ['editor'] }).summary()).status).toBe(403);
  expect((await as().summary()).status).toBe(401);
});

test('question batches are atomic, independently capped, and retry with the original receipt', async () => {
  const { h, game, as } = setup();
  h.sqlite.exec(`INSERT INTO users(id, google_sub, email, email_normalized, created_at, last_login_at)
    VALUES ('ur-member', 'ur-member', 'member@invalid.example', 'member@invalid.example', 1, 1)`);
  const member = { id: 'ur-member', roles: [] };
  const enabled = as(member, true);
  const makeBatch = (idempotencyKey: string, count: number) => ({
    gameId: game.id, idempotencyKey, rules: Array.from({ length: count }, (_, index) => ({ question: `${idempotencyKey} ${index}` })),
  });
  expect((await as(member).record(makeBatch('ur-disabled', 1))).status).toBe(403);
  expect((await enabled.record(makeBatch('ur-first', 5))).status).toBe(201);
  const ordinary = await (await enabled.send('/api/account/contributions', 'GET')).json() as ContributionsPayload;
  expect(ordinary.quota).toMatchObject({ ruleLimit: 6, pendingRules: 0, remainingRules: 6 });
  expect((await enabled.record(makeBatch('ur-too-many', 2))).status).toBe(409);
  const last = await enabled.record(makeBatch('ur-last-a', 1));
  expect(last.status).toBe(201);
  const original = await last.json() as { uncertainRules: UncertainRule[] };
  const replay = await enabled.record(makeBatch('ur-last-a', 1));
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ reused: true, uncertainRules: [{ id: original.uncertainRules[0].id }] });
  expect((await enabled.record(makeBatch('ur-at-limit', 1))).status).toBe(409);
  expect(() => h.sqlite.prepare(`INSERT INTO uncertain_rules(id, game_id, question, created_by, created_at, updated_at, review_status)
    VALUES ('over-cap', ?, 'over cap', ?, 1, 1, 'pending')`).run(game.id, member.id)).toThrow('pending_rule_limit');
  const questions = await (await enabled.send('/api/account/contributions?kind=question', 'GET')).json() as ContributionsPayload;
  expect(questions.quota).toMatchObject({ ruleLimit: 6, pendingRules: 6, remainingRules: 0 });
  expect(questions.rules).toHaveLength(6);
  expect((await enabled(`/${original.uncertainRules[0].id}`, 'DELETE')).status).toBe(200);
  expect((await enabled.record(makeBatch('ur-new-slot', 1))).status).toBe(201);
});

test('review exposes only approved questions and keeps the original poll permissions', async () => {
  const { h, game, as, admin } = setup();
  h.sqlite.exec(`INSERT INTO users(id, google_sub, email, email_normalized, created_at, last_login_at) VALUES
    ('ur-member', 'ur-member', 'member@invalid.example', 'member@invalid.example', 1, 1),
    ('ur-other', 'ur-other', 'other@invalid.example', 'other@invalid.example', 1, 1)`);
  const member = as({ id: 'ur-member', roles: [] }, true);
  const other = as({ id: 'ur-other', roles: [] }, true);
  const editor = as({ id: 'ur-editor', roles: ['editor'] }, true);
  await admin('', 'POST', { question: '舊有私有問題' });
  const { uncertainRules: [question] } = await (await member.record({
    gameId: game.id, idempotencyKey: 'ur-review-key', rules: [{ question: '等待審核', tableRuling: '平分' }],
  })).json() as { uncertainRules: UncertainRule[] };
  const reviewPath = `/api/games/${game.id}/uncertain-rules/${question.id}/review`;
  const poll = `/api/uncertain-rules/${question.id}/poll`;
  const reviewInput = { baseUpdatedAt: question.updatedAt };
  const option = { id: crypto.randomUUID(), statement: '各拿一分' };
  expect(await (await other('')).json()).toEqual({ uncertainRules: [] });
  const recentPath = '/api/uncertain-rules/recent';
  h.sqlite.prepare(`INSERT INTO game_daily_view_counts (game_id, view_date, view_count, last_view_at)
    VALUES (?, DATE('now'), 1, ?)`)
    .run(game.id, Date.now());
  const featuredPath = `${recentPath}?include=featured`;
  expect(await (await admin.send(recentPath, 'GET')).json())
    .toEqual({ questions: [expect.objectContaining({ question: '舊有私有問題', createdAt: expect.any(Number), addedCount: 1 })] });
  expect(await (await admin.send(featuredPath, 'GET')).json())
    .toMatchObject({ featured: [{ questionCount: 1, questions: [{ question: '舊有私有問題' }] }] });
  expect(await (await other.send(featuredPath, 'GET')).json()).toEqual({ questions: [], featured: [] });
  expect((await as({ id: 'ur-other', roles: [] }).send(featuredPath, 'GET')).status).toBe(403);
  expect((await other.send(poll, 'GET')).status).toBe(404);
  expect((await member.send(reviewPath, 'POST', reviewInput)).status).toBe(403);
  expect(await (await editor.send('/api/editor/contributions?kind=question', 'GET')).json())
    .toMatchObject({ games: [{ gameId: game.id, pendingRuleCount: 1 }] });
  expect((await member.send(`${poll}/options`, 'POST', option)).status).toBe(201);
  expect((await editor.send(reviewPath, 'POST', { baseUpdatedAt: 0 })).status).toBe(409);
  const approval = await editor.send(reviewPath, 'POST', reviewInput);
  expect(approval.status).toBe(200);
  const { uncertainRule: reviewed } = await approval.json() as { uncertainRule: UncertainRule };
  expect(reviewed.reviewStatus).toBe('reviewed');
  expect(await (await other('')).json()).toEqual({ uncertainRules: [expect.objectContaining({ id: question.id, canEdit: false })] });
  expect(await (await other.send(featuredPath, 'GET')).json())
    .toEqual({
      questions: [expect.objectContaining({ id: question.id, createdAt: question.createdAt, addedCount: 1 })],
      featured: [expect.objectContaining({ questionCount: 1, questions: [expect.objectContaining({ id: question.id })] })],
    });
  expect((await other.send(`${poll}/options`, 'POST', { ...option, id: crypto.randomUUID() })).status).toBe(403);
  expect((await other.send(`${poll}/vote`, 'PUT', { previousOptionId: null, optionId: option.id })).status).toBe(200);
  const edited = await member(`/${question.id}`, 'PATCH', { details: '補充說明', baseUpdatedAt: reviewed.updatedAt });
  expect(edited.status).toBe(200);
  expect(await edited.json()).toMatchObject({ uncertainRule: { reviewStatus: 'pending' } });
  expect((await other.send(poll, 'GET')).status).toBe(404);
  expect(await (await other.send('/api/uncertain-rules/catalog', 'GET')).json()).toEqual({ games: [] });
});

test('hiding an ordinary rule keeps its game reachable while a question remains', async () => {
  const { h, as } = setup();
  h.sqlite.exec(`INSERT INTO users(id, google_sub, email, email_normalized, created_at, last_login_at) VALUES
    ('ur-member', 'ur-member', 'member@invalid.example', 'member@invalid.example', 1, 1),
    ('ur-editor', 'ur-editor', 'editor@invalid.example', 'editor@invalid.example', 1, 1)`);
  const member = as({ id: 'ur-member', roles: [] }, true);
  const editor = as({ id: 'ur-editor', roles: ['editor'] }, true);
  const rejected = await member.send('/api/submissions', 'POST', {
    newGame: { displayName: '混合待審遊戲' }, idempotencyKey: 'mixed-wrong-account', expectedAuthorId: 'ur-editor', rules: [{ statement: '起始規則' }],
  });
  expect(rejected.status).toBe(409);
  expect(await rejected.json()).toEqual({ error: 'submission_account_changed' });
  const formal = await member.send('/api/submissions', 'POST', {
    newGame: { displayName: '混合待審遊戲' }, idempotencyKey: 'mixed-formal-rule', expectedAuthorId: 'ur-member', rules: [{ statement: '起始規則' }],
  });
  expect(formal.status).toBe(201);
  const { gameId, ruleIds: [ruleId] } = await formal.json() as { gameId: string; ruleIds: string[] };
  const saved = await member.record({ gameId, idempotencyKey: 'mixed-question', rules: [{ question: '如何結算？' }] });
  expect(saved.status).toBe(201);
  const { uncertainRules: [question] } = await saved.json() as { uncertainRules: UncertainRule[] };
  expect((await member.send(`/api/rules/${ruleId}/hide`, 'POST')).status).toBe(200);
  expect((await editor.send(`/api/games/${gameId}/uncertain-rules`, 'GET')).status).toBe(200);
  expect((await editor.send(`/api/games/${gameId}/uncertain-rules/${question.id}/review`, 'POST', { baseUpdatedAt: question.updatedAt })).status).toBe(200);
  expect(h.sqlite.prepare('SELECT review_status, visibility, uncertain_public_count FROM games WHERE id = ?').get(gameId))
    .toEqual({ review_status: 'reviewed', visibility: 'public', uncertain_public_count: 1 });
});
