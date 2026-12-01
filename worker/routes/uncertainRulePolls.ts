import { Hono } from 'hono';
import { z } from 'zod';
import type { UncertainRulePoll } from '../../src/shared/types';
import { requireRole, requireUser, type AppVariables } from '../auth';
import { getDatabase } from '../data/database';
import { addPollOption, archivePollOption, readPollAccess, readPollOptions, setPollVote } from '../data/uncertainRulePoll';
import { toUncertainRule } from '../data/uncertainRuleRecord';
import type { RouteEnv } from '../env';
import { now } from '../utils';
import { setNoCache } from './shared';

const path = '/api/uncertain-rules/:ruleId/poll';
const uncertainRulePolls = new Hono<{ Bindings: RouteEnv; Variables: AppVariables }>();

uncertainRulePolls.use(`${path}/*`, async (c, next) => {
  setNoCache(c);
  await next();
});

uncertainRulePolls.get(path, requireUser, async (c) => {
  const db = getDatabase(c);
  const user = c.get('user')!;
  const access = await readPollAccess(db, c.req.param('ruleId'), user);
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const { question, canAddOption, canManage } = access;
  const poll: UncertainRulePoll = {
    rule: toUncertainRule(question),
    game: { slug: question.game_slug, displayName: question.game_name },
    ...await readPollOptions(db, question.id, user.id),
    canAddOption,
    canManage,
  };
  return c.json(poll);
});

const optionSchema = z.object({ id: z.uuid(), statement: z.string().trim().min(1).max(2000) });
uncertainRulePolls.post(`${path}/options`, requireUser, async (c) => {
  const parsed = optionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_poll_option' }, 400);
  const db = getDatabase(c);
  const access = await readPollAccess(db, c.req.param('ruleId'), c.get('user')!);
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  if (!access.canAddOption) return c.json({ error: 'forbidden' }, 403);
  const option = await addPollOption(db, access.question.id, parsed.data.id, parsed.data.statement, now());
  return option ? c.json({ option }, 201) : c.json({ error: 'poll_option_conflict' }, 409);
});

const voteOptionId = z.union([z.literal('original'), z.uuid()]).nullable();
const voteSchema = z.object({ previousOptionId: voteOptionId, optionId: voteOptionId });
uncertainRulePolls.put(`${path}/vote`, requireUser, async (c) => {
  const parsed = voteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_poll_vote' }, 400);
  const db = getDatabase(c);
  const user = c.get('user')!;
  const access = await readPollAccess(db, c.req.param('ruleId'), user);
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const result = await setPollVote(db, access.question.id, user.id, parsed.data.previousOptionId, parsed.data.optionId);
  return result ? c.json(result) : c.json({ error: 'poll_vote_conflict' }, 409);
});

const sharingSchema = z.object({ shared: z.boolean() });
uncertainRulePolls.patch(`${path}/sharing`, requireRole('admin'), async (c) => {
  const parsed = sharingSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_poll_sharing' }, 400);
  const db = getDatabase(c);
  const access = await readPollAccess(db, c.req.param('ruleId'), c.get('user')!);
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const { shared } = parsed.data;
  if (shared && access.question.game_visibility !== 'public') return c.json({ error: 'poll_game_hidden' }, 409);
  await db.statement('UPDATE uncertain_rules SET poll_shared = ? WHERE id = ? AND poll_shared <> ?')
    .bind(Number(shared), access.question.id, Number(shared)).run();
  return c.json({ shared });
});

const archiveSchema = z.object({ archived: z.boolean() });
uncertainRulePolls.patch(`${path}/options/:optionId`, requireRole('admin'), async (c) => {
  const parsed = archiveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_poll_option' }, 400);
  const db = getDatabase(c);
  const access = await readPollAccess(db, c.req.param('ruleId'), c.get('user')!);
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const option = await archivePollOption(db, access.question.id, c.req.param('optionId'), parsed.data.archived);
  return option ? c.json({ option }) : c.json({ error: 'poll_option_not_found' }, 404);
});

export { uncertainRulePolls };
