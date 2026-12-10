'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { BusinessProvider, useBusiness } from '@/lib/business/business-provider';
import { OwnerSidebar } from '@/components/owner/sidebar';
import { OwnerTopbar } from '@/components/owner/topbar';

/**
 * Protected Business Owner shell (route group /owner).
 *
 * Role and business scoping come from the token + /me; the API re-checks
 * ownership on every request, so the UI can never widen access.
 *
 * `{children}` is always rendered so the page segments survive prerendering;
 * each page gates itself with <RequireAuth>.
 */
export default function OwnerPortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider role="OWNER">
      <BusinessProvider>
        <OwnerShell>{children}</OwnerShell>
      </BusinessProvider>
    </AuthProvider>
  );
}

function OwnerShell({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const { businesses } = useBusiness();
  const t = useTranslations('owner.nav');
  const [menuOpen, setMenuOpen] = useState(false);

  const authenticated = status === 'authenticated';
  const noBusiness = authenticated && businesses.length === 0;

  return (
    <div className="flex min-h-dvh bg-background">
      {authenticated ? <OwnerSidebar open={menuOpen} onClose={() => setMenuOpen(false)} /> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {authenticated ? <OwnerTopbar onMenu={() => setMenuOpen(true)} /> : null}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {noBusiness ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-dashed border-brand/20 bg-white/60 p-8 text-center">
              <h1 className="text-lg font-semibold text-brand">{t('noBusinessTitle')}</h1>
              <p className="mt-2 text-sm text-foreground/60">{t('noBusinessBody')}</p>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
