/**
 * "Add to Chrome": goes through tracemoney.app/extension, which vercel.json redirects (302) to the
 * Chrome Web Store listing. The store address lives only in vercel.json, so it can change without
 * a new build. Opens in a new tab, so the page here (and the in-app link handling) is untouched.
 */
export const ADD_TO_CHROME_PATH = '/extension';

export function AddToChrome({ className = '' }: { className?: string }) {
  return (
    <a
      className={`button button--ghost button--small ${className}`}
      href={ADD_TO_CHROME_PATH}
      target="_blank"
      rel="noopener"
    >
      Add to Chrome
    </a>
  );
}
