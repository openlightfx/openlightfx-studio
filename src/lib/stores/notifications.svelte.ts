// ============================================================
// Notifications — the ONE place Studio shows messages.
//
// Everything the user should hear (news, feedback, errors, progress, warnings that need an action)
// goes through this store and is rendered by the single <NotificationRegion> mounted at the app
// root, bottom-right. Components never render status, error, or reason text inline.
//
//   notify(message, opts)   a short-lived notice (errors last longer)
//   sync(key, spec | null)  a keyed notice that lasts while a condition holds, may carry action
//                           buttons and a progress bar, and goes away (or turns into a short-lived
//                           "done" notice) when the condition ends
// ============================================================

export type NoticeKind = 'info' | 'success' | 'warning' | 'error';

export interface NoticeAction {
  label: string;
  /** Runs when the button is pressed. */
  onclick?: () => void;
  /** Renders a link instead of a button. */
  href?: string;
  disabled?: boolean;
  title?: string;
}

export interface NoticeSpec {
  message: string;
  kind?: NoticeKind;
  actions?: NoticeAction[];
  /** 0–100 determinate progress bar. */
  progress?: number;
  /** Accessible name for the notice's status text. */
  label?: string;
  /** Called when the user closes the notice. */
  onclose?: () => void;
  /** Live-region role; errors default to alert, everything else to status. */
  role?: 'alert' | 'status';
  /** False hides the close button (a full-page state that has no other way forward). */
  dismissible?: boolean;
  /** Becomes a short-lived notice with this text when the condition ends. */
  done?: string;
}

export interface Notice {
  id: number;
  key?: string;
  message: string;
  kind: NoticeKind;
  error: boolean;
  /** Stays until its condition ends or the user closes it. */
  persistent: boolean;
  actions: NoticeAction[];
  progress?: number;
  label?: string;
  onclose?: () => void;
  role: 'alert' | 'status';
  dismissible: boolean;
  at: number;
}

export const NOTICE_MS = 4000;
export const ERROR_NOTICE_MS = 8000;
/** Rapid updates (drag readouts) refresh the newest notice instead of stacking. */
export const NOTICE_MERGE_MS = 1500;
const MAX_TRANSIENT = 3;

/** True for text that reads like a failure; used for free-form editor status strings. */
export function looksLikeError(message: string): boolean {
  return /fail|error|could not|can't|cannot|unreachable/i.test(message);
}

class NotificationStore {
  notices = $state<Notice[]>([]);

  private seq = 0;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Keyed notices the user closed stay hidden until their condition ends. */
  private closed = new Set<string>();

  private schedule(notice: Notice): void {
    clearTimeout(this.timers.get(notice.id));
    this.timers.set(
      notice.id,
      setTimeout(() => this.dismiss(notice.id), notice.error ? ERROR_NOTICE_MS : NOTICE_MS)
    );
  }

  /** Show a short-lived notice. */
  notify(
    message: string,
    options: {
      kind?: NoticeKind;
      label?: string;
      actions?: NoticeAction[];
      role?: 'alert' | 'status';
    } = {}
  ): void {
    if (!message) return;
    const kind = options.kind ?? 'info';
    const error = kind === 'error';
    const now = Date.now();
    const last = this.notices.findLast((notice) => !notice.persistent);
    if (last && last.message === message && last.kind === kind) {
      const refreshed = { ...last, at: now };
      this.notices = this.notices.map((item) => (item === last ? refreshed : item));
      this.schedule(refreshed);
      return;
    }
    if (last && !last.error && !error && now - last.at < NOTICE_MERGE_MS) {
      const updated = { ...last, message, kind, at: now };
      this.notices = this.notices.map((item) => (item === last ? updated : item));
      this.schedule(updated);
      return;
    }
    const notice: Notice = {
      id: ++this.seq,
      message,
      kind,
      error,
      persistent: false,
      actions: options.actions ?? [],
      label: options.label,
      role: options.role ?? (error ? 'alert' : 'status'),
      dismissible: true,
      at: now,
    };
    const transient = [...this.notices.filter((item) => !item.persistent), notice].slice(
      -MAX_TRANSIENT
    );
    this.notices = [...this.notices.filter((item) => item.persistent), ...transient];
    for (const id of [...this.timers.keys()])
      if (!this.notices.some((item) => item.id === id)) this.dismiss(id);
    this.schedule(notice);
  }

  error(message: string): void {
    this.notify(message, { kind: 'error' });
  }

  /**
   * Show, update, or end a keyed notice. A spec keeps the notice visible (and up to date) while
   * work runs or a condition holds; null ends it.
   */
  sync(key: string, spec: NoticeSpec | null): void {
    const existing = this.notices.find((notice) => notice.key === key && notice.persistent);
    if (spec && spec.message) {
      if (this.closed.has(key)) return;
      const kind = spec.kind ?? 'info';
      const next: Notice = {
        id: existing?.id ?? ++this.seq,
        key,
        message: spec.message,
        kind,
        error: kind === 'error',
        persistent: true,
        actions: spec.actions ?? [],
        progress: spec.progress,
        label: spec.label,
        onclose: spec.onclose,
        role: spec.role ?? (kind === 'error' ? 'alert' : 'status'),
        dismissible: spec.dismissible ?? true,
        at: existing?.at ?? Date.now(),
      };
      if (!existing) this.notices = [...this.notices, next];
      else if (
        existing.message !== next.message ||
        existing.kind !== next.kind ||
        existing.progress !== next.progress ||
        existing.label !== next.label ||
        existing.dismissible !== next.dismissible ||
        existing.actions.length !== next.actions.length ||
        existing.actions.some(
          (action, index) =>
            action.label !== next.actions[index].label ||
            action.disabled !== next.actions[index].disabled ||
            action.title !== next.actions[index].title
        )
      )
        this.notices = this.notices.map((notice) => (notice === existing ? next : notice));
      else {
        // Same text, fresh callbacks.
        existing.onclose = next.onclose;
        existing.actions = next.actions;
      }
      return;
    }
    this.closed.delete(key);
    if (!existing) return;
    if (!spec?.done) {
      this.dismiss(existing.id);
      return;
    }
    const finished: Notice = {
      ...existing,
      message: spec.done,
      kind: 'success',
      error: false,
      persistent: false,
      actions: [],
      progress: undefined,
      label: undefined,
      role: 'status',
      at: Date.now(),
    };
    this.notices = this.notices.map((notice) => (notice === existing ? finished : notice));
    this.schedule(finished);
  }

  /** End a keyed notice without a done message. */
  clear(key: string): void {
    this.sync(key, null);
  }

  /** The user pressed the notice's close button. */
  close(notice: Notice): void {
    if (notice.persistent && notice.key) this.closed.add(notice.key);
    this.dismiss(notice.id);
    notice.onclose?.();
  }

  dismiss(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.notices = this.notices.filter((notice) => notice.id !== id);
  }

  /** Remove everything (tests, sign-out). */
  reset(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.closed.clear();
    this.notices = [];
  }
}

export const notifications = new NotificationStore();
