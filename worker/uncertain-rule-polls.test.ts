// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { createHarness } from '../scripts/attributeReplayTestHarness';
import type { SessionUser, UncertainRulePoll, UncertainRuleVoteResult } from '../src/shared/types';
import type { AppVariables } from './auth';
import { deleteAccount } from './data/accountDeletion';
import { mergeGames } from './data/gameMerge';
import type { RouteEnv } from './env';
import { uncertainRulePolls } from './routes/uncertainRulePolls';
import { uncertainRulesRoutes } from './routes/uncertainRules';

const admin = { id: 'poll-admin', roles: ['admin'] } satisfies SessionUser;
const editor = { id: 'poll-editor', roles: ['editor'] } satisfies SessionUser;
const owner = { id: 'poll-owner', roles: [] } satisfies SessionUser;
const member = { id: 'poll-member', roles: [] } satisfies SessionUser;
const alternative = '89f6940b-f6fe-43fe-997e-c467f433137b';

const fixture = (through?: string) => {
  const harness = createHarness(through);
  const [game, other] = harness.sqlite.prepare(`SELECT id FROM games WHERE visibility = 'public' AND merged_into_game_id IS NULL LIMIT 2`).all() as Array<{ id: string }>;
  const insertUser = harness.sqlite.prepare(`INSERT INTO users(id, google_sub, email, email_normalized, created_at, last_login_at)
    VALUES (?1, ?1, ?1, ?1, 1, 1)`);
  for (const user of [admin, editor, owner, member]) insertUser.run(user.id);
  const record = (id = 'test-question', author = owner.id) => {
    harness.sqlite.prepare(`INSERT INTO uncertain_rules (id, game_id, question, table_ruling, created_by, created_at, updated_at)
      VALUES (?, ?, '同分怎麼算？', '平分獎勵', ?, 1, 1)`).run(id, game.id, author);
  };
  record();
  return { ...harness, game, other, record };
};

const setup = () => {
  const h = fixture();
  const as = (user?: SessionUser) => {
    const app = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();
    app.use('*', async (c, next) => {
      c.set('database', h.gateway);
      if (user) c.set('user', user);
      await next();
    });
    app.route('/', uncertainRulePolls);
    app.route('/', uncertainRulesRoutes);
    const request = (path: string, method = 'GET', input?: unknown) => app.request(path, {
      method, ...(input === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }),
    });
    const poll = (suffix = '', method = 'GET', input?: unknown, id = 'test-question') => request(`/api/uncertain-rules/${id}/poll${suffix}`, method, input);
    return {
      poll,
      add: (id: string, statement: string, questionId?: string) => poll('/options', 'POST', { id, statement }, questionId),
      vote: (previousOptionId: string | null, optionId: string | null) => poll('/vote', 'PUT', { previousOptionId, optionId }),
      update: (input: unknown) => request(`/api/games/${h.game.id}/uncertain-rules/test-question`, 'PATCH', input),
    };
  };
  return { h, as };
};

const readPoll = async (response: Response): Promise<UncertainRulePoll> => {
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  return response.json() as Promise<UncertainRulePoll>;
};

test('migration preserves private questions and makes an original zero-vote option only for a nonempty preference', () => {
  const h = fixture('0142_rule_links.sql');
  h.record('no-preference');
  h.sqlite.exec("UPDATE uncertain_rules SET table_ruling = '   ' WHERE id = 'no-preference'");
  h.sqlite.exec(readFileSync('migrations/0143_uncertain_rule_polls.sql', 'utf8'));
  expect(h.sqlite.prepare('SELECT question_id, id, statement, vote_count FROM uncertain_rule_options').all()).toEqual([
    { question_id: 'test-question', id: 'original', statement: '平分獎勵', vote_count: 0 },
  ]);
  expect(h.sqlite.prepare('SELECT COUNT(*) AS count FROM uncertain_rules').get()).toEqual({ count: 2 });
  h.sqlite.close();
});

test('private questions allow an administrator and the author to participate regardless of the author’s role', async () => {
  const { h, as } = setup();
  expect((await as().poll()).status).toBe(401);
  expect((await as(member).poll()).status).toBe(404);
  expect((await as(editor).poll()).status).toBe(404);
  expect((await as(member).add(alternative, '另一個玩法')).status).toBe(404);
  expect((await as(member).vote(null, 'original')).status).toBe(404);
  expect((await readPoll(await as(owner).poll())).canAddOption).toBe(true);
  expect((await as(owner).add(alternative, '各得一分')).status).toBe(201);
  expect((await as(owner).add(alternative, '各得一分')).status).toBe(201);
  expect((await as(owner).add(alternative, '另一個玩法')).status).toBe(409);
  expect((await as(owner).vote(null, 'original')).status).toBe(200);
  expect((await readPoll(await as(admin).poll())).canManage).toBe(true);
  h.record('editor-question', editor.id);
  expect((await as(editor).add(crypto.randomUUID(), '都不拿', 'editor-question')).status).toBe(201);
  h.sqlite.close();
});

