'use client';

import { useCallback, useState } from 'react';

/**
 * Keeps a one-time password (generated on owner/staff creation or reset) for
 * the lifetime of the browser tab so it stays visible while navigating.
 *
 * Only values the server just issued are kept: existing passwords are hashes
 * and can never be displayed. `sessionStorage` is cleared when the tab closes,
 * and nothing is ever written to disk or sent anywhere.
 */
export function useRevealedPassword() {
  const [revealed, setRevealed] = useState<{ key: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const reveal = useCallback((key: string, password: string) => {
    try {
      window.sessionStorage.setItem(`admin-pw:${key}`, password);
    } catch {
      // Storage can be unavailable (private mode); the in-memory value still works.
    }
    setRevealed({ key, password });
    setCopied(false);
  }, []);

  const revealedFor = useCallback(
    (key: string): string | null => {
      if (revealed?.key === key) return revealed.password;
      try {
        return window.sessionStorage.getItem(`admin-pw:${key}`);
      } catch {
        return null;
      }
    },
    [revealed],
  );

  const copy = useCallback(
    async (key: string): Promise<boolean> => {
      const password = revealedFor(key);
      if (!password) return false;
      await navigator.clipboard.writeText(password);
      setCopied(true);
      return true;
    },
    [revealedFor],
  );

  return { reveal, revealedFor, copy, copied };
}
