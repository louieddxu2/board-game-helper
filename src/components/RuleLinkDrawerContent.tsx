import { Fragment, useState } from 'react';
import type { RuleLinkCandidate, RuleLinkSuggestion } from '../lib/ruleLinkSuggestions';
import { MAX_RULE_LINKS, type RuleLink } from '../shared/ruleLinks';
import type { RuleCard } from '../shared/types';
import { markRuleMatches } from './CompactRuleSearch';
import zhTWCopy from '../content/zh-TW.json';

export interface RuleLinkDraft {
  id: string;
  number: number;
  statement: string;
  links: readonly RuleLink[];
  suggestions: readonly RuleLinkSuggestion[];
  onToggle(link: RuleLink): void;
}

const matchPattern = (text?: string) => text && new RegExp(`(${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'iu');

const Candidate = ({ rule, match, established, disabled, onToggle }: {
  rule?: RuleCard; match: RuleLinkCandidate; established: boolean; disabled: boolean; onToggle(): void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const pattern = matchPattern(match.match) || undefined;
  return <li className="rule-link-candidate">
    {rule ? <button type="button" className="rule-link-candidate-text" aria-expanded={expanded} onClick={() => setExpanded(current => !current)}>
      <span className="rule-link-candidate-statement">{markRuleMatches(rule.statement, match.field === 'statement' ? pattern : undefined)}</span>
      {match.field !== 'statement' && rule[match.field] && <span className="rule-link-candidate-note">{match.field === 'details' ? '補充說明' : zhTWCopy.terms.mistakeSituation}・{markRuleMatches(rule[match.field]!, pattern)}</span>}
      {Boolean(rule.editionNotes?.length || rule.playerCounts?.length) && <span className="rule-link-candidate-note">{[...(rule.editionNotes ?? []), ...(rule.playerCounts?.length ? [`${rule.playerCounts.join('、')} 人`] : [])].join('・')}</span>}
    </button> : <span className="rule-link-candidate-text">這條既有規則目前無法查看。</span>}
    <button type="button" className="rule-link-establish" aria-pressed={established}
      aria-label={established ? '已建立，移除連結' : undefined} disabled={disabled} onClick={onToggle}>
      {established ? (rule ? '已建立' : '移除') : '建立'}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d={established ? 'm5 12 4 4L19 6' : 'm10 13 4-4m-5 7-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m0 6a3 3 0 0 0 4 0l4-4a3 3 0 0 0-4-4l-1 1'} />
      </svg>
    </button>
  </li>;
};

export const RuleLinkDrawerContent = ({ draft, rules }: { draft: RuleLinkDraft; rules: readonly RuleCard[] }) => {
  const [selectedStart, setSelectedStart] = useState<number>();
  const selected = draft.suggestions.find(suggestion => suggestion.start === selectedStart) ?? draft.suggestions[0];
  const ordinal = selected ? draft.suggestions.indexOf(selected) + 1 : 0;
  const getLink = (start: number) => draft.links.find(link => link.start === start);
  let cursor = 0;
  return <div className="existing-rules-list rule-link-picker">
    <section className="rule-link-draft-preview" aria-label={`第 ${draft.number} 條草稿`}>
      <h3>第 {draft.number} 條草稿</h3>
      <p>{draft.suggestions.map(({ start, text }, index) => {
        const before = draft.statement.slice(cursor, start);
        cursor = start + text.length;
        const linked = Boolean(getLink(start));
        return <Fragment key={start}>{before}<button type="button" className="rule-link-term" aria-pressed={selected?.start === start}
          aria-label={`${index + 1} ${text}${linked ? '，已建立連結' : ''}`} onClick={() => setSelectedStart(start)}>
          <span>{text}</span><small aria-hidden="true">{index + 1}{linked && '✓'}</small>
        </button></Fragment>;
      })}{draft.statement.slice(cursor)}</p>
    </section>
    {selected && <section aria-live="polite">
      <h3 className="rule-link-picker-heading"><span aria-hidden="true">{ordinal}</span>{selected.text}</h3>
      <ul className="rule-link-candidates">{selected.candidates.map(candidate => {
        const current = getLink(selected.start);
        const established = current?.targetRuleId === candidate.ruleId;
        const rule = rules.find(item => item.id === candidate.ruleId);
        if (!rule && !established) return null;
        return <Candidate key={`${selected.start}:${candidate.ruleId}`} rule={rule} match={candidate} established={established}
          disabled={!established && !current && draft.links.length >= MAX_RULE_LINKS}
          onToggle={() => draft.onToggle({ start: selected.start, text: selected.text, targetRuleId: candidate.ruleId })} />;
      })}</ul>
    </section>}
  </div>;
};
