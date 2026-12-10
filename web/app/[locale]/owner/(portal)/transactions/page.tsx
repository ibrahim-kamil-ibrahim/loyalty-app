'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  exportBusinessTransactionsCsv,
  listBusinessTransactions,
  type LedgerRow,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { usePaged } from '@/lib/hooks/use-api';
import { formatDateTime } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const TYPES: LedgerRow['type'][] = ['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'];

type Filters = { type: string; from: string; to: string };

export default function Page() {
  return (
    <RequireAuth>
      <TransactionsPage />
    </RequireAuth>
  );
}

function TransactionsPage() {
  const t = useTranslations('owner.transactions');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const [draft, setDraft] = useState<Filters>({ type: '', from: '', to: '' });
  const [filters, setFilters] = useState<Filters>({ type: '', from: '', to: '' });

  const query = {
    type: filters.type ? (filters.type as LedgerRow['type']) : undefined,
    from: filters.from ? `${filters.from}T00:00:00.000Z` : undefined,
    to: filters.to ? `${filters.to}T23:59:59.999Z` : undefined,
  };

  const paged = usePaged(
    (cursor) => listBusinessTransactions(businessId, { ...query, cursor, limit: 10 }),
    `${businessId}|${filters.type}|${filters.from}|${filters.to}`,
  );

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function exportCsv(): Promise<void> {
    setExporting(true);
    setExportError(null);
    try {
      const csv = await exportBusinessTransactionsCsv(businessId, query);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'transactions.csv';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError(t('exportError'));
    } finally {
      setExporting(false);
    }
  }

  function onFilter(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setFilters(draft);
  }

  const columns: Column<LedgerRow>[] = [
    {
      key: 'date',
      header: t('date'),
      render: (row) => (
        <span className="text-xs text-foreground/60">{formatDateTime(row.createdAt)}</span>
      ),
    },
    {
      key: 'type',
      header: t('type'),
      render: (row) => <StatusBadge status={row.type} />,
    },
    {
      key: 'customer',
      header: t('customer'),
      render: (row) => <span className="text-sm">{row.customer.phone}</span>,
      className: 'hidden sm:table-cell',
    },
    {
      key: 'staff',
      header: t('staff'),
      render: (row) => (
        <span className="text-xs text-foreground/50">{row.staff?.phone ?? '—'}</span>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'coins',
      header: t('coins'),
      render: (row) => (
        <span
          className={row.coins >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}
        >
          {row.coins > 0 ? '+' : ''}
          {row.coins}
        </span>
      ),
    },
    {
      key: 'amount',
      header: t('amount'),
      render: (row) => (
        <span className="text-xs text-foreground/60">{row.amountEtb ?? '—'}</span>
      ),
      className: 'hidden lg:table-cell',
    },
  ];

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

      <form
        onSubmit={onFilter}
        className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm"
      >
        <Field label={t('type')} htmlFor="type" className="w-40">
          <Select
            id="type"
            value={draft.type}
            onChange={(event) => setDraft({ ...draft, type: event.target.value })}
          >
            <option value="">{t('allTypes')}</option>
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {tCommon.has(`statuses.${type}`) ? tCommon(`statuses.${type}`) : type}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('from')} htmlFor="from" className="w-44">
          <Input
            id="from"
            type="date"
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </Field>
        <Field label={t('to')} htmlFor="to" className="w-44">
          <Input
            id="to"
            type="date"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </Field>
        <Button type="submit" variant="secondary">
          {t('filter')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setDraft({ type: '', from: '', to: '' });
            setFilters({ type: '', from: '', to: '' });
          }}
        >
          {t('clear')}
        </Button>
      </form>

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
