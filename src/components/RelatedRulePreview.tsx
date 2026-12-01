import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import zhTWCopy from '../content/zh-TW.json';
import type { RelatedRulePreviewState } from './useRelatedRulePreview';

const margin = 8;
const arrowInset = 13;
const preferredWidth = 360;
const preferredHeight = 340;

const placePreview = (anchor: DOMRect, panel: HTMLDivElement, body: HTMLDivElement) => {
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + margin;
  const right = left - 2 * margin + (viewport?.width ?? document.documentElement.clientWidth);
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const header = document.querySelector('.site-header')?.getBoundingClientRect();
  const navigation = document.querySelector('.mobile-nav')?.getBoundingClientRect();
  const top = Math.max(viewportTop, header?.bottom ?? 0) + margin;
  const bottom = Math.min(viewportBottom, navigation?.height ? navigation.top : viewportBottom) - margin;
  if (anchor.bottom <= top - margin || anchor.top >= bottom + margin || anchor.right <= left || anchor.left >= right) return false;

  const width = Math.min(preferredWidth, right - left);
  const center = (anchor.left + anchor.right) / 2;
  const x = Math.max(left, Math.min(center - width / 2, right - width));
  panel.style.width = `${width}px`;
  const footerHeight = panel.querySelector('footer')?.offsetHeight ?? 0;
  const ideal = Math.min(preferredHeight, body.scrollHeight + footerHeight + 2);
  const above = anchor.top - top - margin;
  const below = bottom - anchor.bottom - margin;
  // Prefer above if the full preview fits. Otherwise use the side with more reading room.
  const onTop = above >= ideal || (below < ideal && above >= below);
  const available = onTop ? above : below;
  if (available < footerHeight + 24) return false;

  panel.dataset.side = onTop ? 'above' : 'below';
  panel.style.maxHeight = `${Math.min(preferredHeight, available)}px`;
  panel.style.left = `${x}px`;
  panel.style.top = `${onTop ? anchor.top - margin - panel.offsetHeight : anchor.bottom + margin}px`;
  panel.style.setProperty('--rule-preview-tip', `${Math.max(arrowInset, Math.min(center - x, width - arrowInset))}px`);
  panel.style.visibility = 'visible';
  return true;
};

export const RelatedRulePreview = ({ id, preview, panel, dismiss, jump, clearTimer, scheduleHoverClose }: {
  id: string;
  preview: RelatedRulePreviewState;
  panel: RefObject<HTMLDivElement | null>;
  dismiss(): void;
  jump(event: MouseEvent<HTMLAnchorElement>): void;
  clearTimer(): void;
  scheduleHoverClose(): void;
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    const body = bodyRef.current;
    if (!element || !body) return;
    body.scrollTop = 0;
    const update = () => {
      const rects = preview.anchor.getClientRects();
      if (!rects.length || !placePreview(rects[Math.min(rects.length - 1, preview.line)], element, body)) dismiss();
    };
    update();
    if (preview.focusBody) body.focus({ preventScroll: true });
    let frame: number | undefined;
    const schedule = (event: Event) => {
      if (event.target instanceof Node && element.contains(event.target)) return;
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => { frame = undefined; update(); });
    };
    const viewport = window.visualViewport;
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
    };
  }, [dismiss, panel, preview]);

  const { rule, href } = preview.target;
  return createPortal(<div ref={panel} id={id} className="related-rule-preview" role="region" aria-label={`關聯規則：${preview.term}`}
    onPointerEnter={event => { if (event.pointerType === 'mouse') clearTimer(); }}
    onPointerLeave={event => { if (event.pointerType === 'mouse' && preview.mode === 'hover') scheduleHoverClose(); }}
    onBlur={event => {
      if (preview.mode === 'keyboard' && event.relatedTarget !== preview.anchor && !event.currentTarget.contains(event.relatedTarget)) dismiss();
    }}
    onClick={event => event.stopPropagation()}>
    <div ref={bodyRef} className="related-rule-preview-body" tabIndex={-1}>
      <p>{rule.statement}</p>
      {rule.commonMistake && <section><h3>{zhTWCopy.terms.mistakeSituation}</h3><p>{rule.commonMistake}</p></section>}
      {rule.details && <section><h3>補充說明</h3><p>{rule.details}</p></section>}
    </div>
    {preview.mode === 'touch' && <footer><Link to={href} onClick={jump}>前往規則</Link></footer>}
  </div>, document.body);
};
