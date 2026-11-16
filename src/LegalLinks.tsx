import { LEGAL_LINKS, SUPPORT_EMAIL } from './legal';

/** The three legal pages (open in a new tab so nothing on the current page is lost), and support. */
export function LegalLinks({ className = '', support = false }: { className?: string; support?: boolean }) {
  return (
    <nav className={`legal-links ${className}`} aria-label="Legal">
      <a href={LEGAL_LINKS.privacy} target="_blank" rel="noopener">
        Privacy Policy
      </a>
      <a href={LEGAL_LINKS.refunds} target="_blank" rel="noopener">
        Refund Policy
      </a>
      <a href={LEGAL_LINKS.terms} target="_blank" rel="noopener">
        Terms
      </a>
      {support && <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>}
    </nav>
  );
}

/** "I agree to the Terms and Conditions and have read the Privacy Policy": never ticked for you. */
export function ConsentBox({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  error: string | null;
}) {
  return (
    <div className="consent">
      <label className="consent__row">
        <input
          type="checkbox"
          className="consent__box"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'consent-error' : undefined}
        />
        <span className="consent__text">
          I agree to Trace’s{' '}
          <a href={LEGAL_LINKS.terms} target="_blank" rel="noopener">
            Terms and Conditions
          </a>{' '}
          and have read the{' '}
          <a href={LEGAL_LINKS.privacy} target="_blank" rel="noopener">
            Privacy Policy
          </a>
          .
        </span>
      </label>
      {error && (
        <p className="field__error" id="consent-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export const CONSENT_NEEDED = 'Tick the box to agree to the Terms and Privacy Policy first.';
