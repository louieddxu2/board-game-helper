import { useRef } from 'react';
import type { RuleCard as RuleCardType } from '../shared/types';
import { getRuleEditions } from '../lib/editionOptions';
import { RuleCardBody } from './RuleCardBody';
import { CompactRuleText, markRuleMatches, useCompactSearchExcerpt } from './CompactRuleSearch';
import { searchPlayerLabel } from '../lib/ruleSearch';
import { RuleCardSource } from './RuleCardSource';
import { buildRuleShareText, copyRuleContent } from '../lib/ruleClipboard';
import { ContentCard } from './ContentCard';
import type { RelatedRuleTarget } from './useRelatedRulePreview';

export interface RuleCardProps {
  rule: RuleCardType;
  searchPattern?: RegExp;
  gameName?: string;
  englishName?: string;
  gameHref?: string;
  showGameContext?: boolean;
  onEdit?: () => void;
  onTagClick?: (tag: string) => void;
  onPlayerCountsClick?: (counts: number[]) => void;
  onEditionClick?: (edition: string) => void;
  onToggleExpanded?: () => void;
  importanceVoted?: boolean;
  importanceSaving?: boolean;
  onToggleImportance?: () => void;
  previewLines?: number;
  /** Leaves the game name to the surrounding game tabs; a link that appears on keyboard focus still opens the rule. */
  hideTitle?: boolean;
  ruleLinkTarget?: (targetRuleId: string) => RelatedRuleTarget | undefined;
  onRuleLinkNavigate?: () => void;
}

const toggleFromKeyboard = (event: React.KeyboardEvent<HTMLParagraphElement>, onToggle: () => void) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onToggle();
};

export const expandedTextToggle = (onToggleExpanded?: () => void) => onToggleExpanded ? {
  role: 'button' as const,
  tabIndex: 0,
  'aria-expanded': true,
  onClick: onToggleExpanded,
  onKeyDown: (event: React.KeyboardEvent<HTMLParagraphElement>) => toggleFromKeyboard(event, onToggleExpanded),
} : {};

export const RuleCard = ({
  rule,
  searchPattern,
  gameName,
  englishName,
  gameHref,
  showGameContext,
  onEdit,
  onTagClick,
  onPlayerCountsClick,
  onEditionClick,
  onToggleExpanded,
  importanceVoted = false,
  importanceSaving = false,
  onToggleImportance,
  previewLines,
  hideTitle = false,
  ruleLinkTarget,
  onRuleLinkNavigate,
}: RuleCardProps) => {
  const players = searchPlayerLabel(rule.playerCounts ?? [], searchPattern);
  const shouldShowGameContext = showGameContext ?? Boolean(gameName || englishName || gameHref);
  const effectiveGameName = shouldShowGameContext ? gameName || (rule as any).gameName : undefined;
  const effectiveGameSlug = shouldShowGameContext
    ? (gameHref ? gameHref.replace('/games/', '') : undefined) || (rule as any).gameSlug
    : undefined;
  const effectiveGameHref = shouldShowGameContext
    ? gameHref || (effectiveGameSlug ? `/games/${effectiveGameSlug}` : undefined)
    : undefined;
  const effectiveEnglishName = shouldShowGameContext ? englishName || (rule as any).englishName : undefined;
  const shareGameName = gameName || (rule as any).gameName;

  return <ContentCard
    anchorId={`rule-${rule.id}`}
    noun="規則"
    statement={rule.statement}
    gameName={effectiveGameName}
    englishName={effectiveEnglishName}
    gameHref={effectiveGameHref}
    hideTitle={hideTitle}
    searchPattern={searchPattern}
    editions={getRuleEditions(rule)}
    players={players}
    onEditionClick={onEditionClick}
    onPlayersClick={onPlayerCountsClick ? () => onPlayerCountsClick(rule.playerCounts!) : undefined}
    tags={rule.tags}
    onTagClick={onTagClick}
    createdByNickname={rule.createdByNickname}
    editedByNicknames={rule.editedByNicknames}
    reviewStatus={rule.reviewStatus}
    reviewedByNickname={rule.reviewedByNickname}
    onEdit={onEdit}
    onToggleExpanded={onToggleExpanded}
    body={<RuleCardBody rule={rule} searchPattern={searchPattern} previewLines={previewLines} toggleProps={expandedTextToggle(onToggleExpanded)}
      ruleLinkTarget={ruleLinkTarget} onRuleLinkNavigate={onRuleLinkNavigate} onCollapse={onToggleExpanded} />}
    source={<RuleCardSource sourceLabel={rule.sourceLabel} sourceLinks={rule.sourceLinks} />}
    vote={(onToggleImportance || (rule.importanceCount ?? 0) > 0) && (onToggleImportance ? <button
      type="button"
      className={importanceVoted ? 'importance-button active' : 'importance-button'}
      aria-pressed={importanceVoted}
      aria-label={`${importanceVoted ? '取消重要標記' : '將這條規則標為重要'}，目前 ${rule.importanceCount ?? 0}`}
      aria-busy={importanceSaving || undefined}
      disabled={importanceSaving}
      onClick={(event) => { event.stopPropagation(); onToggleImportance(); }}
      title={importanceVoted ? '取消重要標記' : '將這條規則標為重要'}
    >
      <span className="importance-action-copy" aria-hidden="true">
        <strong>重要！</strong>
        <span className="importance-feedback">
          {importanceVoted ? <svg className="importance-selection-mark" viewBox="0 0 18 16" focusable="false">
            <path d="m2 8 5 5L16 2" />
          </svg> : <span className="importance-increment">+1</span>}
        </span>
      </span>
      <span className="importance-tally" aria-hidden="true"><strong>{rule.importanceCount ?? 0}</strong></span>
    </button> : <span className="importance-count" aria-label={`標記數量 ${rule.importanceCount ?? 0}`}>
      <strong>{rule.importanceCount ?? 0}</strong>
    </span>)}
    shareText={buildRuleShareText(rule, shareGameName)}
    copyContent={(url) => copyRuleContent(rule, url, shareGameName)}
  />;
};

