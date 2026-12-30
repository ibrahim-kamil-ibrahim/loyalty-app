'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  createIncomeExpenseEntry,
  deleteIncomeExpenseEntry,
  exportIncomeExpenseCsv,
  getIncomeExpenseHistory,
  getIncomeExpenseSummary,
  listIncomeExpenseAccounts,
  listIncomeExpenseEntries,
  updateIncomeExpenseEntry,
  type IncomeExpenseEntry,
  type IncomeExpenseHistory,
} from '@/lib/api/owner';
import { useApi, usePaged } from '@/lib/hooks/use-api';
import { formatNumber } from '@/lib/utils';
import { BarChart } from '@/components/admin/bar-chart';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { StatCard } from '@/components/admin/stat-card';
import { Alert, Button, Field, Input, Select, Spinner, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

function addisMonth(): string {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

function addisToday(): string {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export default function Page() {
  return (
    <RequireAuth>
      <IncomeExpensePage />
    </RequireAuth>
  );
}

type DraftFilters = { month: string; type: string; category: string; search: string };

function IncomeExpensePage() {
  const t = useTranslations('owner.incomeExpense');
  const accounts = useApi(() => listIncomeExpenseAccounts(), 'income-expense-accounts');
  const [selectedAccount, setSelectedAccount] = useState('');
  const accountId =
    accounts.data?.some((account) => account.id === selectedAccount)
      ? selectedAccount
      : (accounts.data?.[0]?.id ?? '');

  const [draft, setDraft] = useState<DraftFilters>({
    month: addisMonth(),
    type: '',
    category: '',
    search: '',
  });
  const [filters, setFilters] = useState<DraftFilters>(draft);

  const paged = usePaged(
    (cursor) =>
      listIncomeExpenseEntries({
        accountId,
        month: filters.month || undefined,
        type: filters.type ? (filters.type as 'INCOME' | 'EXPENSE') : undefined,
        category: filters.category || undefined,
        search: filters.search || undefined,
        cursor,
        limit: 10,
      }),
    `${accountId}|${filters.month}|${filters.type}|${filters.category}|${filters.search}`,
  );

  const summary = useApi(
    () =>
      accountId
        ? getIncomeExpenseSummary(accountId, filters.month || addisMonth())
        : Promise.resolve(null),
    `${accountId}|${filters.month}`,
  );

  const [editing, setEditing] = useState<IncomeExpenseEntry | 'new' | null>(null);
  const [deleting, setDeleting] = useState<IncomeExpenseEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [historyEntry, setHistoryEntry] = useState<IncomeExpenseEntry | null>(null);
  const [historyRows, setHistoryRows] = useState<IncomeExpenseHistory[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  function reloadAll(): void {
    paged.reload();
    summary.reload();
  }

  async function exportCsv(): Promise<void> {
    if (!accountId) return;
    setExporting(true);
    setExportError(null);
    try {
      const csv = await exportIncomeExpenseCsv({
        accountId,
        month: filters.month || undefined,
        type: filters.type ? (filters.type as 'INCOME' | 'EXPENSE') : undefined,
        category: filters.category || undefined,
        search: filters.search || undefined,
      });
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `income-expense-${filters.month || 'all'}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError(t('exportError'));
    } finally {
      setExporting(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteIncomeExpenseEntry(deleting.id);
      setDeleting(null);
      reloadAll();
    } catch {
      setDeleteError(t('deleteError'));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function openHistory(entry: IncomeExpenseEntry): Promise<void> {
    setHistoryEntry(entry);
    setHistoryRows(null);
    setHistoryError(null);
    try {
      setHistoryRows(await getIncomeExpenseHistory(entry.id));
    } catch {
      setHistoryError(t('historyError'));
    }
  }

  function onFilter(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setFilters(draft);
  }

  const columns: Column<IncomeExpenseEntry>[] = [
    {
      key: 'date',
      header: t('date'),
      render: (row) => <span className="text-xs text-foreground/60">{row.entryDate}</span>,
    },
    {
      key: 'type',
      header: t('type'),
      render: (row) => (
        <span
          className={
            row.type === 'INCOME'
              ? 'font-semibold text-emerald-700'
              : 'font-semibold text-red-600'
          }
        >
          {row.type === 'INCOME' ? t('income') : t('expense')}
        </span>
      ),
    },
    {
      key: 'category',
      header: t('category'),
      render: (row) => <span className="text-sm">{row.category}</span>,
    },
    {
      key: 'note',
      header: t('note'),
      render: (row) => (
        <span className="text-xs text-foreground/55">{row.note || '—'}</span>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'amount',
      header: t('amount'),
      render: (row) => (
        <span className="font-semibold">
          {row.type === 'INCOME' ? '+' : '-'} ETB {formatNumber(Number(row.amountEtb))}
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('actions'),
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="secondary" onClick={() => setEditing(row)}>
            {t('edit')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void openHistory(row)}>
            {t('history')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleting(row)}>
            {t('delete')}
          </Button>
        </div>
      ),
    },
  ];

  const summaryData = summary.data;
  const categories = summaryData?.categories ?? [];
  const chartCategories = Array.from(new Set(categories.map((item) => item.category))).map(
    (category) => ({
      label: category,
      values: [
        Number(categories.find((c) => c.category === category && c.type === 'INCOME')?.totalEtb ?? 0),
        Number(categories.find((c) => c.category === category && c.type === 'EXPENSE')?.totalEtb ?? 0),
      ],
    }),
  );

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => void exportCsv()}
              disabled={!accountId || exporting}
            >
              {exporting ? <Spinner /> : null}
              {t('export')}
            </Button>
            <Button onClick={() => setEditing('new')} disabled={!accountId}>
              {t('add')}
            </Button>
          </div>
        }
      />

      {accounts.error ? (
        <Alert tone="error" className="mb-4">
          {accounts.error}
        </Alert>
      ) : null}
      {exportError ? (
        <Alert tone="error" className="mb-4">
          {exportError}
        </Alert>
      ) : null}

      <div className="mb-4 grid gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm md:grid-cols-2">
        <Field label={t('account')} htmlFor="ie-account">
          <Select
            id="ie-account"
            value={accountId}
            onChange={(event) => setSelectedAccount(event.target.value)}
          >
            {(accounts.data ?? []).map((account) => (
              <option key={account.id} value={account.id}>
                {account.scope === 'PERSONAL' ? t('personal') : account.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end text-xs text-foreground/50">{t('manualOnly')}</div>
      </div>

      <form
        onSubmit={onFilter}
        className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm"
      >
        <Field label={t('month')} htmlFor="ie-month" className="w-44">
          <Input
            id="ie-month"
            type="month"
            value={draft.month}
            onChange={(event) => setDraft({ ...draft, month: event.target.value })}
          />
        </Field>
        <Field label={t('type')} htmlFor="ie-type" className="w-40">
          <Select
            id="ie-type"
            value={draft.type}
            onChange={(event) => setDraft({ ...draft, type: event.target.value })}
          >
            <option value="">{t('allTypes')}</option>
            <option value="INCOME">{t('income')}</option>
            <option value="EXPENSE">{t('expense')}</option>
          </Select>
        </Field>
        <Field label={t('category')} htmlFor="ie-category" className="w-44">
          <Input
            id="ie-category"
            value={draft.category}
            onChange={(event) => setDraft({ ...draft, category: event.target.value })}
          />
        </Field>
        <Field label={t('search')} htmlFor="ie-search" className="min-w-48 flex-1">
          <Input
            id="ie-search"
            value={draft.search}
            onChange={(event) => setDraft({ ...draft, search: event.target.value })}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <Button type="submit" variant="secondary">
          {t('filter')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            const cleared = { month: addisMonth(), type: '', category: '', search: '' };
            setDraft(cleared);
            setFilters(cleared);
          }}
        >
          {t('clear')}
        </Button>
      </form>

      {summary.error ? (
        <Alert tone="error" className="mb-4">
          {summary.error}
        </Alert>
      ) : null}

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard
          label={t('income')}
          value={`ETB ${formatNumber(Number(summaryData?.incomeEtb ?? 0))}`}
        />
        <StatCard
          label={t('expense')}
          value={`ETB ${formatNumber(Number(summaryData?.expenseEtb ?? 0))}`}
          tone="rose"
        />
        <StatCard
          label={t('net')}
          value={`ETB ${formatNumber(Number(summaryData?.netEtb ?? 0))}`}
          tone="sky"
        />
      </div>

      <section className="mb-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold text-foreground/80">{t('categoryBreakdown')}</h2>
        <BarChart
          groups={chartCategories}
          series={[
            { name: t('income'), className: 'bg-emerald-500' },
            { name: t('expense'), className: 'bg-rose-500' },
          ]}
          formatValue={(value) => `ETB ${formatNumber(value)}`}
          emptyLabel={t('empty')}
        />
        {categories.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-[11px] tracking-wider text-foreground/50 uppercase">
                <tr>
                  <th className="py-2 pe-3 font-semibold">{t('type')}</th>
                  <th className="py-2 pe-3 font-semibold">{t('category')}</th>
                  <th className="py-2 pe-3 text-end font-semibold">{t('entries')}</th>
                  <th className="py-2 text-end font-semibold">{t('amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand/5">
                {categories.map((item) => (
                  <tr key={`${item.type}-${item.category}`}>
                    <td className="py-2 pe-3">{item.type === 'INCOME' ? t('income') : t('expense')}</td>
                    <td className="py-2 pe-3">{item.category}</td>
                    <td className="py-2 pe-3 text-end">{item.count}</td>
                    <td className="py-2 text-end">ETB {formatNumber(Number(item.totalEtb))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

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

      {editing ? (
        <EntryModal
          accountId={accountId}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reloadAll();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleting != null}
        title={t('deleteTitle')}
        description={t('deleteBody')}
        confirmLabel={t('delete')}
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => {
          setDeleting(null);
          setDeleteError(null);
        }}
        onConfirm={() => void confirmDelete()}
      />

      {historyEntry ? (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <button
            type="button"
            aria-label={t('close')}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
            onClick={() => setHistoryEntry(null)}
          />
          <div className="relative max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-brand/10 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold">{t('historyTitle')}</h2>
              <Button size="sm" variant="ghost" onClick={() => setHistoryEntry(null)}>
                {t('close')}
              </Button>
            </div>
            {historyError ? <Alert tone="error">{historyError}</Alert> : null}
            {historyRows == null && !historyError ? <Spinner /> : null}
            {historyRows?.map((row) => (
              <div key={row.id} className="mb-2 rounded-xl border border-brand/10 p-3 text-xs">
                <div className="font-semibold text-brand">{row.action}</div>
                <div className="mt-1 whitespace-pre-wrap text-foreground/60">
                  {JSON.stringify(row.snapshot)}
                </div>
                <div className="mt-1 text-[11px] text-foreground/40">
                  {new Date(row.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function EntryModal({
  accountId,
  entry,
  onClose,
  onSaved,
}: {
  accountId: string;
  entry: IncomeExpenseEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('owner.incomeExpense');
  const [type, setType] = useState<'INCOME' | 'EXPENSE'>(entry?.type ?? 'INCOME');
  const [amountEtb, setAmountEtb] = useState(entry?.amountEtb ?? '');
  const [category, setCategory] = useState(entry?.category ?? '');
  const [note, setNote] = useState(entry?.note ?? '');
  const [entryDate, setEntryDate] = useState(entry?.entryDate ?? addisToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const input = { accountId, type, amountEtb: amountEtb.trim(), category, note, entryDate };
    try {
      if (entry) await updateIncomeExpenseEntry(entry.id, input);
      else await createIncomeExpenseEntry(input);
      onSaved();
    } catch {
      setError(t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button
        type="button"
        aria-label={t('close')}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <form
        onSubmit={(event) => void save(event)}
        className="relative w-full max-w-md rounded-2xl border border-brand/10 bg-white p-6 shadow-xl"
      >
        <h2 className="mb-4 text-base font-semibold">{entry ? t('editTitle') : t('addTitle')}</h2>
        <div className="grid gap-3">
          <Field label={t('type')} htmlFor="entry-type">
            <Select
              id="entry-type"
              value={type}
              onChange={(event) => setType(event.target.value as 'INCOME' | 'EXPENSE')}
            >
              <option value="INCOME">{t('income')}</option>
              <option value="EXPENSE">{t('expense')}</option>
            </Select>
          </Field>
          <Field label={t('amount')} htmlFor="entry-amount">
            <Input
              id="entry-amount"
              inputMode="decimal"
              required
              value={amountEtb}
              onChange={(event) => setAmountEtb(event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label={t('category')} htmlFor="entry-category">
            <Input
              id="entry-category"
              required
              maxLength={80}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            />
          </Field>
          <Field label={t('date')} htmlFor="entry-date">
            <Input
              id="entry-date"
              type="date"
              required
              value={entryDate}
              onChange={(event) => setEntryDate(event.target.value)}
            />
          </Field>
          <Field label={t('note')} htmlFor="entry-note">
            <Textarea
              id="entry-note"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>
        {error ? (
          <Alert tone="error" className="mt-3">
            {error}
          </Alert>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('close')}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t('save')}
          </Button>
        </div>
      </form>
    </div>
  );
}
