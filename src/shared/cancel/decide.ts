import type { Environment, MerchantScript } from './contract';
import { validateScript } from './registry';

/** The backend's answer (get_cancellation_automation). */
export type Automation = {
  guideKey: string | null;
  available: boolean;
  reason: string | null;
  scriptId: string | null;
  scriptVersion: string | null;
  minExtensionVersion: string | null;
  environments: Environment[];
};

export type ReviewReason =
  | 'no_route'
  | 'no_script'
  | 'not_ready'
  | 'suspended'
  | 'tests_stale'
  | 'not_in_this_build'
  | 'update_extension'
  | 'unsupported_browser'
  | 'invalid_script'
  | 'unknown';

export type ButtonDecision =
  | { kind: 'cancel'; script: MerchantScript; scriptId: string }
  | { kind: 'review'; reason: ReviewReason };

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const KNOWN: ReviewReason[] = ['no_route', 'no_script', 'not_ready', 'suspended', 'tests_stale'];

/**
 * Cancel only when the backend says this merchant's current script is healthy and recently
 * tested, this build carries that exact version, and it runs in this browser. Anything else,
 * including any doubt, is Review.
 */
export function decideButton(
  automation: Automation | null,
  scripts: Record<string, MerchantScript>,
  extensionVersion: string,
  environment: Environment,
): ButtonDecision {
  if (!automation) return { kind: 'review', reason: 'unknown' };
  if (!automation.available) {
    const reason = KNOWN.find((r) => r === automation.reason) ?? 'unknown';
    return { kind: 'review', reason };
  }
  const script = automation.guideKey ? scripts[automation.guideKey] : undefined;
  if (!script || !automation.scriptId || script.version !== automation.scriptVersion) {
    return { kind: 'review', reason: 'not_in_this_build' };
  }
  if (automation.minExtensionVersion && compareVersions(extensionVersion, automation.minExtensionVersion) < 0) {
    return { kind: 'review', reason: 'update_extension' };
  }
  if (!script.environments.includes(environment) || !automation.environments.includes(environment)) {
    return { kind: 'review', reason: 'unsupported_browser' };
  }
  if (validateScript(script).length > 0) return { kind: 'review', reason: 'invalid_script' };
  return { kind: 'cancel', script, scriptId: automation.scriptId };
}

/** Why the button says Review, in the user's words. */
export function reviewReasonText(reason: ReviewReason, name: string): string {
  switch (reason) {
    case 'suspended':
      return `Trace's automatic cancel for ${name} is paused while it's checked. You finish on ${name}'s page.`;
    case 'tests_stale':
    case 'not_ready':
    case 'not_in_this_build':
    case 'update_extension':
    case 'invalid_script':
      return `Automatic cancel isn't ready for ${name}. You finish on ${name}'s page.`;
    case 'unsupported_browser':
      return `Automatic cancel for ${name} doesn't support this browser. You finish on ${name}'s page.`;
    case 'no_route':
      return `Trace has no verified cancellation page for ${name}.`;
    default:
      return `You finish on ${name}'s own page.`;
  }
}
