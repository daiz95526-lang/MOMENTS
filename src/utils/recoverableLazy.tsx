import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
  type ReactElement,
} from 'react';

export type RecoverableLazyStatus = 'idle' | 'pending' | 'resolved' | 'rejected';

export interface RecoverableLazyOptions {
  /** Number of automatic retries after the initial attempt fails. Default: 1. */
  retries?: number;
  /** Delay in ms before each automatic retry. Default: 180. */
  retryDelayMs?: number;
}

export interface RecoverableLazyComponent<P extends object = Record<string, never>> {
  (props: P): ReactElement;
  /** Resets the internal React.lazy instance if it previously failed. */
  reset: () => boolean;
  /** Current lifecycle status of the lazy loader. */
  getStatus: () => RecoverableLazyStatus;
}

interface RegistryEntry {
  resetIfRejected: () => boolean;
}

const registry = new Set<RegistryEntry>();

/**
 * Resets all recoverableLazy components currently in the 'rejected' state so
 * the next render creates a fresh React.lazy instance and re-invokes the
 * dynamic import factory. Already-resolved components are untouched.
 */
export function resetFailedLazyComponents(): number {
  let resetCount = 0;
  for (const entry of registry) {
    if (entry.resetIfRejected()) {
      resetCount += 1;
    }
  }
  return resetCount;
}

export function recoverableLazy<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  options: RecoverableLazyOptions = {},
): RecoverableLazyComponent<ComponentProps<T>> {
  const maxRetries = Math.max(0, options.retries ?? 1);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 180);

  let status: RecoverableLazyStatus = 'idle';

  const createLazy = (): LazyExoticComponent<T> =>
    lazy(async () => {
      status = 'pending';
      let lastError: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          const mod = await factory();
          status = 'resolved';
          return mod;
        } catch (err) {
          lastError = err;
          if (attempt < maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          }
        }
      }
      status = 'rejected';
      throw lastError;
    });

  let currentLazy = createLazy();

  const resetIfRejected = (): boolean => {
    if (status !== 'rejected') return false;
    status = 'idle';
    currentLazy = createLazy();
    return true;
  };

  registry.add({ resetIfRejected });

  const Wrapper = ((props: ComponentProps<T>) =>
    createElement(currentLazy, props)) as RecoverableLazyComponent<ComponentProps<T>>;
  Wrapper.reset = resetIfRejected;
  Wrapper.getStatus = () => status;

  return Wrapper;
}
