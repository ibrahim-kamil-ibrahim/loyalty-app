'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useAuth } from '@/lib/auth/auth-provider';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { WafaLogo } from '@/components/brand-logo';
import { ConfirmDialog } from './confirm-dialog';
import { LogoutIcon, MenuIcon } from './icons';
import { Button } from './ui';

/** Mobile menu toggle, language switcher and sign-out. */
export function Topbar({ onMenu }: { onMenu: () => void }) {
  const t = useTranslations('admin.nav');
  const tSettings = useTranslations('admin.settings');
  const { me, logout } = useAuth();
  const router = useRouter();
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-brand/10 bg-background/85 px-4 backdrop-blur sm:px-6">
      <div className="flex items-center gap-3">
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
        <div className="leading-tight">
          <p className="text-xs font-semibold tracking-wider text-foreground/40 uppercase">
            {t('signedInAs')}
          </p>
          <p className="text-sm font-semibold text-brand">{me?.phone ?? '—'}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <LocaleSwitcher />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setSignOutOpen(true)}
          aria-label={tSettings('signOut')}
        >
          <LogoutIcon className="size-4" />
          <span className="hidden sm:inline">{tSettings('signOut')}</span>
        </Button>
      </div>

      <ConfirmDialog
        open={signOutOpen}
        title={tSettings('signOutTitle')}
        description={tSettings('signOutBody')}
        confirmLabel={tSettings('signOut')}
        tone="primary"
        busy={busy}
        onCancel={() => setSignOutOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          await logout();
          setBusy(false);
          setSignOutOpen(false);
          router.replace('/admin/login');
        }}
      />
    </header>
  );
}
