import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspaceBrowserBack } from '../workspace/useWorkspaceBrowserBack';
import { UncertainRulePollPanel } from './UncertainRulePollPanel';
import { useDialogScrollLock } from './useDialogScrollLock';

/** A question's play poll in a dialog, opened from the card's 玩法投票 wherever the card is shown. */
export const UncertainRulePollDialog = ({ ruleId, question, onClose }: { ruleId: string; question: string; onClose(): void }) => {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useDialogScrollLock(true);
  useWorkspaceBrowserBack({ active: true, onBack: onClose });

  useLayoutEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => previousFocus?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, []);

  // Portal to body so a transformed ancestor such as a rail card cannot contain the fixed backdrop.
  return createPortal(<div className="modal-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal poll-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="modal-heading"><h2 id={titleId}>玩法投票</h2><button ref={closeRef} type="button" onClick={onClose} aria-label="關閉">×</button></div>
      <p className="poll-dialog-question">{question}</p>
      <UncertainRulePollPanel ruleId={ruleId} />
    </section>
  </div>, document.body);
};
