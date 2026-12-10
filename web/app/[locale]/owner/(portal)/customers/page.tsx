'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { listBusinessCustomers, listBusinessTransactions, type CustomerWallet } from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useApi, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { EmptyBlock } from '@/components/admin/states';
import { Button, Input } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <CustomersPage />
    </RequireAuth>
  );
}

function CustomersPage() {
  const t = useTranslations('owner.customers');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');

  const paged = usePaged(
    (cursor) => listBusinessCustomers(businessId, { search: search || undefined, cursor, limit: 10 }),
    `${businessId}|${search}`,
  );

  const [selected, setSelected] = useState<CustomerWallet | null>(null);

  const languageLabel = (language: CustomerWallet['customer']['language']) =>
    tCommon.has(`statuses.${language}`) ? tCommon(`statuses.${language}`) : language;

  const columns: Column<CustomerWallet>[] = [
    {
      key: 'phone',
      header: t('phone'),
      render: (wallet) => (
        <div>
          <p className="font-semibold text-foreground/90">{wallet.customer.phone}</p>
          <p className="text-xs text-foreground/45">{wallet.customer.email ?? '—'}</p>
        </div>
      ),
    },
    {
      key: 'language',
      header: t('language'),
      render: (wallet) => languageLabel(wallet.customer.language),
      className: 'hidden md:table-cell',
    },
    {
      key: 'balance',
      header: t('balance'),
      render: (wallet) => (
        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-500/20 ring-inset">
          {wallet.balance} {t('coins')}
        </span>
      ),
    },
    {
      key: 'joined',
      header: t('joined'),
      render: (wallet) => (
        <span className="text-xs text-foreground/50">{formatDate(wallet.joinedAt)}</span>
      ),
      className: 'hidden sm:table-cell',
    },
  ];

  function onSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSearch(searchDraft.trim());
  }

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <form onSubmit={onSearch} className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          value={searchDraft}
          onChange={(event) => setSearchDraft(event.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={tCommon('search')}
          className="max-w-xs"
        />
        <Button type="submit" variant="secondary">
          {tCommon('search')}
        </Button>
      </form>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(wallet) => wallet.customer.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        onRowClick={setSelected}
        emptyMessage={
          <span>
            <span className="block font-semibold text-foreground/70">{t('empty')}</span>
            <span className="mt-1 block">{t('emptyBody')}</span>
          </span>
        }
      />

      <PaginationBar
        hasPrevious={paged.hasPrevious}
        hasNext={paged.hasNext}
        loading={paged.loading}
        onPrevious={paged.previous}
        onNext={paged.next}
        count={paged.data?.data.length}
      />

      <Drawer
        open={selected !== null}
        title={selected?.customer.phone ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="flex flex-col gap-5">
            <dl>
              <DetailRow label={tCommon('id')}>
                <code className="text-xs">{selected.customer.id}</code>
              </DetailRow>
              <DetailRow label={t('phone')}>{selected.customer.phone}</DetailRow>
              <DetailRow label={t('email')}>{selected.customer.email ?? '—'}</DetailRow>
              <DetailRow label={t('language')}>{languageLabel(selected.customer.language)}</DetailRow>
              <DetailRow label={t('balance')}>
                {selected.balance} {t('coins')}
              </DetailRow>
              <DetailRow label={t('joined')}>{formatDate(selected.joinedAt)}</DetailRow>
            </dl>

            <CustomerHistory customerId={selected.customer.id} />
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}

/** Recent ledger rows for one customer (loaded only while the drawer is open). */
function CustomerHistory({ customerId }: { customerId: string }) {
  const t = useTranslations('owner.customers');
  const { businessId } = useBusiness();
  const history = useApi(
    () => listBusinessTransactions(businessId, { customerId, limit: 10 }),
    `${businessId}|${customerId}`,
  );

  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wider text-foreground/45 uppercase">
        {t('recentHistory')}
      </h3>

      {history.error ? (
        <p className="text-sm text-red-600">{history.error}</p>
      ) : history.loading && !history.data ? (
        <p className="text-sm text-foreground/45">…</p>
      ) : (history.data?.data.length ?? 0) === 0 ? (
        <EmptyBlock>{t('noHistory')}</EmptyBlock>
      ) : (
        <ul className="divide-y divide-brand/5 rounded-xl border border-brand/10 px-3">
          {history.data?.data.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <StatusBadge status={row.type} />
                <span className="truncate text-xs text-foreground/50">
                  {formatDate(row.createdAt)}
                </span>
              </div>
              <span
                className={
                  row.coins >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'
                }
              >
                {row.coins > 0 ? '+' : ''}
                {row.coins}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
