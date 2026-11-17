import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Rates } from './shared/lib/money';
import type { WebSubscription } from './data';
import { ReviewDialog } from './ReviewDialog';

const ReviewContext = createContext<((sub: WebSubscription) => void) | null>(null);

/** Hosts the one Review dialog for every page (Overview, Subscriptions, a subscription). */
export function ReviewProvider({
  rates,
  onSaved,
  children,
}: {
  rates: Rates | null;
  /** After a save: reload and say what changed. */
  onSaved: (text: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<WebSubscription | null>(null);
  return (
    <ReviewContext.Provider value={setOpen}>
      {children}
      {open && (
        <ReviewDialog
          sub={open}
          rates={rates}
          onClose={() => setOpen(null)}
          onSaved={(text) => {
            setOpen(null);
            onSaved(text);
          }}
        />
      )}
    </ReviewContext.Provider>
  );
}

/** Review, for a subscription Trace couldn't verify; nothing for others or ones added by hand. */
export function ReviewButton({ sub, block = false }: { sub: WebSubscription; block?: boolean }) {
  const review = useContext(ReviewContext);
  if (!review || !sub.detectedId || sub.verification.state === 'verified') return null;
  return (
    <button
      type="button"
      className={`button button--small button--ghost ${block ? 'button--block' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        review(sub);
      }}
    >
      Review
    </button>
  );
}
