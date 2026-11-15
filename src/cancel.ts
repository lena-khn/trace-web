import {
  confirm,
  newIdempotencyKey,
  prepare,
  reportFinished,
} from './shared/api/cancellation';

/**
 * "I've cancelled it": the same three server steps as the extension's Review (prepare, confirm,
 * report finished). The server records the user's report as waiting for proof; nothing counts as
 * cancelled or saved until the provider's confirmation email arrives.
 */
export async function reportCancelled(subscriptionId: string): Promise<{ error: string } | null> {
  try {
    const prepared = await prepare(subscriptionId, newIdempotencyKey());
    const op = prepared.operation;
    if (!op) return { error: 'This subscription can’t be marked right now. Try again.' };
    const started = op.status === 'not_started' ? await confirm(op) : prepared;
    const id = started.operation?.id ?? op.id;
    await reportFinished(id);
    return null;
  } catch (caught) {
    console.error('[trace] cancellation report failed', caught instanceof Error ? caught.message.split(':')[0] : 'unknown');
    return { error: 'Couldn’t save that. Try again in a moment.' };
  }
}
