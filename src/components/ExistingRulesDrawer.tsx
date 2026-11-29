import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { DraftRule } from '../lib/ruleSimilarity';
import type { RuleCard } from '../shared/types';
import { useWorkspaceBrowserBack } from '../workspace/useWorkspaceBrowserBack';
import { ExistingRulesComparison } from './ExistingRulesComparison';
import { useDialogScrollLock } from './useDialogScrollLock';
import { RuleLinkDrawerContent, type RuleLinkDraft } from './RuleLinkDrawerContent';

const NO_DRAFTS: DraftRule[] = [];
/** A rightward swipe this far, and more sideways than up or down, closes the drawer. */
const SWIPE_CLOSE_DISTANCE = 60;
const SWIPE_SLOP = 8;

const clearDrag = (layer: HTMLElement, closing = false) => {
  delete layer.dataset.dragging;
  if (closing) return;
  layer.style.removeProperty('--existing-rules-offset');
  layer.style.removeProperty('--existing-rules-progress');
};

/** Shows the selected game's loaded rules for comparison or linking. */
export const ExistingRulesDrawer = ({ open, gameId, gameName, rules, drafts = NO_DRAFTS, linkDraft, opener, onClose }: {
  open: boolean;
  gameId: string | undefined;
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
  const [session, setSession] = useState({ open, number: 0 });
  // Keep the content through the exit animation, but start fresh on every opening, even mid-exit.
  if (session.open !== open) setSession({ open, number: session.number + Number(open) });
  const contentKey = JSON.stringify([session.number, gameId, linkDraft?.id]);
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
  }, [open, opener]);
  useLayoutEffect(() => {
    if (open) titleRef.current?.focus({ preventScroll: true });
  }, [open, contentKey]);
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
  const heading = <div className="existing-rules-title">
    <h2 id={titleId} ref={titleRef} tabIndex={-1}>{linkDraft ? '加入關聯規則' : `${gameName}・既有 ${rules.length} 條規則`}</h2>
    <button type="button" className="existing-rules-close" aria-label="關閉" onClick={onClose}>✕</button>
  </div>;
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
      <Fragment key={contentKey}>
        {linkDraft ? <>
          <header className="existing-rules-header">{heading}<p className="existing-rules-hint">{gameName}</p></header>
          <RuleLinkDrawerContent draft={linkDraft} rules={rules} />
        </> : <ExistingRulesComparison heading={heading} rules={rules} drafts={drafts} />}
      </Fragment>
    </aside>
  </div>;
};
