'use client';

import { useState } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { Sidebar } from '@/components/admin/sidebar';
import { Topbar } from '@/components/admin/topbar';

/**
 * Protected Super Admin shell.
 *
 * The session bootstraps from the httpOnly refresh cookie, then /me must
 * report SUPER_ADMIN (the API enforces the role again on every request).
 *
 * `{children}` is always rendered: the per-page <RequireAuth> gate redirects
 * unauthenticated visitors, while the layout only hides the chrome. Dropping
 * `{children}` here would make Next.js skip the page segment during
 * prerendering and fail instant-navigation validation.
 */
export default function AdminPortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider role="SUPER_ADMIN">
      <PortalShell>{children}</PortalShell>
    </AuthProvider>
  );
}

function PortalShell({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const authenticated = status === 'authenticated';

  return (
    <div className="flex min-h-dvh bg-background">
      {authenticated ? <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} /> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {authenticated ? <Topbar onMenu={() => setMenuOpen(true)} /> : null}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
