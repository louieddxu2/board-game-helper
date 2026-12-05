import { useContext, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ToastContext } from '../context/ToastContext';
import type { ContributionReviewStatus } from '../shared/types';
import { markRuleMatches } from './CompactRuleSearch';
import { useWrappedTitle } from './useWrappedTitle';
import { useTagsOwnRow } from './useTagsOwnRow';

/**
 * The one card every recorded item uses, a rule or an uncertain question alike. Callers supply
 * the body text, the source line and the vote; header, chips, tags, copy and share are shared.
 */
export interface ContentCardProps {
  /** The element id, which is also the hash that opens this item on its game page. */
  anchorId: string;
  /** What the item is called in labels and toasts, such as 規則 or 問題. */
  noun: string;
  /** The item's first line, for the hidden open link's label. */
  statement: string;
  gameName?: string;
  englishName?: string;
  gameHref?: string;
  hideTitle?: boolean;
  searchPattern?: RegExp;
  editions: string[];
  players?: string;
  onEditionClick?: (edition: string) => void;
  onPlayersClick?: () => void;
  tags?: { id: string; name: string; unresolved?: boolean }[];
  onTagClick?: (tag: string) => void;
  createdByNickname?: string;
  editedByNicknames?: string[];
  reviewStatus?: ContributionReviewStatus;
  reviewedByNickname?: string;
  onEdit?: () => void;
  onToggleExpanded?: () => void;
  body: ReactNode;
  source: ReactNode;
  /** The only part that differs between item types: rules take an importance vote, questions a play poll. */
  vote?: ReactNode;
  /** Plain lines for sharing; copying also writes them as linked rich text. */
  shareText: string;
  copyContent: (url: string) => Promise<'rich' | 'plain'>;
}

