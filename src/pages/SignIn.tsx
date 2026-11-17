import { useState, type FormEvent, type ReactNode } from 'react';
import { Glow, InfoCard, LogoMark } from '../shared/components/ui';
import { Icon } from '../shared/components/Icon';
import {
  checkForm,
  MIN_PASSWORD,
  sendPasswordReset,
  setNewPassword,
  signInWithEmail,
  signUpWithEmail,
  type AuthField,
  type AuthResult,
} from '../auth';
import type { ExtensionUser } from '../extension';
import { routeHref } from '../route';
import { rememberAcceptance } from '../legal';
import { CONSENT_NEEDED, ConsentBox, LegalLinks } from '../LegalLinks';
import { AddToChrome } from '../AddToChrome';

type Step =
  | { kind: 'start' }
  | { kind: 'password'; email: string }
  | { kind: 'create'; email: string }
  | { kind: 'forgot'; email: string }
  | { kind: 'sent'; email: string; what: 'reset' | 'confirm' };

type Problem = { field: AuthField; message: string } | null;

/**
 * Sign in and sign up, laid out like the reference: the brand top left, a headline, one card with
 * every way in, and on wide screens a Trace glass panel beside it (no photo: Trace has no artwork).
 * Every way in reaches the same Trace account as the app and the extension.
 */
export function SignIn({
  busy,
  onGoogle,
  extension,
  onContinueAsExtension,
}: {
  busy: string | null;
  onGoogle: () => void;
  extension: ExtensionUser | null;
  onContinueAsExtension: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  // Terms + Privacy Policy: never pre-ticked; needed before any way in (Google, extension, email).
  const [agreed, setAgreed] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  const agree = (v: boolean) => {
    setAgreed(v);
    if (v) setConsentError(null);
  };

  /** Runs `next` only once the box is ticked, and remembers the acceptance for after sign-in. */
  const withConsent = (next: () => void) => {
    if (!agreed) return setConsentError(CONSENT_NEEDED);
    rememberAcceptance();
    next();
  };

  const go = (next: Step) => {
    setProblem(null);
    setPassword('');
    setStep(next);
  };

  const run = async (check: AuthResult | null, send: () => Promise<AuthResult>, after?: (r: AuthResult) => void) => {
    if (check?.status === 'error') return setProblem({ field: check.field, message: check.message });
    setWorking(true);
    setProblem(null);
    const r = await send();
    setWorking(false);
    if (r.status === 'error') setProblem({ field: r.field, message: r.message });
    else after?.(r);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (working) return;
    const address = email.trim();
    switch (step.kind) {
      case 'start': {
        if (!agreed) return setConsentError(CONSENT_NEEDED);
        rememberAcceptance();
        const bad = checkForm(address);
        if (bad) return setProblem(bad.status === 'error' ? { field: bad.field, message: bad.message } : null);
        return go({ kind: 'password', email: address });
      }
      case 'password':
        // Signed in: the session change opens the dashboard.
        return void run(password ? null : passwordMissing(), () => signInWithEmail(step.email, password));
      case 'create':
        return void run(checkForm(step.email, password), () => signUpWithEmail(step.email, password), (r) => {
          if (r.status === 'check-email') go({ kind: 'sent', email: step.email, what: 'confirm' });
        });
      case 'forgot':
        return void run(checkForm(step.email), () => sendPasswordReset(step.email), () =>
          go({ kind: 'sent', email: step.email, what: 'reset' }),
        );
      case 'sent':
        return;
    }
  };

  return (
    <AuthFrame addToChrome={!extension}>
      <div className="auth__intro rise">
        <h1 className="display auth__title">See what your subscriptions cost.</h1>
        <p className="body">Every subscription in your Gmail, what it costs and what renews next.</p>
      </div>

      <form className="auth__card glass rise" onSubmit={submit} noValidate>
        {step.kind === 'start' && (
          <>
            <ConsentBox checked={agreed} onChange={agree} error={consentError} />
            {extension && (
              <>
                <button
                  type="button"
                  className="button button--light button--block"
                  disabled={busy === 'sign-in'}
                  aria-busy={busy === 'sign-in'}
                  onClick={() => withConsent(onContinueAsExtension)}
                >
                  {busy === 'sign-in' && <span className="spinner" aria-hidden="true" />}
                  Continue as {extension.email}
                </button>
                <p className="note auth__hint">Signed in to the Trace extension in this Chrome.</p>
              </>
            )}
            <button
              type="button"
              className="button button--ghost button--block"
              disabled={!extension && busy === 'sign-in'}
              aria-busy={!extension && busy === 'sign-in'}
              onClick={() => withConsent(onGoogle)}
            >
              {!extension && busy === 'sign-in' && <span className="spinner" aria-hidden="true" />}
              Continue with Google
            </button>
            <div className="auth__or" role="separator">
              <span>or</span>
            </div>
            <Field
              label="Email"
              type="email"
              value={email}
              onChange={setEmail}
              autoComplete="email"
              placeholder="Enter your email"
              error={problem?.field === 'email' ? problem.message : null}
            />
            <Submit busy={working}>Continue with email</Submit>
          </>
        )}

        {(step.kind === 'password' || step.kind === 'create') && (
          <>
            <StepHead
              title={step.kind === 'password' ? 'Sign in' : 'Create your Trace account'}
              email={step.email}
              onChange={() => go({ kind: 'start' })}
            />
            <Field
              label={step.kind === 'password' ? 'Password' : `Password (at least ${MIN_PASSWORD} characters)`}
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete={step.kind === 'password' ? 'current-password' : 'new-password'}
              error={problem?.field === 'password' ? problem.message : null}
              autoFocus
            />
            {problem?.field === 'email' && <p className="field__error">{problem.message}</p>}
            <Submit busy={working}>{step.kind === 'password' ? 'Sign in' : 'Create account'}</Submit>
            <div className="auth__links">
              {step.kind === 'password' ? (
                <>
                  <button type="button" className="link" onClick={() => go({ kind: 'forgot', email: step.email })}>
                    Forgot password?
                  </button>
                  <button type="button" className="link" onClick={() => go({ kind: 'create', email: step.email })}>
                    New to Trace? Create an account
                  </button>
                </>
              ) : (
                <button type="button" className="link" onClick={() => go({ kind: 'password', email: step.email })}>
                  Already have an account? Sign in
                </button>
              )}
            </div>
          </>
        )}

        {step.kind === 'forgot' && (
          <>
            <StepHead title="Reset your password" email={step.email} onChange={() => go({ kind: 'start' })} />
            <p className="body">Trace emails a link to choose a new password.</p>
            {problem && <p className="field__error">{problem.message}</p>}
            <Submit busy={working}>Email me a reset link</Submit>
            <div className="auth__links">
              <button type="button" className="link" onClick={() => go({ kind: 'password', email: step.email })}>
                Back to sign in
              </button>
            </div>
          </>
        )}

        {step.kind === 'sent' && (
          <>
            <h2 className="auth__step-title">Check your email</h2>
            <p className="body">
              {step.what === 'reset'
                ? `If a Trace account uses ${step.email}, a link to choose a new password is on its way.`
                : `Open the link sent to ${step.email} to finish creating your account.`}
            </p>
            <div className="auth__links">
              <button type="button" className="link" onClick={() => go({ kind: 'password', email: step.email })}>
                Back to sign in
              </button>
            </div>
          </>
        )}

        <p className="note auth__legal">
          Trace reads billing emails only and can’t send, delete or change your email.
        </p>
        <LegalLinks className="auth__legal-links" />
      </form>
    </AuthFrame>
  );
}

/** "Choose a new password", opened from the reset email (that link signs this browser in). */
export function ResetPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (working) return;
    const bad = checkForm(email, password);
    if (bad?.status === 'error') return setProblem(bad.message);
    setWorking(true);
    const r = await setNewPassword(password);
    setWorking(false);
    if (r.status === 'error') setProblem(r.message);
    else setDone(true);
  };

  return (
    <AuthFrame>
      <form className="auth__card glass rise" onSubmit={(e) => void submit(e)} noValidate>
        {done ? (
          <>
            <h2 className="auth__step-title">Password changed</h2>
            <p className="body">Use it next time you sign in with {email}.</p>
            <button type="button" className="button button--light button--block" onClick={onDone}>
              Open your dashboard
            </button>
          </>
        ) : (
          <>
            <h2 className="auth__step-title">Choose a new password</h2>
            <p className="body">For {email}.</p>
            <Field
              label={`New password (at least ${MIN_PASSWORD} characters)`}
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              error={problem}
              autoFocus
            />
            <Submit busy={working}>Save password</Submit>
          </>
        )}
      </form>
    </AuthFrame>
  );
}

