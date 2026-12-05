import type { RuleCard } from '../shared/types';
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { locateRuleLinks } from '../shared/ruleLinks';
import zhTWCopy from '../content/zh-TW.json';
import { useRulePreview } from './useRulePreview';
import { markRuleMatches } from './CompactRuleSearch';
import { RelatedRulePreview } from './RelatedRulePreview';
import { useRelatedRulePreview, type RelatedRuleTarget } from './useRelatedRulePreview';

type TextToggleProps = React.HTMLAttributes<HTMLParagraphElement>;

/** One labelled note under the first line: a rule's mistake or notes, a question's preference or notes. */
export interface ContentCardNote {
  className: string;
  badgeClassName: string;
  badge: [string, string];
  textClassName: string;
  text: string;
}

export const ruleCardNotes = (rule: Pick<RuleCard, 'commonMistake' | 'details'>): ContentCardNote[] => [
  ...(rule.commonMistake ? [{ className: 'mistake', badgeClassName: 'mistake-badge', textClassName: 'mistake-text',
    badge: [zhTWCopy.terms.mistakeSituation.slice(0, 2), zhTWCopy.terms.mistakeSituation.slice(2)] as [string, string], text: rule.commonMistake }] : []),
  ...(rule.details ? [{ className: 'rule-details-note', badgeClassName: 'details-badge', textClassName: 'details-text',
    badge: ['補充', '說明'] as [string, string], text: rule.details }] : []),
];

export const RuleCardBody = ({ rule, ...props }: Omit<ContentCardBodyProps, 'statement' | 'ruleLinks' | 'notes' | 'noun'> & { rule: RuleCard }) =>
  <ContentCardBody {...props} noun="規則" statement={rule.statement} ruleLinks={rule.ruleLinks} notes={ruleCardNotes(rule)} />;

interface ContentCardBodyProps {
  noun: string;
  statement: string;
  ruleLinks?: RuleCard['ruleLinks'];
  notes: ContentCardNote[];
  searchPattern?: RegExp;
  previewLines?: number;
  toggleProps?: TextToggleProps;
  ruleLinkTarget?: (targetRuleId: string) => RelatedRuleTarget | undefined;
  onRuleLinkNavigate?: () => void;
  onCollapse?: () => void;
}

export const ContentCardBody = ({ noun, statement: text, ruleLinks, notes, searchPattern, previewLines, toggleProps = {}, ruleLinkTarget, onRuleLinkNavigate, onCollapse }: ContentCardBodyProps) => {
  const { bodyRef, truncated } = useRulePreview(previewLines, JSON.stringify([text, ...notes.map(note => note.text)]));
  const textClass = toggleProps.onClick ? ' rule-toggle-text' : '';
  const { trigger, preview, ...previewControls } = useRelatedRulePreview(onRuleLinkNavigate);
  const metrics = previewLines ? <span className="rule-preview-metrics" aria-hidden="true" /> : null;
  const links = ruleLinkTarget && ruleLinks ? locateRuleLinks(text, ruleLinks).flatMap(link => {
    const target = ruleLinkTarget(link.targetRuleId);
    return target ? [{ ...link, target }] : [];
  }) : [];
  let cursor = 0;
  const statement = links.length ? <>{links.map(({ start, text, target }) => {
    const before = text.slice(cursor, start);
    cursor = start + text.length;
    return <Fragment key={start}>{markRuleMatches(before, searchPattern)}<Link className="rule-statement-link rule-statement-related" to={target.href}
      {...trigger(target, text, start)}>{markRuleMatches(text, searchPattern)}</Link></Fragment>;
  })}{markRuleMatches(text.slice(cursor), searchPattern)}</> : markRuleMatches(text, searchPattern);
  const content = <>
    <div className="rule-statement-section">
      <p className={`statement-text${textClass}`} {...(links.length ? { onClick: toggleProps.onClick } : toggleProps)}>{statement}{metrics}</p>
      {links.length > 0 && onCollapse && <button type="button" className="text-action" aria-expanded="true" onClick={onCollapse}>收合規則</button>}
      {preview && links.some(link => link.start === preview.start && link.target.rule.id === preview.target.rule.id)
        && <RelatedRulePreview {...previewControls} preview={preview} />}
    </div>
    {notes.map(note => <div className={note.className} key={note.className}>
      <strong className={note.badgeClassName}><span>{note.badge[0]}<br />{note.badge[1]}</span></strong>
      <p className={`${note.textClassName}${textClass}`} {...toggleProps}>{markRuleMatches(note.text, searchPattern)}{metrics}</p>
    </div>)}
  </>;

  if (!previewLines) return content;
  return <>
    <div className="rule-card-preview" ref={bodyRef}>{content}</div>
    {truncated && <small className="rule-card-preview-hint">內容未完，點按卡片查看完整{noun}</small>}
  </>;
};