export interface CompactRuleCardProps {
  rule: RuleCardType;
  searchPattern?: RegExp;
  onToggleExpanded: () => void;
}

export const CompactRuleCard = ({
  rule,
  searchPattern,
  onToggleExpanded,
}: CompactRuleCardProps) => {
  const ruleEditions = getRuleEditions(rule);
  const players = searchPlayerLabel(rule.playerCounts ?? [], searchPattern);
  const visibleFields = [rule.statement, rule.commonMistake, players, ...ruleEditions, ...rule.tags.map(tag => tag.name)];
  const showDetails = Boolean(searchPattern && rule.details && searchPattern.test(rule.details)
    && !visibleFields.some(value => value && searchPattern.test(value)));
  const secondText = showDetails ? rule.details : rule.commonMistake;
  const cardRef = useCompactSearchExcerpt(searchPattern, rule);
  const press = useRef<{ x: number; y: number; started: number; canceled: boolean } | null>(null);
  return (
    <button
      type="button"
      className="rule-card-compact"
      ref={cardRef}
      id={`rule-${rule.id}`}
      aria-label={`展開規則：${rule.statement}`}
      aria-describedby={`rule-${rule.id}-meta${secondText ? ` rule-${rule.id}-note` : ''}`}
      aria-expanded={false}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) {
          if (press.current) press.current.canceled = true;
          return;
        }
        press.current = { x: event.clientX, y: event.clientY, started: performance.now(), canceled: false };
      }}
      onPointerMove={(event) => {
        if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) press.current.canceled = true;
      }}
      onPointerUp={() => {
        if (press.current && performance.now() - press.current.started >= 500) press.current.canceled = true;
      }}
      onPointerCancel={() => { if (press.current) press.current.canceled = true; }}
      onContextMenu={() => { if (press.current) press.current.canceled = true; }}
      onClick={(event) => {
        const gesture = press.current;
        press.current = null;
        if (event.detail !== 0 && gesture?.canceled) return;
        onToggleExpanded();
      }}
    >
      <span className="compact-expand-hint" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </span>
      <span className="compact-rule-meta" id={`rule-${rule.id}-meta`}>
        {players && (
          <span className="compact-attribute"><span>👥 {markRuleMatches(players, searchPattern)}</span></span>
        )}
        {ruleEditions.map((edition) => (
          <span className="compact-attribute" key={edition}><span>📦 {markRuleMatches(edition, searchPattern)}</span></span>
        ))}
        {rule.tags.map((tag) => (
          <span className="compact-attribute compact-tag" key={tag.id}><span>#{markRuleMatches(tag.name, searchPattern)}</span></span>
        ))}
      </span>
      <span className="compact-rule-row compact-rule-correct">
        <strong aria-label="正確">✅</strong>
        <CompactRuleText text={rule.statement} pattern={searchPattern} />
      </span>
      {secondText && (
        <span className={`compact-rule-row ${showDetails ? 'compact-rule-details' : 'compact-rule-mistake'}`} id={`rule-${rule.id}-note`}>
          {showDetails ? <strong>補充說明</strong> : <strong aria-label="玩錯">❌</strong>}
          <CompactRuleText text={secondText} pattern={searchPattern} sentenceOnly={showDetails} />
        </span>
      )}
    </button>
  );
};
