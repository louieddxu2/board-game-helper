import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { SITE_MODES, type SiteMode } from '../lib/siteMode';

export const SiteModeMenu = ({ mode, onSelect }: { mode: SiteMode; onSelect: (mode: SiteMode) => void }) => {
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [open]);

  const closeAndFocus = () => {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };

  const handleMenuKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      closeAndFocus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();
    const options = Array.from(event.currentTarget.querySelectorAll('button'));
    const current = options.findIndex(option => option === document.activeElement);
    let next = 0;
    if (event.key === 'End') next = options.length - 1;
    if (event.key === 'ArrowDown') next = (current + 1) % options.length;
    if (event.key === 'ArrowUp') next = (current - 1 + options.length) % options.length;
    options[next]?.focus({ preventScroll: true });
  };

  return <div className="site-mode-picker" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button
      id={triggerId}
      ref={trigger}
      type="button"
      className="site-mode-switch"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
        else setOpen(true);
      }}
    >顯示</button>
    {open && <div id={menuId} ref={menu} className="site-mode-menu" role="menu" aria-labelledby={triggerId} onKeyDown={handleMenuKeys}>
      {SITE_MODES.map(option => <button
        key={option.value}
        type="button"
        role="menuitemradio"
        aria-checked={mode === option.value}
        tabIndex={-1}
        onClick={() => {
          closeAndFocus();
          onSelect(option.value);
        }}
      >
        {option.label}
        {mode === option.value && <span aria-hidden="true">✓</span>}
      </button>)}
    </div>}
  </div>;
};
