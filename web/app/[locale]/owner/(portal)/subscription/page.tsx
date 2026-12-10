'use client';

import { useTranslations } from 'next-intl';
import { listBusinessSubscriptions } from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useApi } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock } from '@/components/admin/states';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <SubscriptionPage />
    </RequireAuth>
  );
}

function SubscriptionPage() {
  const t = useTranslations('owner.subscription');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const subscriptions = useApi(() => listBusinessSubscriptions(businessId), businessId);
  const current = subscriptions.data?.find((row) => row.status === 'ACTIVE') ?? subscriptions.data?.[0];

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {subscriptions.error ? (
        <ErrorBlock message={subscriptions.error} onRetry={subscriptions.reload} />
      ) : subscriptions.loading && !subscriptions.data ? (
        <LoadingBlock rows={3} />
      ) : !current ? (
        <div className="rounded-2xl border border-dashed border-brand/20 bg-white/60 p-10 text-center">
          <h2 className="text-lg font-semibold text-brand">{t('none')}</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-foreground/55">{t('noneBody')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <section className="rounded-2xl border border-brand/10 bg-white p-6 shadow-sm">
            <p className="text-xs font-semibold tracking-wider text-foreground/45 uppercase">
              {t('current')}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <StatusBadge status={current.plan} />
              <StatusBadge status={current.status} />
              <span className="text-sm text-foreground/55">
                {formatDate(current.startsAt)} → {formatDate(current.endsAt)}
              </span>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-brand/10 bg-white shadow-sm">
            <h2 className="border-b border-brand/10 px-5 py-3 text-sm font-semibold text-foreground/80">
              {t('history')}
            </h2>
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-soft/60 text-[11px] tracking-wider text-brand/80 uppercase">
                <tr>
                  <th className="px-5 py-3 font-semibold">{t('plan')}</th>
                  <th className="px-5 py-3 font-semibold">{tCommon('status')}</th>
                  <th className="px-5 py-3 font-semibold">{t('startsAt')}</th>
                  <th className="px-5 py-3 font-semibold">{t('endsAt')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand/5">
                {subscriptions.data?.map((row) => (
                  <tr key={row.id}>
                    <td className="px-5 py-3">
                      <StatusBadge status={row.plan} />
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="px-5 py-3 text-xs text-foreground/60">{formatDate(row.startsAt)}</td>
                    <td className="px-5 py-3 text-xs text-foreground/60">{formatDate(row.endsAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
