'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { listCustomers } from '@/lib/api/admin';
import type { AdminCustomer } from '@/lib/api/types';
import { usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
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
  const t = useTranslations('admin.customers');
  const tCommon = useTranslations('common');

  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');

  const paged = usePaged(
    (cursor) => listCustomers({ search: search || undefined, cursor, limit: 10 }),
    search,
  );

  const [selected, setSelected] = useState<AdminCustomer | null>(null);

  const languageLabel = (language: AdminCustomer['language']) =>
    tCommon.has(`statuses.${language}`) ? tCommon(`statuses.${language}`) : language;

  const columns: Column<AdminCustomer>[] = [
    {
      key: 'phone',
      header: t('phone'),
      render: (customer) => (
        <div>
          <p className="font-semibold text-foreground/90">{customer.phone}</p>
          <p className="text-xs text-foreground/45">{customer.email ?? t('noEmail')}</p>
        </div>
      ),
    },
    {
      key: 'language',
      header: t('language'),
      render: (customer) => languageLabel(customer.language),
      className: 'hidden md:table-cell',
    },
    {
      key: 'wallets',
      header: t('wallets'),
      render: (customer) => <span className="font-medium">{customer.wallets}</span>,
      className: 'hidden sm:table-cell',
    },
    {
      key: 'coins',
      header: t('totalCoins'),
      render: (customer) => (
        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-500/20 ring-inset">
          {customer.totalCoins}
        </span>
      ),
    },
    {
      key: 'created',
      header: t('joined'),
      render: (customer) => (
        <span className="text-xs text-foreground/50">{formatDate(customer.createdAt)}</span>
      ),
      className: 'hidden lg:table-cell',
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
        rowKey={(customer) => customer.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        onRowClick={setSelected}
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
        title={selected?.phone ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <dl>
            <DetailRow label={tCommon('id')}>
              <code className="text-xs">{selected.id}</code>
            </DetailRow>
            <DetailRow label={t('phone')}>{selected.phone}</DetailRow>
            <DetailRow label={t('email')}>{selected.email ?? t('noEmail')}</DetailRow>
            <DetailRow label={t('language')}>{languageLabel(selected.language)}</DetailRow>
            <DetailRow label={tCommon('status')}>
              <StatusBadge status={selected.status} />
            </DetailRow>
            <DetailRow label={t('wallets')}>{selected.wallets}</DetailRow>
            <DetailRow label={t('totalCoins')}>{selected.totalCoins}</DetailRow>
            <DetailRow label={t('joined')}>{formatDate(selected.createdAt)}</DetailRow>
          </dl>
        ) : null}
      </Drawer>
    </div>
  );
}
