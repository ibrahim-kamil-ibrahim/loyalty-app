'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { getBusinessReport, getBusinessReportCsv } from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useApi } from '@/lib/hooks/use-api';
import { formatNumber } from '@/lib/utils';
import { BarChart } from '@/components/admin/bar-chart';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock } from '@/components/admin/states';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

type Period = 'daily' | 'weekly' | 'monthly';

export default function Page() {
  return (
    <RequireAuth>
      <OwnerReportsPage />
    </RequireAuth>
  );
}

function OwnerReportsPage() {
  const t = useTranslations('owner.reports');

  const { businessId } = useBusiness();
  const [period, setPeriod] = useState<Period>('daily');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const range = {
    period,
    from: from ? `${from}T00:00:00.000Z` : undefined,
    to: to ? `${to}T23:59:59.999Z` : undefined,
  };

  const report = useApi(() => getBusinessReport(businessId, range), `${businessId}|${period}|${from}|${to}`);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function exportCsv(): Promise<void> {
    setExporting(true);
    setExportError(null);
    try {
      const csv = await getBusinessReportCsv(businessId, range);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `report-${period}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError(t('exportError'));
    } finally {
      setExporting(false);
    }
  }

  const data = report.data;

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <Button variant="secondary" onClick={() => void exportCsv()} disabled={exporting}>
            {exporting ? <Spinner /> : null}
            {t('export')}
          </Button>
        }
      />

      {exportError ? (
        <Alert tone="error" className="mb-4">
          {exportError}
        </Alert>
      ) : null}

      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
        <Field label={t('period')} htmlFor="period" className="w-40">
          <Select id="period" value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
            <option value="daily">{t('daily')}</option>
            <option value="weekly">{t('weekly')}</option>
            <option value="monthly">{t('monthly')}</option>
          </Select>
        </Field>
        <Field label={t('from')} htmlFor="from" className="w-44">
          <Input id="from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label={t('to')} htmlFor="to" className="w-44">
          <Input id="to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
      </div>

      {report.error ? <ErrorBlock message={report.error} onRetry={report.reload} /> : null}

      {data ? (
        <div className="flex flex-col gap-4">
          <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold text-foreground/80">
              {t('issued')} vs {t('redeemed')}
            </h2>
            <BarChart
              groups={data.buckets.map((bucket) => ({
                label: bucket.bucket,
                values: [bucket.coinsIssued, bucket.coinsRedeemed],
              }))}
              series={[
                { name: t('issued'), className: 'bg-brand' },
                { name: t('redeemed'), className: 'bg-accent' },
              ]}
              formatValue={(value) => formatNumber(value)}
              emptyLabel={t('empty')}
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <section className="overflow-hidden rounded-2xl border border-brand/10 bg-white shadow-sm">
              <table className="w-full text-left text-sm">
                <thead className="bg-brand-soft/60 text-[11px] tracking-wider text-brand/80 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{t('bucket')}</th>
                    <th className="px-4 py-3 text-end font-semibold">{t('issued')}</th>
                    <th className="px-4 py-3 text-end font-semibold">{t('redeemed')}</th>
                    <th className="hidden px-4 py-3 text-end font-semibold sm:table-cell">
                      {t('activeCustomers')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand/5">
                  {data.buckets.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-foreground/45">
                        {t('empty')}
                      </td>
                    </tr>
                  ) : (
                    data.buckets.map((bucket) => (
                      <tr key={bucket.bucket}>
                        <td className="px-4 py-2.5 font-medium">{bucket.bucket}</td>
                        <td className="px-4 py-2.5 text-end">{formatNumber(bucket.coinsIssued)}</td>
                        <td className="px-4 py-2.5 text-end">{formatNumber(bucket.coinsRedeemed)}</td>
                        <td className="hidden px-4 py-2.5 text-end sm:table-cell">
                          {bucket.activeCustomers}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="border-t border-brand/10 bg-brand-soft/30 text-xs font-semibold text-brand">
                  <tr>
                    <td className="px-4 py-2.5">{t('totals')}</td>
                    <td className="px-4 py-2.5 text-end">{formatNumber(data.totals.coinsIssued)}</td>
                    <td className="px-4 py-2.5 text-end">{formatNumber(data.totals.coinsRedeemed)}</td>
                    <td className="hidden px-4 py-2.5 text-end sm:table-cell">
                      {data.totals.activeCustomers}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5">{t('revenue')}</td>
                    <td colSpan={3} className="px-4 py-2.5 text-end">
                      ETB {formatNumber(Number(data.totals.amountEtb))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </section>

            <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-foreground/80">{t('topServices')}</h2>
              {data.topServices.length === 0 ? (
                <p className="text-sm text-foreground/45">{t('empty')}</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {data.topServices.map((service, index) => (
                    <li key={service.serviceId} className="flex items-center gap-3">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground/85">
                          {service.name}
                        </p>
                        <p className="text-xs text-foreground/45">
                          {t('redemptions')}: {service.redemptions} · {t('service')}: {service.coins}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
