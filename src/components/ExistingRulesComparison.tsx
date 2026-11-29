import { useMemo, useState, type ReactNode } from 'react';
import { useRuleFilterModel } from '../hooks/useRuleFilterModel';
import { closestDraft, type DraftRule } from '../lib/ruleSimilarity';
import type { RuleCard } from '../shared/types';
import { TagFilterRow } from './FilterRows';

const NO_CLASSIFICATION_TAGS: never[] = [];
const NO_SELECTION: never[] = [];
const SEARCH_FROM = 9;

export const ExistingRulesComparison = ({ heading, rules, drafts }: {
  heading: ReactNode;
  rules: RuleCard[];
  drafts: DraftRule[];
}) => {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const searchAvailable = rules.length >= SEARCH_FROM;
  const availableTags = useMemo(() => new Set(rules.flatMap(rule => rule.tags.map(tag => tag.name))), [rules]);
  const activeQuery = searchAvailable ? query : '';
  const activeTags = useMemo(() => tags.every(tag => availableTags.has(tag)) ? tags : tags.filter(tag => availableTags.has(tag)), [tags, availableTags]);
  // A refresh can remove a control or a tag. Drop its selection so it cannot return later.
  if (query !== activeQuery) setQuery(activeQuery);
  if (tags !== activeTags) setTags(activeTags);

  const filters = useRuleFilterModel(rules, NO_CLASSIFICATION_TAGS, {
    category: 'all', tags: activeTags, playerCounts: NO_SELECTION, editions: NO_SELECTION,
  }, activeQuery, (patch) => {
    if (patch.query !== undefined) setQuery(patch.query);
    if (patch.tags !== undefined) setTags(patch.tags);
  });
  // Closest draft matches come first; ties keep the filter model's importance order.
  const listed = useMemo(() => {
    const scored = filters.visibleRules.map((rule, order) => ({
      rule, order, match: closestDraft({ ...rule, tags: rule.tags.map(tag => tag.name) }, drafts),
    }));
    return scored.sort((left, right) => (right.match?.score ?? -1) - (left.match?.score ?? -1) || left.order - right.order);
  }, [filters.visibleRules, drafts]);
  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return <>
    <header className="existing-rules-header">
      {heading}
      <p className="existing-rules-hint">點一下展開完整內容；草稿不會離開這一頁</p>
      {searchAvailable && <input type="search" className="existing-rules-search" value={filters.ruleQuery}
        onChange={(event) => filters.setRuleQuery(event.target.value)} placeholder="在既有規則中搜尋…" aria-label="在既有規則中搜尋" />}
      <TagFilterRow options={filters.tagOptions} hasActiveFilters={filters.hasActiveFilters} onToggle={filters.toggleTag} onClear={filters.clearAllFilters} />
    </header>
    <ul className="existing-rules-list">
      {listed.length === 0 && <li className="existing-rules-empty">沒有符合條件的規則。</li>}
      {listed.map(({ rule, match }) => <li key={rule.id}>
        <button type="button" className="existing-rule" aria-expanded={expanded.has(rule.id)} onClick={() => toggle(rule.id)}>
          {match?.similar && <span className="existing-rule-similar">可能與第 {match.draftIndex + 1} 條相似</span>}
          <span className="existing-rule-statement">{rule.statement}</span>
          {expanded.has(rule.id) && rule.details && <span className="existing-rule-details"><strong>補充說明</strong>　{rule.details}</span>}
          {rule.tags.length > 0 && <span className="existing-rule-tags">{rule.tags.map(tag => `#${tag.name}`).join(' ')}</span>}
        </button>
      </li>)}
    </ul>
  </>;
};
