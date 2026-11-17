import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './shared/components/Icon';

let locks = 0;

/**
 * Stops the page behind an open dialog from scrolling (counted, so two dialogs never unlock early).
 * The scrollbar's width is kept as padding so the page doesn't shift.
 */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const body = document.body;
    if (locks === 0) {
      const bar = window.innerWidth - document.documentElement.clientWidth;
      body.style.overflow = 'hidden';
      if (bar > 0) body.style.paddingRight = `${bar}px`;
    }
    locks += 1;
    return () => {
      locks -= 1;
      if (locks === 0) {
        body.style.overflow = '';
        body.style.paddingRight = '';
      }
    };
  }, [active]);
}

/**
 * A centred dialog on every screen size: a title row with a close button, the content, and an
 * optional footer that always stays visible. Only the content scrolls, and only when the screen is
 * too short for it. Escape, the close button and a click outside close it; focus moves inside while
 * it is open and returns afterwards.
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  wide = false,
  label,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Accessible name when the title isn't plain text. */
  label?: string;
}) {
  const card = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useScrollLock(true);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = card.current?.querySelector<HTMLElement>('[data-autofocus]') ?? card.current;
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && card.current) {
        const items = [...card.current.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
          (el) => !el.hasAttribute('disabled'),
        );
        if (items.length === 0) return;
        const a = items[0]!;
        const z = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div className="pro-dialog" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={card}
        className={`web-dialog ${wide ? 'web-dialog--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
      >
        <div className="web-dialog__head">
          <h2 className="web-dialog__title">{title}</h2>
          <button type="button" className="pro-dialog__close web-dialog__close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="web-dialog__body">{children}</div>
        {footer && <div className="web-dialog__foot">{footer}</div>}
      </div>
    </div>
  );
}