test('the 12-option cap includes the original and archived options while allowing idempotent retries', async () => {
  const { h, as } = setup();
  const who = as(owner);
  const options = Array.from({ length: 12 }, () => crypto.randomUUID());
  for (const id of options.slice(0, 11)) expect((await who.add(id, id)).status).toBe(201);
  expect((await as(admin).poll(`/options/${options[1]}`, 'PATCH', { archived: true })).status).toBe(200);
  expect((await who.add(options[1], options[1])).status).toBe(201);
  const overflow = await who.add(options[11], options[11]);
  expect(overflow.status).toBe(409);
  expect(await overflow.json()).toEqual({ error: 'uncertain_option_limit' });
  expect((await who.vote(null, options[0])).status).toBe(200);
  expect((await who.poll(`/options/${options[0]}`, 'DELETE')).status).toBe(409);
  expect((await who.poll(`/options/${options[1]}`, 'DELETE')).status).toBe(200);
  expect((await who.add(options[11], options[11])).status).toBe(201);
  expect((await readPoll(await who.poll())).options).toHaveLength(12);
  h.sqlite.close();
});

test('votes move atomically, retries do not count twice, and an archived choice can be withdrawn', async () => {
  const { h, as } = setup();
  await as(owner).add(alternative, '各得一分');
  h.record('other-question');
  const otherOption = crypto.randomUUID();
  await as(owner).add(otherOption, '另一題的玩法', 'other-question');
  expect((await as(owner).vote(null, otherOption)).status).toBe(409);
  const vote = async (previous: string | null, next: string | null) => {
    const response = await as(owner).vote(previous, next);
    expect(response.status).toBe(200);
    return response.json() as Promise<UncertainRuleVoteResult>;
  };
  expect(await vote(null, 'original')).toEqual({ myOptionId: 'original', counts: [{ id: 'original', voteCount: 1 }] });
  expect(await vote(null, 'original')).toEqual({ myOptionId: 'original', counts: [{ id: 'original', voteCount: 1 }] });
  expect((await as(admin).update({ tableRuling: '意思不同' })).status).toBe(409);
  expect((await as(admin).update({ checked: true })).status).toBe(200);
  expect(await vote('original', alternative)).toEqual({ myOptionId: alternative, counts: [
    { id: alternative, voteCount: 1 }, { id: 'original', voteCount: 0 },
  ] });
  expect((await as(owner).vote(null, 'original')).status).toBe(409);
  expect((await as(admin).poll(`/options/${alternative}`, 'PATCH', { archived: true })).status).toBe(200);
  expect((await as(admin).vote(null, alternative)).status).toBe(409);
  expect(await vote(alternative, null)).toEqual({ myOptionId: null, counts: [{ id: alternative, voteCount: 0 }] });
  expect((await as(admin).update({ tableRuling: '每人各拿半份' })).status).toBe(200);
  const poll = await readPoll(await as(owner).poll());
  expect(poll.options).toEqual([
    { id: 'original', statement: '每人各拿半份', archived: false, voteCount: 0 },
    { id: alternative, statement: '各得一分', archived: true, voteCount: 0 },
  ]);
  h.sqlite.close();
});

test('game merge preserves voting and account deletion removes the appropriate votes and options', async () => {
  const { h, as } = setup();
  await as(admin).vote(null, 'original');
  await as(owner).vote(null, 'original');
  await mergeGames(h.gateway, h.game.id, h.other.id);
  expect(h.sqlite.prepare('SELECT game_id FROM uncertain_rules WHERE id = ?').get('test-question')).toEqual({ game_id: h.other.id });
  expect((await readPoll(await as(owner).poll())).options[0]?.voteCount).toBe(2);
  await deleteAccount(h.gateway, admin.id, false);
  expect((await readPoll(await as(owner).poll())).options[0]?.voteCount).toBe(1);
  await deleteAccount(h.gateway, owner.id, false);
  expect((await as(admin).poll()).status).toBe(404);
  expect(h.sqlite.prepare('SELECT COUNT(*) AS count FROM uncertain_rule_votes').get()).toEqual({ count: 0 });
  expect(h.sqlite.prepare('SELECT COUNT(*) AS count FROM uncertain_rule_options').get()).toEqual({ count: 0 });
  h.sqlite.close();
});
