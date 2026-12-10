'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  approveBusiness,
  listBusinesses,
  registerBusiness,
  suspendBusiness,
} from '@/lib/api/admin';
import type { Business } from '@/lib/api/types';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Alert, Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

type ConfirmState = { kind: 'approve' | 'suspend'; business: Business };

export default function Page() {
  return (
    <RequireAuth>
      <BusinessesPage />
    </RequireAuth>
  );
}

function BusinessesPage() {
  const t = useTranslations('admin.businesses');
  const tCommon = useTranslations('common');

  const [status, setStatus] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');

  const paged = usePaged(
    (cursor) =>
      listBusinesses({
        status: status ? (status as Business['status']) : undefined,
        search: search || undefined,
        cursor,
        limit: 10,
      }),
    `${status}|${search}`,
  );

  const [selected, setSelected] = useState<Business | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [form, setForm] = useState({ ownerId: '', name: '', city: '', category: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  async function runConfirm(): Promise<void> {
    if (!confirm) return;
    const { kind, business } = confirm;
    const ok = await action.run(async () => {
      if (kind === 'approve') await approveBusiness(business.id);
      else await suspendBusiness(business.id);
    });
    if (!ok) return;

    setNotice(kind === 'approve' ? t('approved') : t('suspended'));
    setConfirm(null);
    setSelected(null);
    paged.reload();
  }

  async function runRegister(): Promise<void> {
    const ok = await action.run(async () => {
      await registerBusiness({
        ownerId: form.ownerId,
        name: form.name,
        city: form.city || undefined,
        category: form.category || undefined,
      });
    });
    if (!ok) return;

    setNotice(t('registered'));
    setRegisterOpen(false);
    setForm({ ownerId: '', name: '', city: '', category: '' });
    paged.reload();
  }

  function openRegister(): void {
    action.reset();
    setRegisterOpen(true);
  }

  function openConfirm(kind: ConfirmState['kind'], business: Business): void {
    action.reset();
    setConfirm({ kind, business });
  }

  function onSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSearch(searchDraft.trim());
  }

  const columns: Column<Business>[] = [
    {
      key: 'name',
      header: t('name'),
      render: (business) => (
        <div>
          <p className="font-semibold text-foreground/90">{business.name}</p>
          <p className="text-xs text-foreground/45">{business.city ?? '—'}</p>
        </div>
      ),
    },
    {
      key: 'category',
      header: t('category'),
      render: (business) => business.category ?? '—',
      className: 'hidden md:table-cell',
    },
    {
      key: 'status',
      header: tCommon('status'),
      render: (business) => <StatusBadge status={business.status} />,
    },
    {
      key: 'created',
      header: t('created'),
      render: (business) => (
        <span className="text-xs text-foreground/50">{formatDate(business.createdAt)}</span>
      ),
      className: 'hidden sm:table-cell',
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (business) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          {business.status !== 'ACTIVE' ? (
            <Button size="sm" variant="secondary" onClick={() => openConfirm('approve', business)}>
              {t('approve')}
            </Button>
          ) : null}
          {business.status !== 'SUSPENDED' ? (
            <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => openConfirm('suspend', business)}>
              {t('suspend')}
            </Button>
          ) : null}
        </div>
      ),
      className: 'w-48',
    },
  ];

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

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <form onSubmit={onSearch} className="flex flex-1 flex-wrap items-center gap-2">
          <Input
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder={t('searchPlaceholder')}
            className="max-w-xs"
            aria-label={tCommon('search')}
          />
          <Button variant="secondary" type="submit">
            {tCommon('search')}
          </Button>
        </form>
        <Select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          aria-label={t('statusFilter')}
          className="w-44"
        >
          <option value="">{tCommon('all')}</option>
          <option value="PENDING">PENDING</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="SUSPENDED">SUSPENDED</option>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(business) => business.id}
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
        title={selected?.name ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
        footer={
          selected ? (
            <div className="flex justify-end gap-2">
              {selected.status !== 'ACTIVE' ? (
                <Button onClick={() => openConfirm('approve', selected)}>{t('approve')}</Button>
              ) : null}
              {selected.status !== 'SUSPENDED' ? (
                <Button variant="danger" onClick={() => openConfirm('suspend', selected)}>
                  {t('suspend')}
                </Button>
              ) : null}
            </div>
          ) : null
        }
      >
        {selected ? (
          <dl>
            <DetailRow label={tCommon('id')}>
              <code className="text-xs">{selected.id}</code>
            </DetailRow>
            <DetailRow label={t('owner')}>
              <code className="text-xs">{selected.ownerId}</code>
            </DetailRow>
            <DetailRow label={tCommon('status')}>
              <StatusBadge status={selected.status} />
            </DetailRow>
            <DetailRow label={t('category')}>{selected.category ?? '—'}</DetailRow>
            <DetailRow label={t('city')}>{selected.city ?? '—'}</DetailRow>
            <DetailRow label={t('address')}>{selected.address ?? '—'}</DetailRow>
            <DetailRow label={t('description')}>{selected.description ?? '—'}</DetailRow>
            <DetailRow label={t('logoUrl')}>{selected.logoUrl ?? '—'}</DetailRow>
            <DetailRow label={tCommon('created')}>{formatDate(selected.createdAt)}</DetailRow>
          </dl>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === 'approve' ? t('approveTitle') : t('suspendTitle')}
        description={
          confirm
            ? (confirm.kind === 'approve' ? t('approveBody', { name: confirm.business.name }) : t('suspendBody', { name: confirm.business.name }))
            : undefined
        }
        confirmLabel={confirm?.kind === 'approve' ? t('approve') : t('suspend')}
        tone={confirm?.kind === 'approve' ? 'primary' : 'danger'}
        busy={action.busy}
        error={action.error}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void runConfirm()}
      />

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
          <Field label={t('ownerId')} hint={t('ownerHint')} htmlFor="ownerId">
            <Input
              id="ownerId"
              value={form.ownerId}
              onChange={(event) => setForm({ ...form, ownerId: event.target.value })}
            />
          </Field>
          <Field label={t('name')} htmlFor="name">
            <Input
              id="name"
              placeholder={t('namePlaceholder')}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('city')} htmlFor="city">
              <Input
                id="city"
                placeholder={t('cityPlaceholder')}
                value={form.city}
                onChange={(event) => setForm({ ...form, city: event.target.value })}
              />
            </Field>
            <Field label={t('category')} htmlFor="category">
              <Input
                id="category"
                placeholder={t('categoryPlaceholder')}
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
