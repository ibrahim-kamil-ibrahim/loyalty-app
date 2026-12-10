'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { getBusinessReport, listBusinessTransactions } from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useApi } from '@/lib/hooks/use-api';
import { formatDate, formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { BarChart } from '@/components/admin/bar-chart';
import { PageHeader } from '@/components/admin/page-header';
import { StatCard } from '@/components/admin/stat-card';
import { ErrorBlock } from '@/components/admin/states';
import { CoinIcon, CustomersIcon, ReportsIcon, TransactionsIcon } from '@/components/admin/icons';
import { RequireAuth } from '@/components/auth/require-auth';

const CHART_DAYS = 14;

export default function Page() {
  return (
    <RequireAuth>
      <OwnerDashboardPage />
    </RequireAuth>
  );
}

function OwnerDashboardPage() {
  const t = useTranslations('owner.dashboard');
  const tCommon = useTranslations('common');
  const { businessId, businesses } = useBusiness();

  const businessName = businesses.find((business) => business.id === businessId)?.name ?? '';

  const report = useApi(
    () => getBusinessReport(businessId, { period: 'daily' }),
    `report|${businessId}`,
  );
  const recent = useApi(
    () => listBusinessTransactions(businessId, { limit: 5 }),
    `recent|${businessId}`,
  );

  const totals = report.data?.totals;
  const buckets = (report.data?.buckets ?? []).slice(-CHART_DAYS);

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle', { business: businessName })} />

      {report.error ? <ErrorBlock message={report.error} onRetry={report.reload} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('customers')}
          value={totals ? formatNumber(totals.activeCustomers) : '…'}
          hint={t('customersHint')}
          icon={<CustomersIcon className="size-5" />}
          tone="sky"
        />
        <StatCard
          label={t('coinsIssued')}
          value={totals ? formatNumber(totals.coinsIssued) : '…'}
          icon={<CoinIcon className="size-5" />}
        />
        <StatCard
          label={t('coinsRedeemed')}
          value={totals ? formatNumber(totals.coinsRedeemed) : '…'}
          icon={<ReportsIcon className="size-5" />}
          tone="accent"
        />
        <StatCard
          label={t('revenueInfluenced')}
          value={totals ? `ETB ${formatNumber(Number(totals.amountEtb))}` : '…'}
          hint={t('revenueInfluencedHint')}
          icon={<TransactionsIcon className="size-5" />}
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
              groups={buckets.map((bucket) => ({
                label: bucket.bucket.slice(5),
                values: [bucket.coinsIssued, bucket.coinsRedeemed],
              }))}
              series={[
                { name: t('coinsIssued'), className: 'bg-brand' },
                { name: t('coinsRedeemed'), className: 'bg-accent' },
              ]}
              formatValue={(value) => formatNumber(value)}
              emptyLabel={t('noChartData')}
            />
          )}
        </section>

        <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-foreground/80">{t('topServices')}</h2>
          {(report.data?.topServices.length ?? 0) === 0 ? (
            <p className="text-sm text-foreground/45">{t('noActivity')}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {report.data?.topServices.map((service, index) => (
                <li key={service.serviceId} className="flex items-center gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground/85">{service.name}</p>
                    <p className="text-xs text-foreground/45">
                      {service.redemptions} · {service.coins} {tCommon('coins')}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground/80">{t('recentTransactions')}</h2>
          <Link
            href="/owner/transactions"
            className="text-xs font-semibold text-brand underline-offset-2 hover:underline"
          >
            {t('viewAll')}
          </Link>
        </div>

        {recent.error ? (
          <ErrorBlock message={recent.error} onRetry={recent.reload} />
        ) : (recent.data?.data.length ?? 0) === 0 ? (
          <p className="py-4 text-sm text-foreground/45">{t('noActivity')}</p>
        ) : (
          <ul className="divide-y divide-brand/5">
            {recent.data?.data.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusBadge status={row.type} />
                  <span className="truncate text-foreground/60">{row.customer.phone}</span>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className={row.coins >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>
                    {row.coins > 0 ? '+' : ''}
                    {row.coins}
                  </span>
                  <span className="text-xs text-foreground/40">{formatDate(row.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
