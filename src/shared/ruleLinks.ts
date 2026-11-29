export interface RuleLink {
  start: number;
  text: string;
  targetRuleId: string;
}

export const MAX_RULE_LINKS = 8;

export const locateRuleLinks = (statement: string, links: readonly RuleLink[] = []): RuleLink[] => {
  let end = 0;
  return [...links].sort((a, b) => a.start - b.start).filter(link => {
    if (!link.text || link.start < end || !statement.startsWith(link.text, link.start)) return false;
    end = link.start + link.text.length;
    return true;
  });
};

const uniqueIndex = (statement: string, text: string) => {
  const index = statement.indexOf(text);
  return index >= 0 && statement.indexOf(text, index + 1) < 0 ? index : -1;
};

export const toggleRuleLink = (statement: string, links: readonly RuleLink[], link: RuleLink, targetAvailable: boolean): RuleLink[] => {
  const current = locateRuleLinks(statement, links);
  if (!statement.startsWith(link.text, link.start)) return current;
  const existing = current.find(entry => entry.start === link.start);
  const others = current.filter(entry => entry.start !== link.start);
  if (existing?.targetRuleId === link.targetRuleId) return others;
  return targetAvailable && others.length < MAX_RULE_LINKS ? locateRuleLinks(statement, [...others, link]) : current;
};

// A contiguous edit keeps links in its common prefix and suffix. A uniquely named
// phrase also keeps its link when it moves as part of a larger edit.
export const rebaseRuleLinks = (previous: string, statement: string, links: readonly RuleLink[]): RuleLink[] => {
  if (!links.length) return [];
  if (previous === statement) return locateRuleLinks(statement, links);
  let prefix = 0;
  const commonLength = Math.min(previous.length, statement.length);
  while (prefix < commonLength && previous[prefix] === statement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < commonLength - prefix && previous.at(-1 - suffix) === statement.at(-1 - suffix)) suffix++;
  const shifted = locateRuleLinks(previous, links).map(link => {
    if (link.start + link.text.length <= prefix) return link;
    if (link.start >= previous.length - suffix) return { ...link, start: link.start + statement.length - previous.length };
    return { ...link, start: uniqueIndex(previous, link.text) === link.start ? uniqueIndex(statement, link.text) : -1 };
  });
  return locateRuleLinks(statement, shifted);
};
