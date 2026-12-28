'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  deleteCustomer,
  listCustomers,
  registerCustomer,
  updateCustomer,
  type OwnerCreated,
} from '@/lib/api/admin';
import type { AdminCustomer } from '@/lib/api/types';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDate, maskPhone } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Alert, Button, Field, Input } from '@/components/admin/ui';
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
  const [registerOpen, setRegisterOpen] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', email: '' });
  const [editing, setEditing] = useState<AdminCustomer | null>(null);
  const [editForm, setEditForm] = useState({ fullName: '', phone: '', email: '' });
  const [statusChanging, setStatusChanging] = useState<AdminCustomer | null>(null);
  const [deleting, setDeleting] = useState<AdminCustomer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  const languageLabel = (language: AdminCustomer['language']) =>
    tCommon.has(`statuses.${language}`) ? tCommon(`statuses.${language}`) : language;

  function openRegister(): void {
    action.reset();
    setRegisterOpen(true);
  }

  function openEdit(customer: AdminCustomer): void {
    action.reset();
    setEditForm({
      fullName: customer.fullName ?? '',
      phone: customer.phone,
      email: customer.email ?? '',
    });
    setEditing(customer);
  }

  function openDelete(customer: AdminCustomer): void {
    action.reset();
    setDeleting(customer);
  }

  function openStatus(customer: AdminCustomer): void {
    action.reset();
    setStatusChanging(customer);
  }

  async function runStatus(): Promise<void> {
    if (!statusChanging) return;
    const next = statusChanging.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const ok = await action.run(async () => {
      await updateCustomer(statusChanging.id, { status: next });
    });
    if (!ok) return;

    setNotice(next === 'SUSPENDED' ? t('suspended') : t('activated'));
    setStatusChanging(null);
    setSelected(null);
    paged.reload();
  }

  async function runRegister(): Promise<void> {
    // Only the phone number is required; blank name/email are omitted so the
    // backend stores NULL instead of an empty string. Customers have no
    // password — they sign in with phone + OTP.
    const payload = {
      phone: form.phone.trim(),
      ...(form.fullName.trim() ? { fullName: form.fullName.trim() } : {}),
      ...(form.email.trim() ? { email: form.email.trim() } : {}),
    };
    let created: OwnerCreated | null = null;
    const ok = await action.run(async () => {
      created = await registerCustomer(payload);
    });
    if (!ok || !created) return;

    setNotice(t('registered'));
    setRegisterOpen(false);
    setForm({ fullName: '', phone: '', email: '' });
    paged.reload();
  }

  async function runEdit(): Promise<void> {
    if (!editing) return;
    const ok = await action.run(async () => {
      await updateCustomer(editing.id, {
        fullName: editForm.fullName || undefined,
        phone: editForm.phone || undefined,
        email: editForm.email || undefined,
      });
    });
    if (!ok) return;

    setNotice(t('updated'));
    setEditing(null);
    setSelected(null);
    paged.reload();
  }

  async function runDelete(): Promise<void> {
    if (!deleting) return;
    const ok = await action.run(async () => {
      await deleteCustomer(deleting.id);
    });
    if (!ok) return;

    setNotice(t('deleted'));
    setDeleting(null);
    setSelected(null);
    paged.reload();
  }

  /** A customer with any wallet row has ledger history and can never be deleted. */
  function confirmBlocked(): void {
    if (!deleting) return;
    const customer = deleting;
    setDeleting(null);
    openStatus(customer);
  }

  const columns: Column<AdminCustomer>[] = [
    {
      key: 'phone',
      header: t('phone'),
      render: (customer) => (
        <div>
          <p className="font-semibold text-foreground/90">
            {customer.fullName ?? maskPhone(customer.phone)}
          </p>
          <p className="text-xs text-foreground/45">
            {customer.phone}
            {customer.email ? ` · ${customer.email}` : ''}
          </p>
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
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (customer) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button size="sm" variant="secondary" onClick={() => openEdit(customer)}>
            {t('edit')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openStatus(customer)}>
            {customer.status === 'ACTIVE' ? t('suspend') : t('activate')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50 hover:text-red-700"
            onClick={() => openDelete(customer)}
          >
            {t('delete')}
          </Button>
        </div>
      ),
      className: 'w-80',
    },
  ];

  function onSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSearch(searchDraft.trim());
  }

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={<Button onClick={openRegister}>{t('register')}</Button>}
      />

      {notice ? (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      ) : null}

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
        title={selected?.fullName ?? (selected ? maskPhone(selected.phone) : '')}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
        footer={
          selected ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => openEdit(selected)}>
                {t('edit')}
              </Button>
              <Button variant="secondary" onClick={() => openStatus(selected)}>
                {selected.status === 'ACTIVE' ? t('suspend') : t('activate')}
              </Button>
              <Button
                variant="ghost"
                className="text-red-600 hover:bg-red-50 hover:text-red-700"
                onClick={() => openDelete(selected)}
              >
                {t('delete')}
              </Button>
            </div>
          ) : null
        }
      >
        {selected ? (
          <dl>
            <DetailRow label={tCommon('id')}>
              <code className="text-xs">{selected.id}</code>
            </DetailRow>
            <DetailRow label={tCommon('phone')}>{selected.phone}</DetailRow>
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

      <ConfirmDialog
        open={registerOpen}
        title={t('registerTitle')}
        confirmLabel={t('registerSubmit')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setRegisterOpen(false)}
        onConfirm={() => void runRegister()}
      >
        <div className="flex flex-col gap-3">
          <Field label={tCommon('phone')} htmlFor="customerPhone">
            <Input
              id="customerPhone"
              required
              placeholder="+251 911 000 011"
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
            />
          </Field>
          <Field label={t('fullName')} htmlFor="customerFullName" hint={tCommon('optional')}>
            <Input
              id="customerFullName"
              value={form.fullName}
              onChange={(event) => setForm({ ...form, fullName: event.target.value })}
            />
          </Field>
          <Field label={tCommon('email')} htmlFor="customerEmail" hint={tCommon('optional')}>
            <Input
              id="customerEmail"
              type="email"
              placeholder="client@example.et"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </Field>
          <p className="text-xs text-foreground/50">{t('otpSignIn')}</p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={editing !== null}
        title={t('editTitle')}
        confirmLabel={tCommon('save')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setEditing(null)}
        onConfirm={() => void runEdit()}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('fullName')} htmlFor="editCustomerFullName">
            <Input
              id="editCustomerFullName"
              value={editForm.fullName}
              onChange={(event) => setEditForm({ ...editForm, fullName: event.target.value })}
            />
          </Field>
          <Field label={tCommon('phone')} htmlFor="editCustomerPhone">
            <Input
              id="editCustomerPhone"
              value={editForm.phone}
              onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })}
            />
          </Field>
          <Field label={tCommon('email')} htmlFor="editCustomerEmail">
            <Input
              id="editCustomerEmail"
              type="email"
              value={editForm.email}
              onChange={(event) => setEditForm({ ...editForm, email: event.target.value })}
            />
          </Field>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={statusChanging !== null}
        title={
          statusChanging?.status === 'ACTIVE' ? t('suspendTitle') : t('activateTitle')
        }
        description={
          statusChanging
            ? t(statusChanging.status === 'ACTIVE' ? 'suspendBody' : 'activateBody', {
                name: statusChanging.fullName ?? statusChanging.phone,
              })
            : undefined
        }
        confirmLabel={
          statusChanging?.status === 'ACTIVE' ? t('suspend') : t('activate')
        }
        tone={statusChanging?.status === 'ACTIVE' ? 'danger' : 'primary'}
        busy={action.busy}
        error={action.error}
        onCancel={() => setStatusChanging(null)}
        onConfirm={() => void runStatus()}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={
          deleting && deleting.wallets > 0 ? t('deleteBlockedTitle') : t('deleteTitle')
        }
        description={
          deleting
            ? deleting.wallets > 0
              ? t('deleteBlockedBody', { name: deleting.fullName ?? deleting.phone })
              : t('deleteBody', { name: deleting.fullName ?? deleting.phone })
            : undefined
        }
        confirmLabel={
          deleting && deleting.wallets > 0 ? t('suspend') : tCommon('confirm')
        }
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          deleting && deleting.wallets > 0 ? confirmBlocked() : void runDelete()
        }
      />
    </div>
  );
}
