import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifications } from '../../src/lib/stores/notifications.svelte';
import { toastStore } from '../../src/lib/stores/toast.svelte';

describe('notifications', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    notifications.reset();
  });
  afterEach(() => {
    notifications.reset();
    vi.useRealTimers();
  });

  it('shows a short-lived notice that expires, errors last longer', () => {
    notifications.notify('Saved copy');
    expect(notifications.notices.map((n) => n.message)).toEqual(['Saved copy']);
    vi.advanceTimersByTime(4001);
    expect(notifications.notices).toHaveLength(0);
    notifications.error('Save failed');
    vi.advanceTimersByTime(4001);
    expect(notifications.notices).toHaveLength(1);
    vi.advanceTimersByTime(4001);
    expect(notifications.notices).toHaveLength(0);
  });

  it('refreshes a repeated message and merges rapid plain updates', () => {
    notifications.notify('Same');
    notifications.notify('Same');
    expect(notifications.notices).toHaveLength(1);
    notifications.notify('Drag 1');
    notifications.notify('Drag 2');
    expect(notifications.notices.map((n) => n.message)).toEqual(['Drag 2']);
  });

  it('keeps at most three transient notices and never drops persistent ones', () => {
    notifications.sync('work', { message: 'Working' });
    for (let i = 0; i < 5; i++) {
      notifications.error(`Problem ${i}`);
    }
    const transient = notifications.notices.filter((n) => !n.persistent);
    expect(transient).toHaveLength(3);
    expect(notifications.notices.some((n) => n.key === 'work')).toBe(true);
  });

  it('keeps a keyed notice until its condition ends, then shows the done message', () => {
    notifications.sync('job', { message: 'Detecting… 10%', progress: 10, label: 'Job' });
    notifications.sync('job', { message: 'Detecting… 50%', progress: 50, label: 'Job' });
    expect(notifications.notices).toHaveLength(1);
    expect(notifications.notices[0]).toMatchObject({ message: 'Detecting… 50%', progress: 50 });
    vi.advanceTimersByTime(60_000);
    expect(notifications.notices).toHaveLength(1);
    notifications.sync('job', { message: '', done: 'Finished' });
    expect(notifications.notices[0]).toMatchObject({ message: 'Finished', persistent: false });
    vi.advanceTimersByTime(4001);
    expect(notifications.notices).toHaveLength(0);
  });

  it('removes a keyed notice without a done message', () => {
    notifications.sync('gone', { message: 'Here', actions: [{ label: 'Act' }] });
    expect(notifications.notices[0].actions.map((a) => a.label)).toEqual(['Act']);
    notifications.sync('gone', null);
    expect(notifications.notices).toHaveLength(0);
  });

  it('keeps a closed keyed notice hidden until its condition ends', () => {
    const onclose = vi.fn();
    notifications.sync('k', { message: 'One', onclose });
    notifications.close(notifications.notices[0]);
    expect(onclose).toHaveBeenCalledOnce();
    notifications.sync('k', { message: 'Two' });
    expect(notifications.notices).toHaveLength(0);
    notifications.sync('k', null);
    notifications.sync('k', { message: 'Three' });
    expect(notifications.notices.map((n) => n.message)).toEqual(['Three']);
  });

  it('routes the legacy toast API into the same region', () => {
    toastStore.warning('Careful');
    expect(notifications.notices[0]).toMatchObject({ message: 'Careful', kind: 'warning' });
  });
});
