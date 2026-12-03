import { Hono } from 'hono';
import { z } from 'zod';
import type { UncertainRulePoll } from '../../src/shared/types';
import { requireRole, requireUser, type AppVariables } from '../auth';
import { getDatabase } from '../data/database';
import { addPollOption, archivePollOption, readPollAccess, readPollOptions, removeEmptyPollOption, setPollVote } from '../data/uncertainRulePoll';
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
  const access = await readPollAccess(db, c.req.param('ruleId'), user, c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1');
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const { question, canAddOption, canManage } = access;
  const poll: UncertainRulePoll = {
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
  const access = await readPollAccess(db, c.req.param('ruleId'), c.get('user')!, c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1');
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  if (!access.canAddOption) return c.json({ error: 'forbidden' }, 403);
  try {
    const option = await addPollOption(db, access.question.id, parsed.data.id, parsed.data.statement, now());
    return option ? c.json({ option }, 201) : c.json({ error: 'poll_option_conflict' }, 409);
  } catch (error) {
    if (String(error).includes('uncertain_option_limit')) return c.json({ error: 'uncertain_option_limit' }, 409);
    throw error;
  }
});

const voteOptionId = z.union([z.literal('original'), z.uuid()]).nullable();
const voteSchema = z.object({ previousOptionId: voteOptionId, optionId: voteOptionId });
uncertainRulePolls.put(`${path}/vote`, requireUser, async (c) => {
  const parsed = voteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid_poll_vote' }, 400);
  const db = getDatabase(c);
  const user = c.get('user')!;
  const access = await readPollAccess(db, c.req.param('ruleId'), user, c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1');
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  const result = await setPollVote(db, access.question.id, user.id, parsed.data.previousOptionId, parsed.data.optionId);
  return result ? c.json(result) : c.json({ error: 'poll_vote_conflict' }, 409);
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

uncertainRulePolls.delete(`${path}/options/:optionId`, requireUser, async (c) => {
  const db = getDatabase(c);
  const access = await readPollAccess(db, c.req.param('ruleId'), c.get('user')!, c.env?.ENABLE_UNCERTAIN_SUBMISSIONS === '1');
  if (!access) return c.json({ error: 'uncertain_rule_not_found' }, 404);
  if (!access.canAddOption) return c.json({ error: 'forbidden' }, 403);
  const removed = await removeEmptyPollOption(db, access.question.id, c.req.param('optionId'));
  return removed ? c.json({ ok: true }) : c.json({ error: 'uncertain_option_not_removable' }, 409);
});

export { uncertainRulePolls };