/** The page around the card: brand top left; on wide screens the Trace panel on the right. */
function AuthFrame({ children, addToChrome = false }: { children: ReactNode; addToChrome?: boolean }) {
  return (
    <div className="surface auth">
      <Glow />
      <header className="auth__top">
        <a className="web-brand" href={routeHref({ page: 'overview' })} aria-label="Trace">
          <LogoMark />
          <span className="header__logo">Trace</span>
        </a>
        {addToChrome && <AddToChrome />}
      </header>
      <div className="auth__columns">
        <main className="auth__main">{children}</main>
        <aside className="auth__panel glass" aria-label="About Trace">
          <span className="auth__panel-logo" aria-hidden="true">
            <LogoMark />
          </span>
          <div className="list">
            <InfoCard
              icon="inbox"
              title="Read-only Gmail access"
              text="Trace reads billing emails. It cannot send, delete or change your email."
              index={1}
            />
            <InfoCard
              icon="check"
              title="Real amounts only"
              text="Totals use amounts from your emails or ones you entered. Nothing is estimated."
              index={2}
            />
            <InfoCard
              icon="sparkle"
              title="One Trace account"
              text="The same subscriptions as the Trace app and the Chrome extension."
              index={3}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

function StepHead({ title, email, onChange }: { title: string; email: string; onChange: () => void }) {
  return (
    <div className="auth__step">
      <h2 className="auth__step-title">{title}</h2>
      <p className="body auth__email">
        <Icon name="mail" size={14} /> {email}
        <button type="button" className="link" onClick={onChange}>
          Change
        </button>
      </p>
    </div>
  );
}

function Field({
  label,
  type,
  value,
  onChange,
  autoComplete,
  placeholder,
  error,
  autoFocus,
}: {
  label: string;
  type: 'email' | 'password';
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  error: string | null;
  autoFocus?: boolean;
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="field__input auth__input"
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        aria-invalid={!!error}
        autoFocus={autoFocus}
        spellCheck={false}
      />
      {error && <span className="field__error">{error}</span>}
    </label>
  );
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" className="button button--light button--block" disabled={busy} aria-busy={busy}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

const passwordMissing = (): AuthResult => ({ status: 'error', field: 'password', message: 'Enter your password.' });
