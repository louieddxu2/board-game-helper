import { useEffect, useRef, type SyntheticEvent } from 'react';

type TextField = HTMLInputElement | HTMLTextAreaElement;

const fieldGap = 12;
const keyboardTransitionMs = 850;
const isMobileLayout = () => window.matchMedia?.('(max-width: 800px)').matches === true;

const revealField = (field: TextField, page: HTMLElement, upperHalf: boolean, inDialog = false) => {
  const viewport = window.visualViewport;
  if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;

  const bounds = field.getBoundingClientRect();
  if (!bounds.height) return;
  const caption = field.labels?.[0] ?? field.closest('.record-game-name-field')?.querySelector('.field-label-row');
  const fieldTop = Math.min(bounds.top, caption?.getBoundingClientRect().top ?? bounds.top);
  const dialogBounds = inDialog ? page.getBoundingClientRect() : undefined;
  const header = inDialog ? undefined : page.closest('.app-shell')?.querySelector('.site-header');
  const viewportTop = viewport?.offsetTop ?? 0;
  const top = Math.max(viewportTop, dialogBounds?.top ?? header?.getBoundingClientRect().bottom ?? 0) + fieldGap;
  const submit = inDialog ? undefined : page.querySelector('.sticky-submit')?.getBoundingClientRect();
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const submitTop = submit && submit.top > top ? submit.top : viewportBottom;
  const bottom = Math.min(viewportBottom, dialogBounds?.bottom ?? submitTop) - fieldGap;

  if (fieldTop < top - 1 || bounds.bottom > bottom + 1
    || (upperHalf && bounds.top + bounds.bottom > top + bottom)) {
    (inDialog ? page : window).scrollBy({ top: fieldTop - top, behavior: 'instant' });
  }
};

export const revealReopenedRecordField = (field: TextField) => {
  const page = field.closest<HTMLElement>('.add-page');
  if (page && !isMobileLayout()) revealField(field, page, false);
};

export const useFormFieldScroll = (mode: 'page' | 'dialog') => {
  const pending = useRef<{ field: TextField; stop: () => void } | null>(null);
  useEffect(() => () => pending.current?.stop(), []);
  const inDialog = mode === 'dialog';

  return (event: SyntheticEvent<HTMLElement>) => {
    const field = event.target;
    const page = event.currentTarget;
    const dialog = inDialog ? page.closest('[role="dialog"]') : null;
    if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement && ['text', 'search', 'url'].includes(field.type))
      || field.readOnly || field.disabled || document.activeElement !== field || !page.contains(field)
      || field.closest('[role="dialog"]') !== dialog || !isMobileLayout() || pending.current?.field === field) return;

    pending.current?.stop();
    const controller = new AbortController();
    const options = { signal: controller.signal, passive: true };
    let frame: number | undefined;
    const stop = () => {
      controller.abort();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      if (pending.current?.stop === stop) pending.current = null;
    };
    const schedule = () => {
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        if (document.activeElement === field) revealField(field, page, true, inDialog);
      });
    };

    // Native focus may pan the page again while the keyboard opens. Only correct during that transition.
    const timeout = window.setTimeout(stop, keyboardTransitionMs);
    pending.current = { field, stop };
    field.addEventListener('blur', stop, options);
    for (const target of [window, window.visualViewport, inDialog ? page : null]) {
      target?.addEventListener('resize', schedule, options);
      target?.addEventListener('scroll', schedule, options);
    }
    for (const type of ['pointerdown', 'touchmove', 'wheel']) {
      window.addEventListener(type, stop, { ...options, capture: true });
    }
    schedule();
  };
};
