import { describe, expect, it, vi } from 'vitest';
import { recoverableLazy, resetFailedLazyComponents } from './recoverableLazy';

describe('recoverableLazy', () => {
  it('re-invokes factory after rejection when reset is called, without resetting resolved components', async () => {
    let calls = 0;
    const MockComp = () => null;
    const LazyComp = recoverableLazy(
      async () => {
        calls += 1;
        if (calls <= 2) {
          throw new Error(`network failure #${calls}`);
        }
        return { default: MockComp };
      },
      { retries: 1, retryDelayMs: 1 },
    );

    // Access internal React.lazy _init to simulate React Suspense mount in node environment
    const triggerLoad = async () => {
      const el = LazyComp({}) as unknown as {
        type: { _payload: unknown; _init: (payload: unknown) => unknown };
      };
      try {
        el.type._init(el.type._payload);
      } catch (thrown) {
        if (thrown && typeof (thrown as Promise<unknown>).then === 'function') {
          await (thrown as Promise<unknown>).catch(() => {});
        }
      }
    };

    expect(LazyComp.getStatus()).toBe('idle');
    await triggerLoad();
    expect(calls).toBe(2); // 1 initial + 1 retry
    expect(LazyComp.getStatus()).toBe('rejected');

    // Resetting failed lazy components clears the rejected instance
    const resetCount = resetFailedLazyComponents();
    expect(resetCount).toBeGreaterThanOrEqual(1);
    expect(LazyComp.getStatus()).toBe('idle');

    // Next load invokes factory again and succeeds
    await triggerLoad();
    expect(calls).toBe(3);
    expect(LazyComp.getStatus()).toBe('resolved');

    // Resetting again does NOT reset an already-resolved component
    expect(LazyComp.reset()).toBe(false);
    expect(LazyComp.getStatus()).toBe('resolved');
  });

  it('bounds automatic retries and never loops infinitely', async () => {
    const factory = vi.fn(async () => {
      throw new Error('persistent 503');
    });
    const LazyComp = recoverableLazy(factory, { retries: 1, retryDelayMs: 1 });

    const el = LazyComp({}) as unknown as {
      type: { _payload: unknown; _init: (payload: unknown) => unknown };
    };
    try {
      el.type._init(el.type._payload);
    } catch (thrown) {
      if (thrown && typeof (thrown as Promise<unknown>).then === 'function') {
        await (thrown as Promise<unknown>).catch(() => {});
      }
    }

    expect(factory).toHaveBeenCalledTimes(2);
    expect(LazyComp.getStatus()).toBe('rejected');
  });
});
