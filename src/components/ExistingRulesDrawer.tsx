import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useLocalRuleFilters } from '../hooks/useRuleFilters';
import { closestDraft, type DraftRule } from '../lib/ruleSimilarity';
import type { RuleCard } from '../shared/types';
import { useWorkspaceBrowserBack } from '../workspace/useWorkspaceBrowserBack';
import { TagFilterRow } from './FilterRows';
import { useDialogScrollLock } from './useDialogScrollLock';
import { RuleLinkDrawerContent, type RuleLinkDraft } from './RuleLinkDrawerContent';

const NO_CLASSIFICATION_TAGS: never[] = [];
const NO_RULES: RuleCard[] = [];
const NO_DRAFTS: DraftRule[] = [];
/** A rightward swipe this far, and more sideways than up or down, closes the drawer. */
const SWIPE_CLOSE_DISTANCE = 60;
const SWIPE_SLOP = 8;
/** Below this many rules the tag row is enough; a search box would only take room. */
const SEARCH_FROM = 9;

const clearDrag = (layer: HTMLElement, closing = false) => {
  delete layer.dataset.dragging;
  if (closing) return;
  layer.style.removeProperty('--existing-rules-offset');
  layer.style.removeProperty('--existing-rules-progress');
};

/** Shows the selected game's loaded rules for comparison or linking. */
export const ExistingRulesDrawer = ({ open, gameName, rules, drafts = NO_DRAFTS, linkDraft, opener, onClose }: {
  open: boolean;
  gameName: string;
  rules: RuleCard[];
  drafts?: DraftRule[];
  linkDraft?: RuleLinkDraft;
  opener?: RefObject<HTMLElement | null>;
  onClose(): void;
}) => {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const swipe = useRef<{ pointerId: number; x: number; y: number; width: number; offset: number | null } | undefined>(undefined);
  const suppressSwipeClick = useRef(false);
  const [present, setPresent] = useState(open);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const filters = useLocalRuleFilters(linkDraft ? NO_RULES : rules, NO_CLASSIFICATION_TAGS);
  useWorkspaceBrowserBack({ active: open, onBack: onClose, lockScroll: false });
  useDialogScrollLock(open || present);

  useLayoutEffect(() => {
    swipe.current = undefined;
    if (open) {
      if (layerRef.current) clearDrag(layerRef.current);
      suppressSwipeClick.current = false;
      setPresent(true);
      return;
    }
    if (layerRef.current) clearDrag(layerRef.current, true);
    const animations = drawerRef.current?.getAnimations?.() ?? [];
    if (!animations.length) {
      setPresent(false);
      return;
    }
    let closing = true;
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (closing) setPresent(false);
    });
    return () => { closing = false; };
  }, [open]);

  // Focus the drawer within the opening tap, and hand focus back to the opener when it closes.
  useLayoutEffect(() => {
    if (!open) return;
    previousFocus.current = opener?.current ?? (document.activeElement as HTMLElement | null);
    titleRef.current?.focus({ preventScroll: true });
  }, [open, opener]);
  useLayoutEffect(() => {
    // Restore focus to a parent dialog once the closing layer has left the DOM.
    if (open || (opener && present)) return;
    const target = previousFocus.current;
    previousFocus.current = null;
    if (!opener) {
      target?.focus({ preventScroll: true });
    } else if (target) {
      const frame = window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
      return () => window.cancelAnimationFrame(frame);
    }
  }, [open, opener, present]);
  useEffect(() => {
    const panel = drawerRef.current;
    if (!open || !panel) return;
    // Cancel the native touch gesture once the pointer has committed to a horizontal drag.
    const preventDragDefault = (event: TouchEvent) => {
      const gesture = swipe.current;
      if (gesture && gesture.offset !== null && event.touches.length === 1 && event.cancelable) event.preventDefault();
    };
    panel.addEventListener('touchmove', preventDragDefault, { passive: false });
    return () => panel.removeEventListener('touchmove', preventDragDefault);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, [open]);

  // With a draft, every rule is ordered by how much of the draft it covers, closest first, so a
  // reworded duplicate rises even below the flag; ties and an empty draft keep the importance order.
  const listed = useMemo(() => {
    const scored = filters.visibleRules.map((rule, order) => ({
      rule, order, match: closestDraft({ ...rule, tags: rule.tags.map((tag) => tag.name) }, drafts),
    }));
    return scored.sort((left, right) => (right.match?.score ?? -1) - (left.match?.score ?? -1) || left.order - right.order);
  }, [filters.visibleRules, drafts]);

  if (!open && !present) return null;

  const beginSwipe = (event: PointerEvent<HTMLElement>) => {
    if (!open || event.pointerType !== 'touch') return;
    if (!event.isPrimary) {
      swipe.current = undefined;
      if (layerRef.current) clearDrag(layerRef.current);
      return;
    }
    if (event.target instanceof Element && event.target.closest('input, [data-drag-scroll]')) return;
    swipe.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, width: event.currentTarget.offsetWidth, offset: null };
  };
  const moveSwipe = (event: PointerEvent<HTMLElement>) => {
    const gesture = swipe.current;
    const layer = layerRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !layer) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (gesture.offset === null) {
      if (Math.hypot(dx, dy) <= SWIPE_SLOP) return;
      if (dx <= SWIPE_SLOP || Math.abs(dy) >= dx) {
        swipe.current = undefined;
        return;
      }
      suppressSwipeClick.current = true;
      layer.dataset.dragging = '';
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    gesture.offset = Math.max(0, Math.min(gesture.width, dx));
    layer.style.setProperty('--existing-rules-offset', `${gesture.offset}px`);
    layer.style.setProperty('--existing-rules-progress', `${gesture.offset / gesture.width}`);
  };
  const endSwipe = (event: PointerEvent<HTMLElement>) => {
    const gesture = swipe.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    swipe.current = undefined;
    if (gesture.offset === null || !layerRef.current) return;
    const closing = event.type === 'pointerup' && gesture.offset >= SWIPE_CLOSE_DISTANCE;
    clearDrag(layerRef.current, closing);
    if (closing) onClose();
  };
  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <div ref={layerRef} className="existing-rules-layer" data-open={open}
    onPointerDownCapture={(event) => { if (event.isPrimary) suppressSwipeClick.current = false; }}
    onClickCapture={(event) => {
      if (!suppressSwipeClick.current || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {/* Closing on click, not on press, keeps the tap from also landing on the form underneath. */}
    <div className="existing-rules-backdrop" role="presentation" onClick={open ? onClose : undefined} />
    <aside ref={drawerRef} className="existing-rules-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} inert={!open}
      onPointerDown={beginSwipe} onPointerMove={moveSwipe} onPointerUp={endSwipe} onPointerCancel={endSwipe}
      onLostPointerCapture={(event) => { if (event.target === event.currentTarget) endSwipe(event); }}>
      <header className="existing-rules-header">
        <div className="existing-rules-title">
          <h2 id={titleId} ref={titleRef} tabIndex={-1}>{linkDraft ? '加入關聯規則' : `${gameName}・既有 ${rules.length} 條規則`}</h2>
          <button type="button" className="existing-rules-close" aria-label="關閉" onClick={onClose}>✕</button>
        </div>
        {linkDraft ? <p className="existing-rules-hint">{gameName}</p> : <>
        <p className="existing-rules-hint">點一下展開完整內容；草稿不會離開這一頁</p>
        {rules.length >= SEARCH_FROM && <input type="search" className="existing-rules-search" value={filters.ruleQuery}
          onChange={(event) => filters.setRuleQuery(event.target.value)} placeholder="在既有規則中搜尋…" aria-label="在既有規則中搜尋" />}
        <TagFilterRow options={filters.tagOptions} hasActiveFilters={filters.hasActiveFilters} onToggle={filters.toggleTag} onClear={filters.clearAllFilters} />
        </>}
      </header>
      {linkDraft ? <RuleLinkDrawerContent key={linkDraft.id} draft={linkDraft} rules={rules} /> : <ul className="existing-rules-list">
        {listed.length === 0 && <li className="existing-rules-empty">沒有符合條件的規則。</li>}
        {listed.map(({ rule, match }) => <li key={rule.id}>
          <button type="button" className="existing-rule" aria-expanded={expanded.has(rule.id)} onClick={() => toggle(rule.id)}>
            {match?.similar && <span className="existing-rule-similar">可能與第 {match.draftIndex + 1} 條相似</span>}
            <span className="existing-rule-statement">{rule.statement}</span>
            {expanded.has(rule.id) && rule.details && <span className="existing-rule-details"><strong>補充說明</strong>　{rule.details}</span>}
            {rule.tags.length > 0 && <span className="existing-rule-tags">{rule.tags.map((tag) => `#${tag.name}`).join(' ')}</span>}
          </button>
        </li>)}
      </ul>}
    </aside>
  </div>;
};
