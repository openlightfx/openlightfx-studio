// ============================================================
// Legacy toast API — redirected into the app-wide notification store so there is only one place
// Studio shows messages (see notifications.svelte.ts).
// ============================================================

import { notifications } from './notifications.svelte.js';

export const toastStore = {
  info(message: string): void {
    notifications.notify(message, { kind: 'info' });
  },
  success(message: string): void {
    notifications.notify(message, { kind: 'success' });
  },
  warning(message: string): void {
    notifications.notify(message, { kind: 'warning' });
  },
  error(message: string): void {
    notifications.notify(message, { kind: 'error' });
  },
};
