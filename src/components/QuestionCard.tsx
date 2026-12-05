import { contentLines, copyLines } from '../lib/ruleClipboard';
import type { UncertainRule } from '../shared/types';
import { ContentCard } from './ContentCard';
import { expandedTextToggle } from './RuleCard';
import { ContentCardBody, type ContentCardNote } from './RuleCardBody';
import { UNCERTAIN_RULE_PREFERENCE_LABEL } from './UncertainRuleFields';

const formatDate = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export const checkStatusLabel = (question: Pick<UncertainRule, 'checkedAt'>) =>
  question.checkedAt === null ? '沒查過BGG' : `已查過BGG無答案・${formatDate(question.checkedAt)}`;

const questionNotes = (question: UncertainRule): ContentCardNote[] => [
  ...(question.tableRuling ? [{ className: 'rule-details-note question-ruling-note', badgeClassName: 'details-badge', textClassName: 'details-text',
    badge: ['傾向', '玩法'] as [string, string], text: question.tableRuling }] : []),
  ...(question.details ? [{ className: 'rule-details-note', badgeClassName: 'details-badge', textClassName: 'details-text',
    badge: ['補充', '說明'] as [string, string], text: question.details }] : []),
];

const questionLines = (question: UncertainRule, gameName?: string) => contentLines([
  ...(gameName?.trim() ? [gameName.trim()] : []),
  `❓ ${question.question}`,
  ...(question.tableRuling ? [`🤔 ${UNCERTAIN_RULE_PREFERENCE_LABEL}：${question.tableRuling}`] : []),
  ...(question.details ? [`🔍 ${question.details}`] : []),
]);

/** An uncertain question in the same card as a rule; only the vote differs, a play poll instead of 重要！. */
export const QuestionCard = ({ question, gameName, englishName, gameHref, hideTitle, previewLines, pollOpen = false, onPoll, onEdit, onToggleExpanded }: {
  question: UncertainRule;
  gameName?: string;
  englishName?: string;
  gameHref?: string;
  hideTitle?: boolean;
  previewLines?: number;
  pollOpen?: boolean;
  onPoll?: () => void;
  onEdit?: () => void;
  onToggleExpanded?: () => void;
}) => <ContentCard
  anchorId={`question-${question.id}`}
  noun="問題"
  statement={question.question}
  gameName={gameName}
  englishName={englishName}
  gameHref={gameHref}
  hideTitle={hideTitle}
  editions={question.editionNotes ?? []}
  players={question.playerCounts?.length ? `${question.playerCounts.join('、')} 人` : undefined}
  reviewStatus={question.reviewStatus}
  onEdit={onEdit}
  onToggleExpanded={onToggleExpanded}
  body={<ContentCardBody noun="問題" statement={question.question} notes={questionNotes(question)} previewLines={previewLines}
    toggleProps={expandedTextToggle(onToggleExpanded)} onCollapse={onToggleExpanded} />}
  source={<div className="rule-source" aria-label="查證狀態">
    <span className={question.checkedAt === null ? 'rule-source-entry unverified' : 'rule-source-entry'}>
      <span className="rule-source-title">查證</span>{' '}
      <span className="rule-source-value">{checkStatusLabel(question)}</span>
    </span>
  </div>}
  vote={onPoll && <button type="button" className={pollOpen ? 'importance-button poll-vote-button active' : 'importance-button poll-vote-button'}
    aria-expanded={pollOpen} onClick={(event) => { event.stopPropagation(); onPoll(); }}>
    <span className="importance-action-copy"><strong>玩法投票</strong></span>
  </button>}
  shareText={questionLines(question, gameName).join('\n')}
  copyContent={(url) => copyLines(questionLines(question, gameName), url)}
/>;
