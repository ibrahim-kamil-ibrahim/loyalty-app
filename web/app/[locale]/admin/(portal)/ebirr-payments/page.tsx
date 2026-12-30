'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  getEbirrSummary,
  listEbirrPayments,
  type EbirrPaymentRow,
} from '@/lib/api/admin';
import { useApi, usePaged } from '@/lib/hooks/use-api';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { StatCard } from '@/components/admin/stat-card';
import { Alert, Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const TABS = [
  '',
  'AUTO_VERIFIED',
  'AUTO_REWARDED',
  'PENDING',
  'UNMATCHED',
  'DUPLICATE',
  'NO_REWARD',
  'REWARD_FAILED',
  'FAILED',
  'REVERSED',
];

export default function Page() {
  return (
    <RequireAuth>
      <EbirrPaymentsPage />
    </RequireAuth>
  );
}

function EbirrPaymentsPage() {
  const t = useTranslations('admin.ebirrPayments');
  const summary = useApi(() => getEbirrSummary(), 'ebirr-summary');
  const [tab, setTab] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');

  const paged = usePaged(
    (cursor) => listEbirrPayments({ tab: tab || undefined, search: search || undefined, cursor, limit: 10 }),
    `${tab}|${search}`,
  );

  const columns: Column<EbirrPaymentRow>[] = [
    {
      key: 'ref',
      header: t('reference'),
      render: (row) => <span className="font-mono text-xs">{row.transactionRef ?? '—'}</span>,
    },
    {
      key: 'amount',
      header: t('amount'),
      render: (row) => <span className="font-semibold">ETB {formatNumber(Number(row.amountEtb))}</span>,
    },
    {
      key: 'customer',
      header: t('customer'),
      render: (row) => (
        <div className="text-xs">
          <div>{row.customerName ?? '—'}</div>
          <div className="text-foreground/45">{row.customerPhone ?? '—'}</div>
        </div>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'business',
      header: t('business'),
      render: (row) => <span className="text-xs">{row.businessName}</span>,
      className: 'hidden lg:table-cell',
    },
    {
      key: 'date',
      header: t('date'),
      render: (row) => <span className="text-xs text-foreground/60">{formatDateTime(row.transactionAt)}</span>,
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => (
        <StatusBadge status={row.status === 'REWARDED' ? 'VERIFIED' : row.status} />
      ),
    },
    {
      key: 'reward',
      header: t('reward'),
      render: (row) => <StatusBadge status={row.rewardStatus} />,
    },
    {
      key: 'reason',
      header: t('reason'),
      render: (row) => (
        <div className="max-w-56 text-xs">
          <div>{row.rewardReason ?? row.failureReason ?? row.verificationReason ?? '—'}</div>
          {row.autoRewarded ? (
            <span className="mt-1 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
              {t('autoRewarded')}
            </span>
          ) : row.autoVerified ? (
            <span className="mt-1 inline-block rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
              {t('autoVerified')}
            </span>
          ) : null}
        </div>
      ),
    },
  ];

  const data = summary.data;

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {summary.error ? (
        <Alert tone="error" className="mb-4">
          {summary.error}
        </Alert>
      ) : null}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('autoVerified')} value={data?.autoVerified ?? 0} />
        <StatCard label={t('autoRewarded')} value={data?.autoRewarded ?? 0} tone="sky" />
        <StatCard label={t('pendingReview')} value={data?.pendingReview ?? 0} tone="accent" />
        <StatCard label={t('unmatched')} value={data?.unmatchedCustomers ?? 0} tone="rose" />
        <StatCard label={t('duplicates')} value={data?.duplicates ?? 0} />
        <StatCard label={t('failed')} value={data?.failed ?? 0} tone="rose" />
        <StatCard label={t('noReward')} value={data?.noReward ?? 0} tone="accent" />
        <StatCard label={t('rewardFailed')} value={data?.rewardFailed ?? 0} tone="rose" />
        <StatCard
          label={t('revenue')}
          value={`ETB ${formatNumber(Number(data?.totalRevenueEtb ?? 0))}`}
        />
        <StatCard
          label={t('coinsDistributed')}
          value={formatNumber(data?.totalCoinsDistributed ?? 0)}
          tone="sky"
        />
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
        <Field label={t('view')} htmlFor="ebirr-tab" className="w-56">
          <Select id="ebirr-tab" value={tab} onChange={(event) => setTab(event.target.value)}>
            {TABS.map((value) => (
              <option key={value || 'all'} value={value}>
                {value ? t(`tabs.${value}`) : t('tabs.ALL')}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('search')} htmlFor="ebirr-search" className="min-w-56 flex-1">
          <Input
            id="ebirr-search"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <Button
          variant="secondary"
          onClick={() => {
            setSearch(searchDraft.trim());
            summary.reload();
            paged.reload();
          }}
        >
          {t('apply')}
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(row) => row.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        emptyMessage={t('empty')}
      />
      <PaginationBar
        hasPrevious={paged.hasPrevious}
        hasNext={paged.hasNext}
        loading={paged.loading}
        onPrevious={paged.previous}
        onNext={paged.next}
        count={paged.data?.data.length}
      />
    </div>
  );
}
