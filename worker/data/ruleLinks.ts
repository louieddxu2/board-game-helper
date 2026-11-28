import { z } from 'zod';
import { locateRuleLinks, MAX_RULE_LINKS, type RuleLink } from '../../src/shared/ruleLinks';
import type { Database } from './database';

export const ruleLinksSchema = z.array(z.object({
  start: z.number().int().min(0).max(1999),
  text: z.string().min(1).max(100).refine(text => text === text.trim()),
  targetRuleId: z.string().min(1).max(100),
})).max(MAX_RULE_LINKS);

export const parseStoredRuleLinks = (value: unknown, statement: string): RuleLink[] => {
  if (typeof value !== 'string') return [];
  try {
    const parsed = ruleLinksSchema.safeParse(JSON.parse(value));
    return parsed.success ? locateRuleLinks(statement, parsed.data) : [];
  } catch { return []; }
};

export const serializeRuleLinks = (links: readonly RuleLink[] = []) => links.length ? JSON.stringify(links) : null;

export const publishedRuleLinkTargets = async (db: Database, gameId: string, links: readonly RuleLink[]) => {
  const targetIds = [...new Set(links.map(link => link.targetRuleId))];
  if (!targetIds.length) return new Set<string>();
  const { results } = await db.statement(`
    SELECT id FROM rules
    WHERE id IN (SELECT value FROM json_each(?)) AND game_id = ? AND status = 'published'
  `).bind(JSON.stringify(targetIds), gameId).all<{ id: string }>();
  return new Set((results ?? []).map(row => row.id));
};
