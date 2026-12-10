'use client';

import { useTranslations } from 'next-intl';
import { getReport, getStats } from '@/lib/api/admin';
import { useApi } from '@/lib/hooks/use-api';
import { formatNumber } from '@/lib/utils';
import { BarChart, BreakdownBar } from '@/components/admin/bar-chart';
import { ErrorBlock } from '@/components/admin/states';
import { PageHeader } from '@/components/admin/page-header';
import { StatCard } from '@/components/admin/stat-card';
import { BusinessesIcon, CustomersIcon, FraudIcon, ReportsIcon } from '@/components/admin/icons';
import { RequireAuth } from '@/components/auth/require-auth';

/** Charts show the last 14 daily buckets; cards come from /admin/stats. */
const CHART_DAYS = 14;

export default function Page() {
  return (
    <RequireAuth>
      <DashboardPage />
    </RequireAuth>
  );
}

function DashboardPage() {
  const t = useTranslations('admin.dashboard');
  const tCommon = useTranslations('common');

  const stats = useApi(() => getStats(), 'stats');
  const report = useApi(() => getReport({ period: 'daily' }), 'report-daily');

  const buckets = (report.data?.buckets ?? []).slice(-CHART_DAYS);
  const groups = buckets.map((bucket) => ({
    label: bucket.bucket.slice(5),
    values: [bucket.coinsIssued, bucket.coinsRedeemed],
  }));

  const statusLabel = (status: string) =>
    tCommon.has(`statuses.${status}`) ? tCommon(`statuses.${status}`) : status;

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {stats.error ? <ErrorBlock message={stats.error} onRetry={stats.reload} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('businesses')}
          value={stats.data ? formatNumber(stats.data.businesses.total) : '…'}
          hint={
            stats.data
              ? t('businessesHint', {
                  active: stats.data.businesses.active,
                  pending: stats.data.businesses.pending,
                })
              : undefined
          }
          icon={<BusinessesIcon className="size-5" />}
        />
        <StatCard
          label={t('customers')}
          value={stats.data ? formatNumber(stats.data.users.clients) : '…'}
          hint={stats.data ? t('customersHint', { count: stats.data.users.total }) : undefined}
          icon={<CustomersIcon className="size-5" />}
          tone="sky"
        />
        <StatCard
          label={t('transactions')}
          value={stats.data ? formatNumber(stats.data.redemptions.used) : '…'}
          hint={
            stats.data ? t('transactionsHint', { used: stats.data.redemptions.used }) : undefined
          }
          icon={<ReportsIcon className="size-5" />}
          tone="accent"
        />
        <StatCard
          label={t('coinsOutstanding')}
          value={stats.data ? formatNumber(stats.data.coins.outstanding) : '…'}
          hint={t('coinsOutstandingHint')}
          icon={<FraudIcon className="size-5" />}
          tone="rose"
        />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground/80">{t('issuedVsRedeemed')}</h2>
            <span className="text-[11px] font-medium text-foreground/40">{t('last30Days')}</span>
          </div>
          {report.error ? (
            <ErrorBlock message={report.error} onRetry={report.reload} />
          ) : (
            <BarChart
              groups={groups}
              series={[
                { name: t('issued'), className: 'bg-brand' },
                { name: t('redeemed'), className: 'bg-accent' },
              ]}
              formatValue={(value) => formatNumber(value)}
              emptyLabel={t('noChartData')}
            />
          )}
        </section>

        <div className="flex flex-col gap-4">
          <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold text-foreground/80">
              {t('businessStatus')}
            </h2>
            <BreakdownBar
              segments={[
                {
                  label: t('active'),
                  value: stats.data?.businesses.active ?? 0,
                  className: 'bg-emerald-500',
                },
                {
                  label: t('pending'),
                  value: stats.data?.businesses.pending ?? 0,
                  className: 'bg-amber-400',
                },
                {
                  label: t('suspended'),
                  value: stats.data?.businesses.suspended ?? 0,
                  className: 'bg-red-500',
                },
              ]}
            />
          </section>

          <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold text-foreground/80">{t('redemptions')}</h2>
            <BreakdownBar
              segments={[
                {
                  label: statusLabel('USED'),
                  value: stats.data?.redemptions.used ?? 0,
                  className: 'bg-emerald-500',
                },
                {
                  label: statusLabel('PENDING'),
                  value: stats.data?.redemptions.pending ?? 0,
                  className: 'bg-amber-400',
                },
                {
                  label: statusLabel('EXPIRED'),
                  value: stats.data?.redemptions.expired ?? 0,
                  className: 'bg-slate-400',
                },
                {
                  label: statusLabel('CANCELLED'),
                  value: stats.data?.redemptions.cancelled ?? 0,
                  className: 'bg-red-400',
                },
              ]}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
