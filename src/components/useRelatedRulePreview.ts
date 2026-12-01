import { useCallback, useEffect, useId, useRef, useState, type HTMLAttributes, type MouseEvent } from 'react';
import type { RuleCard } from '../shared/types';

export interface RelatedRuleTarget {
  rule: RuleCard;
  href: string;
}

export interface RelatedRulePreviewState {
  anchor: HTMLAnchorElement;
  start: number;
  line: number;
  term: string;
  target: RelatedRuleTarget;
  mode: 'hover' | 'keyboard' | 'touch';
  focusBody?: boolean;
}

const regularClick = (event: MouseEvent) => event.button === 0
  && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

const anchorLine = (anchor: HTMLAnchorElement, x: number, y: number) => Math.max(0,
  Array.from(anchor.getClientRects()).findIndex(box => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom));

type TouchPress = {
  anchor: HTMLAnchorElement;
  id: number;
  x: number;
  y: number;
  time: number;
  cancelled: boolean;
  tapped: boolean;
};

export const useRelatedRulePreview = (onNavigate?: () => void) => {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<RelatedRulePreviewState>();
  const timer = useRef<number | undefined>(undefined);
  const touchPress = useRef<TouchPress | undefined>(undefined);
  const restoringFocus = useRef(false);

  const clearTimer = useCallback(() => window.clearTimeout(timer.current), []);
  useEffect(() => clearTimer, [clearTimer]);

  const dismiss = useCallback(() => {
    clearTimer();
    setPreview(undefined);
  }, [clearTimer]);

  const scheduleHoverClose = () => {
    clearTimer();
    timer.current = window.setTimeout(() => setPreview(current => current?.mode === 'hover' ? undefined : current), 180);
  };

  useEffect(() => {
    if (!preview) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!preview.anchor.contains(event.target) && !panel.current?.contains(event.target)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (panel.current?.contains(document.activeElement)) {
        restoringFocus.current = true;
        preview.anchor.focus({ preventScroll: true });
        restoringFocus.current = false;
      }
      dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [dismiss, preview]);

  const jump = (event: MouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    if (!regularClick(event)) return;
    dismiss();
    onNavigate?.();
  };

  const trigger = (target: RelatedRuleTarget, term: string, start: number): HTMLAttributes<HTMLAnchorElement> => ({
    'aria-controls': preview?.start === start ? id : undefined,
    onPointerEnter: event => {
      if (event.pointerType !== 'mouse') return;
      clearTimer();
      const anchor = event.currentTarget;
      if (preview?.anchor === anchor) return;
      const line = anchorLine(anchor, event.clientX, event.clientY);
      timer.current = window.setTimeout(() => setPreview({ anchor, start, target, term, line, mode: 'hover' }), 200);
    },
    onPointerLeave: event => { if (event.pointerType === 'mouse') scheduleHoverClose(); },
    onPointerDown: event => {
      if (event.pointerType === 'touch' && !event.isPrimary) {
        if (touchPress.current) touchPress.current.cancelled = true;
        return;
      }
      touchPress.current = event.pointerType === 'touch' ? {
        anchor: event.currentTarget, id: event.pointerId, x: event.clientX, y: event.clientY,
        time: event.timeStamp, cancelled: false, tapped: false,
      } : undefined;
    },
    onPointerMove: event => {
      const press = touchPress.current;
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press.cancelled = true;
    },
    onPointerCancel: event => {
      if (touchPress.current?.id === event.pointerId) touchPress.current.cancelled = true;
    },
    onPointerUp: event => {
      const press = touchPress.current;
      if (press?.id === event.pointerId) press.tapped = !press.cancelled && event.timeStamp - press.time < 500;
    },
    onClick: event => {
      event.stopPropagation();
      if (!regularClick(event)) return;
      const anchor = event.currentTarget;
      const press = touchPress.current?.anchor === anchor ? touchPress.current : undefined;
      const native = event.nativeEvent as globalThis.PointerEvent & { sourceCapabilities?: { firesTouchEvents: boolean } };
      if (event.detail === 0 || (!press && native.pointerType !== 'touch' && !native.sourceCapabilities?.firesTouchEvents)) {
        jump(event);
        return;
      }
      event.preventDefault();
      touchPress.current = undefined;
      if (press && (!press.tapped || press.cancelled)) return;
      clearTimer();
      const line = anchorLine(anchor, event.clientX, event.clientY);
      setPreview(current => current?.mode === 'touch' && current.anchor === anchor ? undefined : { anchor, start, target, term, line, mode: 'touch' });
    },
    onFocus: event => {
      if (!event.currentTarget.matches(':focus-visible') || restoringFocus.current) return;
      clearTimer();
      setPreview({ anchor: event.currentTarget, start, target, term, line: 0, mode: 'keyboard' });
    },
    onBlur: event => {
      if (panel.current?.contains(event.relatedTarget)) return;
      const anchor = event.currentTarget;
      setPreview(current => current?.anchor === anchor && current.mode === 'keyboard' ? undefined : current);
    },
    onKeyDown: event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      clearTimer();
      setPreview({ anchor: event.currentTarget, start, target, term, line: 0, mode: 'keyboard', focusBody: true });
    },
  });

  return { id, panel, preview, trigger, dismiss, jump, clearTimer, scheduleHoverClose };
};
