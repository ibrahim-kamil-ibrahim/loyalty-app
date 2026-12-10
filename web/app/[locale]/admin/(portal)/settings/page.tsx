'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useAuth } from '@/lib/auth/auth-provider';
import { API_URL } from '@/lib/api/client';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DetailRow } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { Button } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-foreground/80">{title}</h2>
      {children}
    </section>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <SettingsPage />
    </RequireAuth>
  );
}

function SettingsPage() {
  const t = useTranslations('admin.settings');
  const tCommon = useTranslations('common');
  const { me, logout } = useAuth();
  const router = useRouter();

  const [signOutOpen, setSignOutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const languageLabel = me
    ? tCommon.has(`statuses.${me.language}`)
      ? tCommon(`statuses.${me.language}`)
      : me.language
    : '—';

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('account')}>
          <dl>
            <DetailRow label={t('phone')}>{me?.phone ?? '—'}</DetailRow>
            <DetailRow label={t('email')}>{me?.email ?? '—'}</DetailRow>
            <DetailRow label={t('role')}>{me ? <StatusBadge status={me.role} /> : '—'}</DetailRow>
            <DetailRow label={t('userId')}>
              <code className="text-xs">{me?.id ?? '—'}</code>
            </DetailRow>
            <DetailRow label={tCommon('language')}>{languageLabel}</DetailRow>
          </dl>
        </Card>

        <Card title={tCommon('language')}>
          <LocaleSwitcher />
          <p className="mt-3 text-xs text-foreground/50">{t('languageHint')}</p>
        </Card>

        <Card title={t('session')}>
          <Button variant="danger" onClick={() => setSignOutOpen(true)}>
            {t('signOut')}
          </Button>
        </Card>

        <Card title={t('about')}>
          <dl>
            <DetailRow label={t('apiUrl')}>
              <code className="text-xs">{API_URL}</code>
            </DetailRow>
            <DetailRow label={t('version')}>0.1.0</DetailRow>
            <DetailRow label={t('environment')}>{process.env.NODE_ENV}</DetailRow>
            <DetailRow label={tCommon('details')}>{t('developer')}</DetailRow>
          </dl>
        </Card>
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
          router.replace('/admin/login');
        }}
      />
    </div>
  );
}
