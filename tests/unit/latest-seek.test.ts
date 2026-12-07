import { afterEach, describe, expect, it, vi } from 'vitest';
import { LatestSeekScheduler } from '$lib/studio/latest-seek';

describe('ED2-011 @unit LatestSeekScheduler', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('calls native animation-frame functions with the global receiver', () => {
    let callback: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', function (this: unknown, next: FrameRequestCallback) {
      expect(this).toBe(globalThis);
      callback = next;
      return 7;
    });
    vi.stubGlobal('cancelAnimationFrame', function (this: unknown, handle: number) {
      expect(this).toBe(globalThis);
      expect(handle).toBe(7);
    });
    const targets: number[] = [];
    const scheduler = new LatestSeekScheduler((target) => {
      targets.push(target);
      return true;
    });
    scheduler.request(123);
    expect(callback).toBeDefined();
    scheduler.dispose();
    expect(targets).toEqual([]);
  });

  it('coalesces a frame of ruler targets and retains the newest target while native seek is active', () => {
    const callbacks: FrameRequestCallback[] = [];
    const dispatched: number[] = [];
    const scheduler = new LatestSeekScheduler(
      (target) => {
        dispatched.push(target);
        return true;
      },
      (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      () => undefined
    );

    scheduler.request(100);
    scheduler.request(200);
    scheduler.request(300);
    expect(dispatched).toEqual([]);
    callbacks.shift()?.(0);
    expect(dispatched).toEqual([300]);

    scheduler.request(400);
    scheduler.request(500);
    expect(dispatched).toEqual([300]);
    scheduler.complete();
    callbacks.shift()?.(16);
    expect(dispatched).toEqual([300, 500]);
    scheduler.complete();
    expect(scheduler.pendingTarget).toBeNull();
  });

  it('releases a target that is already at the native position before the next scrub', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const dispatched: number[] = [];
    let nativePosition = 100;
    let scheduler: LatestSeekScheduler;
    scheduler = new LatestSeekScheduler(
      (target) => {
        dispatched.push(target);
        if (target === nativePosition) queueMicrotask(() => scheduler.complete());
        return true;
      },
      (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      () => undefined
    );
    scheduler.request(50);
    callbacks.shift()?.(0);
    scheduler.request(100);
    scheduler.complete();
    callbacks.shift()?.(16);
    await Promise.resolve();
    scheduler.request(150);
    callbacks.shift()?.(32);
    expect(dispatched).toEqual([50, 100, 150]);
  });

  it('cancels a scheduled frame when an in-flight seek is interrupted', () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    const dispatched: number[] = [];
    let nextHandle = 0;
    const scheduler = new LatestSeekScheduler(
      (target) => {
        dispatched.push(target);
        return true;
      },
      (callback) => {
        const handle = ++nextHandle;
        callbacks.set(handle, callback);
        return handle;
      },
      (handle) => callbacks.delete(handle)
    );
    scheduler.request(100);
    scheduler.request(100, true);
    expect(callbacks.size).toBe(1);
    scheduler.interrupt();
    expect(callbacks.size).toBe(0);
    expect(scheduler.pendingTarget).toBe(100);
    expect(dispatched).toEqual([100]);
    scheduler.retry();
    callbacks.values().next().value?.(16);
    expect(dispatched).toEqual([100, 100]);
  });

  it('lets a newer direct seek supersede a target beyond the encoding horizon', () => {
    const callbacks: FrameRequestCallback[] = [];
    const dispatched: number[] = [];
    const scheduler = new LatestSeekScheduler(
      (target) => {
        if (target > 500) return false;
        dispatched.push(target);
        return true;
      },
      (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      () => undefined
    );
    scheduler.request(1000);
    callbacks.shift()?.(0);
    expect(scheduler.pendingTarget).toBe(1000);
    scheduler.request(200, true);
    expect(dispatched).toEqual([200]);
    scheduler.complete();
    expect(scheduler.pendingTarget).toBeNull();
  });

  it('retains the latest target when a native seek is aborted and waits for progress', () => {
    const callbacks: FrameRequestCallback[] = [];
    const dispatched: number[] = [];
    const scheduler = new LatestSeekScheduler(
      (target) => {
        dispatched.push(target);
        return true;
      },
      (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      () => undefined
    );
    scheduler.request(1000);
    callbacks.shift()?.(0);
    scheduler.interrupt();
    expect(scheduler.pendingTarget).toBe(1000);
    expect(callbacks).toHaveLength(0);
    scheduler.retry();
    callbacks.shift()?.(16);
    expect(dispatched).toEqual([1000, 1000]);
    scheduler.complete();
    expect(scheduler.pendingTarget).toBeNull();
  });

  it('keeps an unreachable growing-proxy target until a later retry can dispatch it', () => {
    const callbacks: FrameRequestCallback[] = [];
    let reachable = false;
    const dispatched: number[] = [];
    const scheduler = new LatestSeekScheduler(
      (target) => {
        if (!reachable) return false;
        dispatched.push(target);
        return true;
      },
      (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      () => undefined
    );

    scheduler.request(8_000);
    callbacks.shift()?.(0);
    expect(dispatched).toEqual([]);
    expect(scheduler.pendingTarget).toBe(8_000);
    reachable = true;
    scheduler.retry();
    callbacks.shift()?.(16);
    expect(dispatched).toEqual([8_000]);
  });
});
