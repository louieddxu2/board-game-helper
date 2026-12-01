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

export const RuleCardBody = ({ rule, searchPattern, previewLines, toggleProps = {}, ruleLinkTarget, onRuleLinkNavigate, onCollapse }: {
  rule: RuleCard;
  searchPattern?: RegExp;
  previewLines?: number;
  toggleProps?: TextToggleProps;
  ruleLinkTarget?: (targetRuleId: string) => RelatedRuleTarget | undefined;
  onRuleLinkNavigate?: () => void;
  onCollapse?: () => void;
}) => {
  const { bodyRef, truncated } = useRulePreview(previewLines, JSON.stringify([rule.statement, rule.commonMistake, rule.details]));
  const textClass = toggleProps.onClick ? ' rule-toggle-text' : '';
  const { trigger, preview, ...previewControls } = useRelatedRulePreview(onRuleLinkNavigate);
  const metrics = previewLines ? <span className="rule-preview-metrics" aria-hidden="true" /> : null;
  const links = ruleLinkTarget ? locateRuleLinks(rule.statement, rule.ruleLinks).flatMap(link => {
    const target = ruleLinkTarget(link.targetRuleId);
    return target ? [{ ...link, target }] : [];
  }) : [];
  let cursor = 0;
  const statement = links.length ? <>{links.map(({ start, text, target }) => {
    const before = rule.statement.slice(cursor, start);
    cursor = start + text.length;
    return <Fragment key={start}>{markRuleMatches(before, searchPattern)}<Link className="rule-statement-link rule-statement-related" to={target.href}
      {...trigger(target, text, start)}>{markRuleMatches(text, searchPattern)}</Link></Fragment>;
  })}{markRuleMatches(rule.statement.slice(cursor), searchPattern)}</> : markRuleMatches(rule.statement, searchPattern);
  const content = <>
    <div className="rule-statement-section">
      <p className={`statement-text${textClass}`} {...(links.length ? { onClick: toggleProps.onClick } : toggleProps)}>{statement}{metrics}</p>
      {links.length > 0 && onCollapse && <button type="button" className="text-action" aria-expanded="true" onClick={onCollapse}>收合規則</button>}
      {preview && links.some(link => link.start === preview.start && link.target.rule.id === preview.target.rule.id)
        && <RelatedRulePreview {...previewControls} preview={preview} />}
    </div>
    {rule.commonMistake && <div className="mistake">
      <strong className="mistake-badge"><span>{zhTWCopy.terms.mistakeSituation.slice(0, 2)}<br />{zhTWCopy.terms.mistakeSituation.slice(2)}</span></strong>
      <p className={`mistake-text${textClass}`} {...toggleProps}>{markRuleMatches(rule.commonMistake, searchPattern)}{metrics}</p>
    </div>}
    {rule.details && <div className="rule-details-note">
      <strong className="details-badge"><span>補充<br />說明</span></strong>
      <p className={`details-text${textClass}`} {...toggleProps}>{markRuleMatches(rule.details, searchPattern)}{metrics}</p>
    </div>}
  </>;

  if (!previewLines) return content;
  return <>
    <div className="rule-card-preview" ref={bodyRef}>{content}</div>
    {truncated && <small className="rule-card-preview-hint">內容未完，點按卡片查看完整規則</small>}
  </>;
};
