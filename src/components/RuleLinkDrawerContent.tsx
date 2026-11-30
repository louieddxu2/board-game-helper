import { Fragment, useRef, useState } from 'react';
import type { RuleLinkCandidate, RuleLinkSuggestion } from '../lib/ruleLinkSuggestions';
import { MAX_RULE_LINKS, type RuleLink } from '../shared/ruleLinks';
import type { RuleCard } from '../shared/types';
import { markRuleMatches } from './CompactRuleSearch';
import zhTWCopy from '../content/zh-TW.json';

export interface RuleLinkDraft {
  id: string;
  number?: number;
  statement: string;
  links: readonly RuleLink[];
  suggestions: readonly RuleLinkSuggestion[];
  onToggle(link: RuleLink): void;
}

const matchPattern = (text?: string) => text && new RegExp(`(${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'iu');

const Candidate = ({ rule, match, established, replacing, disabled, onToggle }: {
  rule?: RuleCard; match: RuleLinkCandidate; established: boolean; replacing: boolean; disabled: boolean; onToggle(): void;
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
      {established ? (rule ? '已建立' : '移除') : replacing ? '改連到這條' : '建立'}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d={established ? 'm5 12 4 4L19 6' : 'm10 13 4-4m-5 7-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m0 6a3 3 0 0 0 4 0l4-4a3 3 0 0 0-4-4l-1 1'} />
      </svg>
    </button>
  </li>;
};

export const RuleLinkDrawerContent = ({ draft, rules }: { draft: RuleLinkDraft; rules: readonly RuleCard[] }) => {
  const pickerRef = useRef<HTMLDivElement>(null);
  const [selectedStart, setSelectedStart] = useState<number>();
  const selected = draft.suggestions.find(suggestion => suggestion.start === selectedStart) ?? draft.suggestions[0];
  const getLink = (start: number) => draft.links.find(link => link.start === start);
  const selectGroup = (start: number) => {
    setSelectedStart(start);
    const picker = pickerRef.current;
    const group = picker?.querySelector<HTMLElement>(`[data-rule-link-start="${start}"]`);
    if (!picker || !group) return;
    const view = picker.getBoundingClientRect();
    const bounds = group.getBoundingClientRect();
    if (bounds.top < view.top || bounds.bottom > view.bottom) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      picker.scrollBy({ top: bounds.top - view.top - 10, behavior: reducedMotion ? 'instant' : 'smooth' });
    }
  };
  let cursor = 0;
  const heading = draft.number === undefined ? '目前規則' : `第 ${draft.number} 條草稿`;
  return <div className="rule-link-picker">
    <section className="rule-link-draft-preview" aria-label={heading}>
      <h3>{heading}</h3>
      <p>{draft.suggestions.map(({ start, text }, index) => {
        const before = draft.statement.slice(cursor, start);
        cursor = start + text.length;
        const linked = Boolean(getLink(start));
        return <Fragment key={start}>{before}<button type="button" className="rule-link-term" aria-pressed={selected?.start === start}
          aria-label={`${index + 1} ${text}${linked ? '，已建立連結' : ''}`} onClick={() => selectGroup(start)}>
          <span className="rule-statement-related">{text}</span><small aria-hidden="true">{index + 1}{linked && '✓'}</small>
        </button></Fragment>;
      })}{draft.statement.slice(cursor)}</p>
    </section>
    <div ref={pickerRef} className="existing-rules-list rule-link-groups">
      {draft.suggestions.map(({ start, text, candidates }, index) => {
        const current = getLink(start);
        return <section key={start} className="rule-link-group" data-rule-link-start={start} data-selected={selected?.start === start}>
          <h3 className="rule-link-picker-heading"><span aria-hidden="true">{index + 1}</span>{text}</h3>
          <ul className="rule-link-candidates">{candidates.map(candidate => {
            const established = current?.targetRuleId === candidate.ruleId;
            const rule = rules.find(item => item.id === candidate.ruleId);
            if (!rule && !established) return null;
            return <Candidate key={candidate.ruleId} rule={rule} match={candidate} established={established} replacing={Boolean(current)}
              disabled={!established && !current && draft.links.length >= MAX_RULE_LINKS}
              onToggle={() => draft.onToggle({ start, text, targetRuleId: candidate.ruleId })} />;
          })}</ul>
        </section>;
      })}
    </div>
  </div>;
};
