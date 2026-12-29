'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useAuth } from '@/lib/auth/auth-provider';
import { useBusiness } from '@/lib/business/business-provider';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { WafaLogo } from '@/components/brand-logo';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { LogoutIcon, MenuIcon } from '@/components/admin/icons';
import { Button, Select } from '@/components/admin/ui';

/** Mobile menu toggle, business switcher, language switcher and sign-out. */
export function OwnerTopbar({ onMenu }: { onMenu: () => void }) {
  const t = useTranslations('owner.nav');
  const { me, logout } = useAuth();
  const { businesses, businessId, selectBusiness } = useBusiness();
  const router = useRouter();

  const [signOutOpen, setSignOutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-brand/10 bg-background/85 px-4 backdrop-blur sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          variant="ghost"
          size="sm"
          className="lg:hidden"
          onClick={onMenu}
          aria-label={t('openMenu')}
        >
          <MenuIcon className="size-5" />
        </Button>

        <WafaLogo width={54} className="lg:hidden" priority />

        {businesses.length > 1 ? (
          <Select
            value={businessId}
            onChange={(event) => selectBusiness(event.target.value)}
            aria-label={t('business')}
            className="max-w-56 py-1.5 text-xs"
          >
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </Select>
        ) : (
          <div className="leading-tight">
            <p className="text-xs font-semibold tracking-wider text-foreground/40 uppercase">
              {t('signedInAs')}
            </p>
            <p className="truncate text-sm font-semibold text-brand">
              {me?.phone ?? '—'}
              {businesses[0] ? ` · ${businesses[0].name}` : ''}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <LocaleSwitcher />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setSignOutOpen(true)}
          aria-label={t('signOut')}
        >
          <LogoutIcon className="size-4" />
          <span className="hidden sm:inline">{t('signOut')}</span>
        </Button>
      </div>

      <ConfirmDialog
        open={signOutOpen}
        title={t('signOutTitle')}
        description={t('signOutBody')}
        confirmLabel={t('signOut')}
        tone="danger"
        busy={busy}
        onCancel={() => setSignOutOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          await logout();
          setBusy(false);
          setSignOutOpen(false);
          router.replace('/owner/login');
        }}
      />
    </header>
  );
}