export const ContentCard = ({
  anchorId, noun, statement, gameName, englishName, gameHref, hideTitle = false, searchPattern,
  editions, players, onEditionClick, onPlayersClick, tags = [], onTagClick,
  createdByNickname, editedByNicknames, reviewStatus, reviewedByNickname, onEdit, onToggleExpanded,
  body, source, vote, shareText, copyContent,
}: ContentCardProps) => {
  const navigate = useNavigate();
  const toastState = useContext(ToastContext);
  const showToast = toastState?.showToast ?? (() => undefined);
  const hasCredits = Boolean(createdByNickname || editedByNicknames?.length);
  const hasReviewMeta = (reviewStatus ?? 'not_required') !== 'not_required';
  const itemHref = gameHref ? `${gameHref}#${encodeURIComponent(anchorId)}` : undefined;
  const itemUrl = () => `${window.location.origin}${gameHref ? `${gameHref}#${anchorId}` : `${window.location.pathname}#${anchorId}`}`;

  // A phone opens its own share sheet; elsewhere, or when the sheet fails, the same text and
  // the link are copied. The text matches the copied body, led by the game name.
  const share = (event: React.MouseEvent) => {
    event.stopPropagation();
    const url = itemUrl();
    const copyShare = () => navigator.clipboard.writeText(`${shareText}\n${url}`).then(() => {
      showToast(`已複製這${noun === '問題' ? '題' : '條'}${noun}的內文與連結 🔗`, 'info');
    }).catch(() => {
      showToast('無法複製，請確認瀏覽器的剪貼簿權限', 'error');
    });
    if (typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches) {
      void navigator.share({ title: gameName ?? document.title, text: shareText, url }).catch((error: unknown) => {
        // Closing the sheet is a choice, not a failure.
        if ((error as { name?: string } | null)?.name !== 'AbortError') void copyShare();
      });
      return;
    }
    void copyShare();
  };

  const copy = (event: React.MouseEvent) => {
    event.stopPropagation();
    void copyContent(itemUrl()).then((format) => {
      showToast(format === 'rich' ? '已複製內文，支援格式的貼上可保留原文連結' : '已複製純文字內文', 'info');
    }).catch(() => {
      showToast('無法複製，請確認瀏覽器的剪貼簿權限', 'error');
    });
  };

  const handleCardClick = (event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest('button, a, input, textarea, select, label')) return;
    if (itemHref) navigate(itemHref);
  };

  const titleText = !hideTitle && gameHref && gameName ? `${gameName}${englishName ? ` (${englishName})` : ''}` : undefined;
  const [titleRef, titleWrapped] = useWrappedTitle<HTMLHeadingElement>(titleText);
  const [tagsRef, tagsOwnRow] = useTagsOwnRow<HTMLDivElement>(titleRef, `${titleText ?? ''}|${tags.map((tag) => tag.name).join('|')}`);
  const hasHeader = Boolean(titleText || editions.length || players || tags.length || hasCredits || hasReviewMeta || onEdit);

  return (
    <article className={gameHref ? 'rule-card clickable' : 'rule-card'} id={anchorId} onClick={onToggleExpanded ? undefined : handleCardClick}>
      {hideTitle && itemHref && <Link className="rule-open-link" to={itemHref} aria-label={`查看完整${noun}：${gameName ? `${gameName}，` : ''}${statement}`} onClick={(event) => event.stopPropagation()} />}
      {hasHeader && <div className={titleWrapped ? 'rule-card-header title-wrapped' : 'rule-card-header'}>
        {(hasCredits || hasReviewMeta || onEdit) && <div className="rule-card-header-actions">
          {(hasCredits || hasReviewMeta) && (
            <small className="rule-credits" aria-label={`${noun}作者資訊`}>
              {createdByNickname && <span>建立：{createdByNickname}</span>}
              {Boolean(editedByNicknames?.length) && <span className="rule-credit-secondary">修改：{editedByNicknames!.join('、')}</span>}
              {reviewStatus === 'pending' && <span>未審核</span>}
              {reviewStatus === 'reviewed' && <span className="rule-credit-secondary">{reviewedByNickname ? `審核：${reviewedByNickname}` : '審核完成'}</span>}
            </small>
          )}
          {onEdit && <button type="button" className="text-action edit-btn" onClick={(event) => { event.stopPropagation(); onEdit(); }}>編輯</button>}
        </div>}
        <div className="rule-card-title-group">
          {titleText && <h3 className="rule-game-title" ref={titleRef}>
            <Link className="rule-title-link" to={gameHref!} onClick={(event) => event.stopPropagation()}>{titleText}</Link>
          </h3>}
          <div className="rule-attributes">
            {editions.map((edition) => onEditionClick
              ? <button type="button" className="attr-chip edition-chip" key={edition} onClick={(event) => { event.stopPropagation(); onEditionClick(edition); }}>
                <span>📦 {markRuleMatches(edition, searchPattern)}</span>
              </button>
              : <span className="attr-chip edition-chip" key={edition}><span>📦 {markRuleMatches(edition, searchPattern)}</span></span>)}
            {players && (onPlayersClick
              ? <button type="button" className="attr-chip player-chip" onClick={(event) => { event.stopPropagation(); onPlayersClick(); }}>
                <span>👥 {markRuleMatches(players, searchPattern)}</span>
              </button>
              : <span className="attr-chip player-chip"><span>👥 {markRuleMatches(players, searchPattern)}</span></span>)}
          </div>
          {tags.length > 0 && <div ref={tagsRef} className={tagsOwnRow ? 'rule-tags rule-tags-own-row' : 'rule-tags'} aria-label="主題標籤">
            {tags.map((tag) => onTagClick && !tag.unresolved
              ? <button type="button" className="tag-chip" key={tag.id} onClick={(event) => { event.stopPropagation(); onTagClick(tag.name); }}>
                <span>#{markRuleMatches(tag.name, searchPattern)}</span>
              </button>
              : <span className="tag-chip" key={tag.id}><span>#{markRuleMatches(tag.name, searchPattern)}</span></span>)}
          </div>}
        </div>
      </div>}

      {body}

      <div className="rule-card-footer">
        {source}
        <div className="rule-card-footer-actions">
          {vote}
          <button type="button" className="icon-action-button" onClick={copy} title="複製內文，支援格式的貼上可保留原文連結" aria-label="複製內文">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <rect x="8" y="8" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M16 8V6.5A1.5 1.5 0 0 0 14.5 5h-8A1.5 1.5 0 0 0 5 6.5v8A1.5 1.5 0 0 0 6.5 16H8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
          <button type="button" className="icon-action-button" onClick={share} title={`分享這${noun === '問題' ? '題' : '條'}${noun}`} aria-label={`分享此${noun}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="6" cy="12" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="17.5" cy="6" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="17.5" cy="18" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="m8 11 7.4-4M8 13l7.4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
    </article>
  );
};
