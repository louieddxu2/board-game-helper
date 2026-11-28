import { MAX_RULE_LINKS, type RuleLink } from '../shared/ruleLinks';
import type { RuleCard } from '../shared/types';
import { draftCoverage } from './ruleSimilarity';

export interface RuleLinkCandidate {
  ruleId: string;
  field: 'statement' | 'commonMistake' | 'details';
  match?: string;
}

export interface RuleLinkSuggestion {
  start: number;
  text: string;
  candidates: RuleLinkCandidate[];
}

const FIELDS = ['statement', 'details', 'commonMistake'] as const;
const WORD = /^[\p{L}\p{N}]+$/u;
const SPACING = /^[ \t]*$/u;
const HAN = /\p{Script=Han}/u;
const MAX_PHRASE_LENGTH = 24;
const MAX_CANDIDATES = 4;
const MAX_MATCHING_RULES = 6;
const COMMON_WORDS = new Set(['玩家', '進行', '如果', '可以', '不能', '沒有', '必須', '獲得', '選擇', '規則', '遊戲', '時', '時候', '上', '下', '的', '了', '這個', '一個', '同一', '每次', '以及', '之後', '之前', '其他', '所有']);
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-Hant', { granularity: 'word' }) : undefined;
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[ \t]+/g, ' ');

const phrasesIn = (statement: string) => {
  const words = segmenter
    ? Array.from(segmenter.segment(statement)).filter(part => part.isWordLike && WORD.test(part.segment))
    : Array.from(statement.matchAll(/[\p{L}\p{N}]+/gu), match => ({ segment: match[0], index: match.index }));
  const seen = new Set<string>();
  return words.flatMap((word, index) => {
    if (COMMON_WORDS.has(word.segment)) return [];
    const phrases: Array<Pick<RuleLinkSuggestion, 'start' | 'text'>> = [];
    let end = word.index;
    for (const part of words.slice(index, index + 4)) {
      if (!SPACING.test(statement.slice(end, part.index))) break;
      end = part.index + part.segment.length;
      const text = statement.slice(word.index, end);
      if (text.length > MAX_PHRASE_LENGTH) break;
      if (text.length < (HAN.test(text) ? 3 : 4) || COMMON_WORDS.has(part.segment) || !/\p{L}/u.test(text)) continue;
      const key = normalize(text);
      if (seen.has(key)) continue;
      seen.add(key);
      phrases.push({ start: word.index, text });
    }
    return phrases;
  });
};

export const suggestRuleLinks = (statement: string, rules: readonly RuleCard[]): RuleLinkSuggestion[] => {
  if (!statement.trim() || rules.length === 0) return [];
  const targets = rules.filter(rule => rule.status === 'published').map(rule => ({
    id: rule.id,
    fields: FIELDS.flatMap(field => rule[field] ? [{ field, text: normalize(rule[field]!) }] : []),
  }));
  const matches = phrasesIn(statement).flatMap(phrase => {
    const normalized = normalize(phrase.text);
    const candidates: Array<RuleLinkCandidate & { score: number }> = [];
    const sourceBefore = statement.slice(0, phrase.start).match(/[^。！？!?；;\n]*$/u)![0];
    const sourceAfter = statement.slice(phrase.start).match(/^[^。！？!?；;\n]*/u)![0];
    const context = sourceBefore + sourceAfter;
    for (const target of targets) {
      const matching = target.fields.filter(field => field.text.includes(normalized))
        .map(field => ({ field: field.field, score: draftCoverage(field.text, context) }))
        .sort((a, b) => b.score - a.score)[0];
      if (matching) candidates.push({ ruleId: target.id, field: matching.field, match: phrase.text, score: matching.score });
      if (candidates.length > MAX_MATCHING_RULES) return [];
    }
    return candidates.length ? [{ ...phrase, candidates: candidates.sort((a, b) => b.score - a.score)
      .map(({ ruleId, field, match }) => ({ ruleId, field, match })) }] : [];
  });
  const ordered = matches.sort((a, b) => b.text.length - a.text.length || a.candidates.length - b.candidates.length || a.start - b.start);
  const suggestions: RuleLinkSuggestion[] = [];
  const targetGroups = new Set<string>();
  for (const suggestion of ordered) {
    if (suggestions.some(existing => suggestion.start < existing.start + existing.text.length && existing.start < suggestion.start + suggestion.text.length)) continue;
    const group = JSON.stringify(suggestion.candidates.map(candidate => candidate.ruleId).sort());
    if (targetGroups.has(group)) continue;
    targetGroups.add(group);
    suggestions.push({ ...suggestion, candidates: suggestion.candidates.slice(0, MAX_CANDIDATES) });
    if (suggestions.length >= MAX_RULE_LINKS) break;
  }
  return suggestions.sort((a, b) => a.start - b.start);
};

export const includeEstablishedRuleLinks = (suggestions: readonly RuleLinkSuggestion[], links: readonly RuleLink[]) => {
  const overlaps = (left: Pick<RuleLink, 'start' | 'text'>, right: Pick<RuleLink, 'start' | 'text'>) =>
    left.start < right.start + right.text.length && right.start < left.start + left.text.length;
  const established = links.map(link => {
    const matching = suggestions.find(suggestion => suggestion.start === link.start && suggestion.text === link.text)?.candidates ?? [];
    const candidates = matching.some(candidate => candidate.ruleId === link.targetRuleId)
      ? matching : [{ ruleId: link.targetRuleId, field: 'statement' as const }, ...matching];
    return { start: link.start, text: link.text, candidates };
  });
  return [...established, ...suggestions.filter(suggestion => !links.some(link => overlaps(link, suggestion)))].sort((a, b) => a.start - b.start);
};
