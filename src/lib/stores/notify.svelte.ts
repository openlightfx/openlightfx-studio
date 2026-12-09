// Component helpers that keep Studio's single notification place in sync with reactive state.
import { untrack } from 'svelte';
import { notifications, type NoticeKind, type NoticeSpec } from './notifications.svelte.js';

/**
 * Keep a keyed notice in step with component state for as long as the calling component lives.
 * Return a spec while the condition holds and null (or an empty message) when it ends.
 * Call during component initialisation.
 */
export function syncNotice(key: string, source: () => NoticeSpec | null | undefined): void {
  $effect(() => {
    const spec = source();
    untrack(() => notifications.sync(key, spec ?? null));
  });
  $effect(() => () => notifications.clear(key));
}

/**
 * Announce a short-lived notice whenever `source` produces a new non-empty message. Use for error
 * and feedback strings a component holds in state. Call during component initialisation.
 */
export function announce(
  source: () => string | null | undefined,
  kind: NoticeKind = 'error'
): void {
  $effect(() => {
    const message = source();
    if (message) untrack(() => notifications.notify(message, { kind }));
  });
}
