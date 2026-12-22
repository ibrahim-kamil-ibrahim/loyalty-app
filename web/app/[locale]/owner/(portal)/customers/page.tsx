'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  activateCustomerWallet,
  listBusinessCustomers,
  listBusinessTransactions,
  setCustomerSmsOptOut,
  type CustomerWallet,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { EmptyBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Button, Field, Input } from '@/components/admin/ui';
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
  const [activateOpen, setActivateOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();

  async function onActivate(): Promise<void> {
    if (!selected || reason.trim().length < 3) return;
    let updated: CustomerWallet | null = null;
    const ok = await action.run(async () => {
      updated = await activateCustomerWallet(businessId, selected.customer.id, reason.trim());
    });
    if (ok && updated) {
      setSelected(updated);
      setActivateOpen(false);
      setReason('');
      setToast(t('activatedToast'));
      paged.reload();
    }
  }

  async function onToggleSmsOptOut(wallet: CustomerWallet): Promise<void> {
    let updated: CustomerWallet | null = null;
    const ok = await action.run(async () => {
      updated = await setCustomerSmsOptOut(
        businessId,
        wallet.customer.id,
        !wallet.customer.smsOptOut,
      );
    });
    if (ok && updated) {
      setSelected(updated);
      setToast(t('smsOptOutToast'));
      paged.reload();
    }
  }

  const languageLabel = (language: CustomerWallet['customer']['language']) =>
    tCommon.has(`statuses.${language}`) ? tCommon(`statuses.${language}`) : language;

  const columns: Column<CustomerWallet>[] = [
    {
      key: 'phone',
      header: t('phone'),
      render: (wallet) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-semibold text-foreground/90">
              {wallet.customer.displayName || wallet.customer.phone}
            </p>
            {wallet.customerCode ? (
              <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 ring-1 ring-amber-400/40 ring-inset">
                {wallet.customerCode}
              </span>
            ) : null}
            {!wallet.customer.claimed ? (
              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-300/60 ring-inset">
                {t('unclaimed')}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-foreground/45">
            {wallet.customer.phone}
            {wallet.customer.email ? ` · ${wallet.customer.email}` : ''}
          </p>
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
      key: 'status',
      header: t('status'),
      render: (wallet) => <StatusBadge status={wallet.wallet.activated ? 'ACTIVE' : 'LOCKED'} />,
    },
    {
      key: 'progress',
      header: t('progress'),
      render: (wallet) =>
        wallet.wallet.threshold != null ? (
          <span className="text-xs text-foreground/70">
            {wallet.balance} / {wallet.wallet.threshold}
          </span>
        ) : (
          <span className="text-xs text-foreground/45">{t('noThreshold')}</span>
        ),
      className: 'hidden sm:table-cell',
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
        title={selected?.customer.displayName || selected?.customer.phone || ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="flex flex-col gap-5">
            <dl>
              <DetailRow label={tCommon('id')}>
                <code className="text-xs">{selected.customer.id}</code>
              </DetailRow>
              {selected.customerCode ? (
                <DetailRow label={t('customerCode')}>
                  <code className="rounded bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold text-amber-900">
                    {selected.customerCode}
                  </code>
                </DetailRow>
              ) : null}
              <DetailRow label={t('phone')}>{selected.customer.phone}</DetailRow>
              <DetailRow label={t('email')}>{selected.customer.email ?? '—'}</DetailRow>
              <DetailRow label={t('appStatus')}>
                {selected.customer.claimed ? (
                  <span className="text-xs font-medium text-emerald-700">{t('appInstalled')}</span>
                ) : (
                  <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300/60 ring-inset">
                    {t('unclaimed')}
                  </span>
                )}
              </DetailRow>
              <DetailRow label={t('smsStatus')}>
                {selected.customer.smsOptOut ? t('smsOptedOut') : t('smsEnabled')}
              </DetailRow>
              <DetailRow label={t('language')}>{languageLabel(selected.customer.language)}</DetailRow>
              <DetailRow label={t('balance')}>
                {selected.balance} {t('coins')}
              </DetailRow>
              <DetailRow label={t('status')}>
                <StatusBadge status={selected.wallet.activated ? 'ACTIVE' : 'LOCKED'} />
              </DetailRow>
              <DetailRow label={t('progress')}>
                {selected.wallet.threshold != null
                  ? `${selected.balance} / ${selected.wallet.threshold}`
                  : t('noThreshold')}
              </DetailRow>
              <DetailRow label={t('joined')}>{formatDate(selected.joinedAt)}</DetailRow>
            </dl>

            <div className="flex flex-wrap gap-2">
              {!selected.wallet.activated ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    action.reset();
                    setReason('');
                    setActivateOpen(true);
                  }}
                >
                  {t('activate')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => void onToggleSmsOptOut(selected)}
              >
                {selected.customer.smsOptOut ? t('smsOptIn') : t('smsOptOut')}
              </Button>
            </div>

            <CustomerHistory customerId={selected.customer.id} />
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={activateOpen}
        title={t('activateTitle', { phone: selected?.customer.phone ?? '' })}
        description={t('activateBody')}
        confirmLabel={t('activate')}
        busy={action.busy || reason.trim().length < 3}
        error={action.error}
        onCancel={() => setActivateOpen(false)}
        onConfirm={() => void onActivate()}
      >
        <Field
          label={t('activateReason')}
          error={reason.length > 0 && reason.trim().length < 3 ? t('activateReasonError') : null}
          htmlFor="activate-reason"
        >
          <Input
            id="activate-reason"
            value={reason}
            placeholder={t('activateReasonPlaceholder')}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
      </ConfirmDialog>

      <Toast message={toast} onClose={() => setToast(null)} />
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
