'use client';

import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import type { Page } from '@/lib/api/types';

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Request failed.';
}

/**
 * Runs an async loader whenever `key` changes (or `reload()` is called).
 *
 * `key` is a string instead of a dependency array so pages can pass filter
 * state safely. Loading is derived from the last settled key, so the effect
 * itself never calls setState synchronously.
 */
export function useApi<T>(
  load: () => Promise<T>,
  key: string,
): AsyncState<T> & { reload: () => void } {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{ key: string; data: T | null; error: string | null } | null>(
    null,
  );

  const currentKey = `${key}|${tick}`;
  const runLoad = useEffectEvent(load);

  useEffect(() => {
    let cancelled = false;

    runLoad()
      .then((data) => {
        if (!cancelled) setResult({ key: currentKey, data, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setResult({ key: currentKey, data: null, error: errorMessage(error) });
      });

    return () => {
      cancelled = true;
    };
  }, [currentKey]);

  const settled = result?.key === currentKey ? result : null;
  const reload = useCallback(() => setTick((value) => value + 1), []);

  return {
    data: settled?.data ?? null,
    error: settled?.error ?? null,
    loading: settled === null,
    reload,
  };
}

/**
 * Cursor pagination on top of `useApi`.
 *
 * The cursor stack is tagged with `key`: changing a filter resets it without
 * an effect or a stale extra request.
 */
export function usePaged<T>(
  load: (cursor?: string) => Promise<Page<T>>,
  key: string,
): AsyncState<Page<T>> & {
  reload: () => void;
  next: () => void;
  previous: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
} {
  const [pagination, setPagination] = useState<{ key: string; stack: string[] }>({
    key,
    stack: [],
  });

  const stack = pagination.key === key ? pagination.stack : [];
  const cursor = stack.at(-1);

  const state = useApi(() => load(cursor), `${key}|${cursor ?? ''}`);

  return {
    ...state,
    reload: state.reload,
    hasPrevious: stack.length > 0,
    hasNext: Boolean(state.data?.nextCursor),
    next: () =>
      setPagination((current) => {
        const currentStack = current.key === key ? current.stack : [];
        const nextCursor = state.data?.nextCursor;
        return nextCursor
          ? { key, stack: [...currentStack, nextCursor] }
          : { key, stack: currentStack };
      }),
    previous: () =>
      setPagination((current) => ({
        key,
        stack: (current.key === key ? current.stack : []).slice(0, -1),
      })),
  };
}

/** Small helper for one-off mutations (forms, dialogs). */
export function useAction(): {
  busy: boolean;
  error: string | null;
  run: (action: () => Promise<void>) => Promise<boolean>;
  reset: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, run, reset: () => setError(null) };
}
