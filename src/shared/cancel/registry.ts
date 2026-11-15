import type { MerchantScript } from './contract';

/**
 * Merchant scripts bundled in this build, by cancellation_guides key. Each lives in its own file
 * in src/cancel/merchants/ and is added here only after it has been written against that
 * merchant's real pages.
 *
 * Empty on purpose: no script has been tested against a merchant yet (that needs a paid test
 * account per merchant). Until then every merchant shows Review. Even a listed script shows
 * Cancel only when the backend registry says its version is healthy (see decide.ts).
 */
export const MERCHANT_SCRIPTS: Record<string, MerchantScript> = {};

const SEMVER = /^\d+\.\d+\.\d+$/;
const STEP_ID = /^[a-z0-9_]{1,60}$/;

/** Problems that would make a script unsafe to run. Empty when it's well-formed. */
export function validateScript(script: MerchantScript): string[] {
  const problems: string[] = [];
  const hostOf = (url: string) => {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' ? u.host : null;
    } catch {
      return null;
    }
  };

  if (!SEMVER.test(script.version)) problems.push('version must be x.y.z');
  if (script.domains.length === 0) problems.push('no domains');
  for (const url of [script.accountUrl, script.loginUrl, script.cancelUrl].filter((u): u is string => !!u)) {
    const host = hostOf(url);
    if (!host) problems.push(`${url} is not https`);
    else if (!script.domains.includes(host)) problems.push(`${url} is not on the script's domains`);
  }
  if (script.environments.length === 0) problems.push('no environments');

  const ids = new Set<string>();
  for (const step of script.steps) {
    if (!STEP_ID.test(step.id)) problems.push(`step id "${step.id}" is invalid`);
    if (ids.has(step.id)) problems.push(`step id "${step.id}" repeats`);
    ids.add(step.id);
    if (step.page.anyOf.length === 0) problems.push(`step ${step.id} checks no element`);
    if (step.click && !step.click.css.trim()) problems.push(`step ${step.id} clicks an empty selector`);
  }
  const finals = script.steps.filter((s) => s.final);
  if (finals.length !== 1) problems.push('needs exactly one final step');
  else {
    const last = script.steps[script.steps.length - 1];
    if (last !== finals[0]) problems.push('the final step must be last');
    // No blind clicking on the irreversible button: it must be named by its text.
    if (!finals[0]!.click?.text) problems.push('the final click must match the button text');
  }
  if (script.success.anyOf.length === 0) problems.push('no success check');
  if (script.states.signedIn.anyOf.length === 0 || script.states.signedOut.anyOf.length === 0) {
    problems.push('sign-in states need checks');
  }
  return problems;
}
