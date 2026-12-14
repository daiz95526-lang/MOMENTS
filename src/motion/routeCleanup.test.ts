import { describe, expect, it, vi } from 'vitest';
import { registerRouteCleanup, runRouteCleanups } from './routeCleanup';

describe('Phase 09.1-R1 — RS-002 Route Cleanup Registry', () => {
  it('runs all registered overlay teardown callbacks on route change and isolates exceptions', () => {
    const first = vi.fn(() => {
      throw new Error('simulated teardown error');
    });
    const second = vi.fn();

    const off1 = registerRouteCleanup(first);
    const off2 = registerRouteCleanup(second);

    expect(() => runRouteCleanups()).not.toThrow();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    off1();
    off2();
    runRouteCleanups();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
