'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  activateCustomerWallet,
  addBusinessCustomer,
  getBusinessCustomerAnalytics,
  listBusinessCustomers,
  listBusinessTransactions,
  setCustomerSmsOptOut,
  type CustomerSortOption,
  type CustomerWallet,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi, usePaged } from '@/lib/hooks/use-api';
import { formatDate, formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { EmptyBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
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
  const [statusFilter, setStatusFilter] = useState<'' | 'ACTIVE' | 'LOCKED'>('');
  const [claimedFilter, setClaimedFilter] = useState<'' | 'CLAIMED' | 'UNCLAIMED'>('');
  const [languageFilter, setLanguageFilter] = useState<'' | 'EN' | 'OM' | 'AM'>('');
  const [smsFilter, setSmsFilter] = useState<'' | 'ENABLED' | 'OPTED_OUT'>('');
  const [minBalanceDraft, setMinBalanceDraft] = useState('');
  const [maxBalanceDraft, setMaxBalanceDraft] = useState('');
  const [minBalance, setMinBalance] = useState<number | undefined>(undefined);
  const [maxBalance, setMaxBalance] = useState<number | undefined>(undefined);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sort, setSort] = useState<CustomerSortOption>('newest');

  const analytics = useApi(() => getBusinessCustomerAnalytics(businessId), businessId);

  const filterKey = [
    businessId,
    search,
    statusFilter,
    claimedFilter,
    languageFilter,
    smsFilter,
    minBalance ?? '',
    maxBalance ?? '',
    fromDate,
    toDate,
    sort,
  ].join('|');

  const paged = usePaged(
    (cursor) =>
      listBusinessCustomers(businessId, {
        search: search || undefined,
        status: statusFilter || undefined,
        claimed: claimedFilter || undefined,
        language: languageFilter || undefined,
        smsOptOut: smsFilter || undefined,
        minBalance,
        maxBalance,
        from: fromDate || undefined,
        to: toDate || undefined,
        sort,
        cursor,
        limit: 10,
      }),
    filterKey,
  );

  const [selected, setSelected] = useState<CustomerWallet | null>(null);
  const [activateOpen, setActivateOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [addPhone, setAddPhone] = useState('');
  const [addFullName, setAddFullName] = useState('');
  const [addInitialCoins, setAddInitialCoins] = useState('0');
  const [addLanguage, setAddLanguage] = useState<'EN' | 'OM' | 'AM'>('EN');
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();
  const addAction = useAction();

  async function onAddCustomer(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const coins = addInitialCoins.trim() === '' ? 0 : Math.floor(Number(addInitialCoins));
    let created: CustomerWallet | null = null;
    const ok = await addAction.run(async () => {
      if (!Number.isFinite(coins) || coins < 0) {
        throw new Error(t('addCoinsInvalid'));
      }
      created = await addBusinessCustomer(businessId, {
        phone: addPhone.trim(),
        fullName: addFullName.trim() || undefined,
        initialCoins: coins,
        language: addLanguage,
      });
    });
    if (ok && created) {
      const added: CustomerWallet = created;
      setAddOpen(false);
      setAddPhone('');
      setAddFullName('');
      setAddInitialCoins('0');
      setToast(
        t('addSuccessToast', {
          code: added.customerCode ?? '',
          coins: formatNumber(added.balance),
        }),
      );
      paged.reload();
      analytics.reload();
    }
  }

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
      analytics.reload();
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
      analytics.reload();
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

  function onApplyFilters(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSearch(searchDraft.trim());
    const minVal = minBalanceDraft.trim() === '' ? undefined : Number(minBalanceDraft);
    const maxVal = maxBalanceDraft.trim() === '' ? undefined : Number(maxBalanceDraft);
    setMinBalance(minVal !== undefined && Number.isFinite(minVal) && minVal >= 0 ? Math.floor(minVal) : undefined);
    setMaxBalance(maxVal !== undefined && Number.isFinite(maxVal) && maxVal >= 0 ? Math.floor(maxVal) : undefined);
  }

  function onClearFilters(): void {
    setSearchDraft('');
    setSearch('');
    setStatusFilter('');
    setClaimedFilter('');
    setLanguageFilter('');
    setSmsFilter('');
    setMinBalanceDraft('');
    setMaxBalanceDraft('');
    setMinBalance(undefined);
    setMaxBalance(undefined);
    setFromDate('');
    setToDate('');
    setSort('newest');
  }

  const activeFilterCount = [
    search,
    statusFilter,
    claimedFilter,
    languageFilter,
    smsFilter,
    minBalance !== undefined ? 'min' : '',
    maxBalance !== undefined ? 'max' : '',
    fromDate,
    toDate,
    sort !== 'newest' ? sort : '',
  ].filter(Boolean).length;

  const stats = analytics.data;
  const activationPct =
    stats && stats.totalCustomers > 0
      ? Math.round((stats.activeWallets / stats.totalCustomers) * 100)
      : 0;
  const appPct =
    stats && stats.totalCustomers > 0
      ? Math.round((stats.claimedCustomers / stats.totalCustomers) * 100)
      : 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <Button
            onClick={() => {
              addAction.reset();
              setAddOpen(true);
            }}
          >
            {t('addButton')}
          </Button>
        }
      />

      {/* Customer Analysis */}
      <section className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-foreground/55">{t('analysisTotalCustomers')}</p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {stats ? formatNumber(stats.totalCustomers) : '—'}
            </p>
            {stats ? (
              <p className="mt-1 text-xs text-emerald-700">
                {t('analysisNewGrowth', { week: stats.newLast7Days, month: stats.newLast30Days })}
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-foreground/55">{t('analysisWalletHealth')}</p>
            <p className="mt-1 text-2xl font-bold text-brand">
              {stats ? `${formatNumber(stats.activeWallets)} (${activationPct}%)` : '—'}
            </p>
            {stats ? (
              <p className="mt-1 text-xs text-foreground/55">
                {t('analysisLockedCount', { count: formatNumber(stats.lockedWallets) })}
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-foreground/55">{t('analysisAppAdoption')}</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700">
              {stats ? `${formatNumber(stats.claimedCustomers)} (${appPct}%)` : '—'}
            </p>
            {stats ? (
              <p className="mt-1 text-xs text-foreground/55">
                {t('analysisUnclaimedCount', { count: formatNumber(stats.unclaimedCustomers) })}
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-foreground/55">{t('analysisTotalCoins')}</p>
            <p className="mt-1 text-2xl font-bold text-amber-700">
              {stats ? formatNumber(stats.totalCoins) : '—'}
            </p>
            {stats ? (
              <p className="mt-1 text-xs text-foreground/55">
                {t('analysisAvgBalance', { avg: stats.avgBalance })}
              </p>
            ) : null}
          </div>
        </div>

        {stats ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Language & SMS breakdown */}
            <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground/85">
                  {t('analysisLanguageTitle')}
                </h2>
                <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] font-medium text-brand">
                  {t('analysisSmsSummary', {
                    enabled: formatNumber(stats.smsEnabledCount),
                    optedOut: formatNumber(stats.smsOptOutCount),
                  })}
                </span>
              </div>
              <div className="flex flex-col gap-2.5">
                {(['EN', 'OM', 'AM'] as const).map((lang) => {
                  const count = stats.languages[lang] ?? 0;
                  const pct =
                    stats.totalCustomers > 0
                      ? Math.round((count / stats.totalCustomers) * 100)
                      : 0;
                  return (
                    <div key={lang} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground/80">{languageLabel(lang)}</span>
                        <span className="text-foreground/60">
                          {formatNumber(count)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-brand transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Top 5 customers */}
            <div className="rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-foreground/85">
                {t('analysisTopCustomers')}
              </h2>
              {stats.topCustomers.length === 0 ? (
                <p className="text-xs text-foreground/50">{t('empty')}</p>
              ) : (
                <ul className="divide-y divide-brand/5">
                  {stats.topCustomers.map((c, idx) => (
                    <li
                      key={c.id}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft font-bold text-brand">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground/90">
                            {c.displayName}
                          </p>
                          <p className="text-[11px] text-foreground/50">
                            {c.customerCode ? `${c.customerCode} · ` : ''}
                            {c.phone}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-500/20 ring-inset">
                        {formatNumber(c.balance)} {t('coins')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </section>

      {/* Comprehensive Filters */}
      <form
        onSubmit={onApplyFilters}
        className="flex flex-col gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground/85">
            {t('filtersTitle')}
            {activeFilterCount > 0 ? (
              <span className="ms-2 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-white">
                {activeFilterCount}
              </span>
            ) : null}
          </h2>
          {activeFilterCount > 0 ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="text-xs font-semibold text-brand hover:underline"
            >
              {t('clearFilters')}
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label={tCommon('search')} htmlFor="filter-search">
            <Input
              id="filter-search"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder={t('searchPlaceholder')}
            />
          </Field>

          <Field label={t('status')} htmlFor="filter-status">
            <Select
              id="filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as '' | 'ACTIVE' | 'LOCKED')}
            >
              <option value="">{tCommon('all')}</option>
              <option value="ACTIVE">{tCommon('statuses.ACTIVE')}</option>
              <option value="LOCKED">{tCommon('statuses.LOCKED')}</option>
            </Select>
          </Field>

          <Field label={t('appStatus')} htmlFor="filter-app">
            <Select
              id="filter-app"
              value={claimedFilter}
              onChange={(e) => setClaimedFilter(e.target.value as '' | 'CLAIMED' | 'UNCLAIMED')}
            >
              <option value="">{tCommon('all')}</option>
              <option value="CLAIMED">{t('appInstalled')}</option>
              <option value="UNCLAIMED">{t('unclaimed')}</option>
            </Select>
          </Field>

          <Field label={t('language')} htmlFor="filter-lang">
            <Select
              id="filter-lang"
              value={languageFilter}
              onChange={(e) => setLanguageFilter(e.target.value as '' | 'EN' | 'OM' | 'AM')}
            >
              <option value="">{tCommon('all')}</option>
              <option value="EN">{languageLabel('EN')}</option>
              <option value="OM">{languageLabel('OM')}</option>
              <option value="AM">{languageLabel('AM')}</option>
            </Select>
          </Field>

          <Field label={t('smsStatus')} htmlFor="filter-sms">
            <Select
              id="filter-sms"
              value={smsFilter}
              onChange={(e) => setSmsFilter(e.target.value as '' | 'ENABLED' | 'OPTED_OUT')}
            >
              <option value="">{tCommon('all')}</option>
              <option value="ENABLED">{t('smsEnabled')}</option>
              <option value="OPTED_OUT">{t('smsOptedOut')}</option>
            </Select>
          </Field>

          <Field label={t('filterMinBalance')} htmlFor="filter-min-bal">
            <Input
              id="filter-min-bal"
              type="number"
              min={0}
              placeholder="0"
              value={minBalanceDraft}
              onChange={(e) => setMinBalanceDraft(e.target.value)}
            />
          </Field>

          <Field label={t('filterMaxBalance')} htmlFor="filter-max-bal">
            <Input
              id="filter-max-bal"
              type="number"
              min={0}
              placeholder="1000"
              value={maxBalanceDraft}
              onChange={(e) => setMaxBalanceDraft(e.target.value)}
            />
          </Field>

          <Field label={t('filterJoinedFrom')} htmlFor="filter-from">
            <Input
              id="filter-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </Field>

          <Field label={t('filterJoinedTo')} htmlFor="filter-to">
            <Input
              id="filter-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </Field>

          <Field label={t('sortBy')} htmlFor="filter-sort">
            <Select
              id="filter-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as CustomerSortOption)}
            >
              <option value="newest">{t('sortNewest')}</option>
              <option value="oldest">{t('sortOldest')}</option>
              <option value="highest_balance">{t('sortHighestBalance')}</option>
              <option value="lowest_balance">{t('sortLowestBalance')}</option>
              <option value="name_asc">{t('sortNameAsc')}</option>
            </Select>
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <Button type="submit" variant="secondary">
            {t('applyFilters')}
          </Button>
        </div>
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

      <Drawer
        open={addOpen}
        title={t('addTitle')}
        subtitle={t('addSubtitle')}
        onClose={() => setAddOpen(false)}
      >
        <form onSubmit={onAddCustomer} className="flex flex-col gap-4">
          {addAction.error ? <Alert tone="error">{addAction.error}</Alert> : null}

          <Field label={t('phone')} hint={t('addPhoneHint')} htmlFor="add-cust-phone">
            <Input
              id="add-cust-phone"
              placeholder="0911223344"
              value={addPhone}
              onChange={(e) => setAddPhone(e.target.value)}
              required
            />
          </Field>

          <Field label={t('addFullNameLabel')} htmlFor="add-cust-name">
            <Input
              id="add-cust-name"
              placeholder={t('addFullNamePlaceholder')}
              value={addFullName}
              onChange={(e) => setAddFullName(e.target.value)}
            />
          </Field>

          <Field label={t('addInitialCoinsLabel')} hint={t('addInitialCoinsHint')} htmlFor="add-cust-coins">
            <Input
              id="add-cust-coins"
              type="number"
              min={0}
              max={100000}
              value={addInitialCoins}
              onChange={(e) => setAddInitialCoins(e.target.value)}
            />
          </Field>

          <Field label={t('language')} htmlFor="add-cust-lang">
            <Select
              id="add-cust-lang"
              value={addLanguage}
              onChange={(e) => setAddLanguage(e.target.value as 'EN' | 'OM' | 'AM')}
            >
              <option value="EN">{languageLabel('EN')}</option>
              <option value="OM">{languageLabel('OM')}</option>
              <option value="AM">{languageLabel('AM')}</option>
            </Select>
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              {tCommon('cancel')}
            </Button>
            <Button type="submit" disabled={addAction.busy}>
              {addAction.busy ? <Spinner /> : null}
              {t('addSubmit')}
            </Button>
          </div>
        </form>
      </Drawer>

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
