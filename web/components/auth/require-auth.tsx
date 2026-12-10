'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useAuth } from '@/lib/auth/auth-provider';
import { PageLoader } from '@/components/admin/states';

/**
 * Session gate for one portal page.
 *
 * The check lives in the page (not the portal layout) on purpose: a layout that
 * returns a loader instead of `{children}` makes Next.js drop the whole page
 * segment while prerendering, which trips the dev-only instant-navigation
 * validation ("could not validate that a segment has instant navigation").
 * Rendering `{children}` unconditionally and gating each page keeps the segment
 * in the render tree and stops protected pages from fetching before the cookie
 * session has been restored.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const loginPath = pathname.startsWith('/owner') ? '/owner/login' : '/admin/login';

  useEffect(() => {
    if (status === 'unauthenticated') router.replace(loginPath);
  }, [status, router, loginPath]);

  if (status !== 'authenticated') return <PageLoader />;
  return <>{children}</>;
}
