'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  approveBusiness,
  deleteBusiness,
  listBusinesses,
  listCustomers,
  registerBusiness,
  suspendBusiness,
  updateBusiness,
} from '@/lib/api/admin';
import type { AdminCustomer, Business } from '@/lib/api/types';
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
import { BUSINESS_CATEGORIES, normalizeBusinessCategory } from '@/lib/business/categories';

type ConfirmState = { kind: 'approve' | 'suspend' | 'delete'; business: Business };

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
  const [editing, setEditing] = useState<Business | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    customerIdPrefix: '',
    city: '',
    category: '',
    address: '',
    description: '',
  });
  const [form, setForm] = useState({
    ownerId: '',
    name: '',
    customerIdPrefix: '',
    city: '',
    category: '',
  });
  const [owners, setOwners] = useState<AdminCustomer[]>([]);
  const [ownersError, setOwnersError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  // Load the OWNER accounts to pick from when the register dialog opens.
  useEffect(() => {
    if (!registerOpen) return;
    let cancelled = false;
    listCustomers({ role: 'OWNER', limit: 50 })
      .then((page) => {
        if (cancelled) return;
        setOwnersError(null);
        setOwners(page.data);
        setForm((current) =>
          current.ownerId || page.data.length === 0
            ? current
            : { ...current, ownerId: page.data[0].id },
        );
      })
      .catch(() => {
        if (!cancelled) setOwnersError(t('ownerLoadError'));
      });
    return () => {
      cancelled = true;
    };
  }, [registerOpen, t]);

  async function runConfirm(): Promise<void> {
    if (!confirm) return;
    const { kind, business } = confirm;
    const ok = await action.run(async () => {
      if (kind === 'approve') await approveBusiness(business.id);
      else if (kind === 'suspend') await suspendBusiness(business.id);
      else await deleteBusiness(business.id);
    });
    if (!ok) return;

    setNotice(
      kind === 'approve' ? t('approved') : kind === 'suspend' ? t('suspended') : t('deleted'),
    );
    setConfirm(null);
    setSelected(null);
    paged.reload();
  }

  async function runRegister(): Promise<void> {
    const ok = await action.run(async () => {
      await registerBusiness({
        ownerId: form.ownerId,
        name: form.name,
        customerIdPrefix: form.customerIdPrefix.trim().toUpperCase() || undefined,
        city: form.city || undefined,
        category: form.category || undefined,
      });
    });
    if (!ok) return;

    setNotice(t('registered'));
    setRegisterOpen(false);
    setForm({ ownerId: '', name: '', customerIdPrefix: '', city: '', category: '' });
    paged.reload();
  }

  async function runEdit(): Promise<void> {
    if (!editing) return;
    const ok = await action.run(async () => {
      await updateBusiness(editing.id, {
        name: editForm.name,
        customerIdPrefix: editForm.customerIdPrefix.trim().toUpperCase() || undefined,
        city: editForm.city || undefined,
        category: editForm.category || undefined,
        address: editForm.address || undefined,
        description: editForm.description || undefined,
      });
    });
    if (!ok) return;

    setNotice(t('updated'));
    setEditing(null);
    setSelected(null);
    paged.reload();
  }

  function openRegister(): void {
    action.reset();
    setOwnersError(null);
    setRegisterOpen(true);
  }

  function openEdit(business: Business): void {
    action.reset();
    setEditForm({
      name: business.name,
      customerIdPrefix: business.customerIdPrefix ?? '',
      city: business.city ?? '',
      category: normalizeBusinessCategory(business.category),
      address: business.address ?? '',
      description: business.description ?? '',
    });
    setEditing(business);
  }

  function openConfirm(kind: ConfirmState['kind'], business: Business): void {
    action.reset();
    setConfirm({ kind, business });
  }

  function onSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSearch(searchDraft.trim());
  }

  function categoryLabel(raw: string | null | undefined): string {
    const key = normalizeBusinessCategory(raw);
    return key ? tCommon(`categories.${key}`) : (raw ?? '—');
  }

  const columns: Column<Business>[] = [
    {
      key: 'name',
      header: t('name'),
      render: (business) => (
        <div>
          <div className="flex items-center gap-2">
            <p className="font-semibold text-foreground/90">{business.name}</p>
            {business.customerIdPrefix ? (
              <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 ring-1 ring-slate-300/60 ring-inset">
                {business.customerIdPrefix}-AA001
              </span>
            ) : null}
          </div>
          <p className="text-xs text-foreground/45">{business.city ?? '—'}</p>
        </div>
      ),
    },
    {
      key: 'category',
      header: t('category'),
      render: (business) => categoryLabel(business.category),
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

  const confirmCopy = confirm
    ? confirm.kind === 'approve'
      ? {
          title: t('approveTitle'),
          body: t('approveBody', { name: confirm.business.name }),
          label: t('approve'),
          tone: 'primary' as const,
        }
      : confirm.kind === 'suspend'
        ? {
            title: t('suspendTitle'),
            body: t('suspendBody', { name: confirm.business.name }),
            label: t('suspend'),
            tone: 'danger' as const,
          }
        : {
            title: t('deleteTitle'),
            body: t('deleteBody', { name: confirm.business.name }),
            label: t('delete'),
            tone: 'danger' as const,
          }
    : null;

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <Button onClick={openRegister}>{t('register')}</Button>
        }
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
          <option value="PENDING">{tCommon('statuses.PENDING')}</option>
          <option value="ACTIVE">{tCommon('statuses.ACTIVE')}</option>
          <option value="SUSPENDED">{tCommon('statuses.SUSPENDED')}</option>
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
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => openEdit(selected)}>
                {t('edit')}
              </Button>
              {selected.status !== 'ACTIVE' ? (
                <Button onClick={() => openConfirm('approve', selected)}>{t('approve')}</Button>
              ) : null}
              {selected.status !== 'SUSPENDED' ? (
                <Button variant="danger" onClick={() => openConfirm('suspend', selected)}>
                  {t('suspend')}
                </Button>
              ) : null}
              <Button variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => openConfirm('delete', selected)}>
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
            <DetailRow label={t('owner')}>
              <code className="text-xs">{selected.ownerId}</code>
            </DetailRow>
            <DetailRow label={tCommon('status')}>
              <StatusBadge status={selected.status} />
            </DetailRow>
            <DetailRow label={t('customerIdPrefix')}>
              <code className="text-xs font-semibold">
                {selected.customerIdPrefix ? `${selected.customerIdPrefix}-AA001` : '—'}
              </code>
            </DetailRow>
            <DetailRow label={t('category')}>{categoryLabel(selected.category)}</DetailRow>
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
        title={confirmCopy?.title ?? ''}
        description={confirmCopy?.body}
        confirmLabel={confirmCopy?.label ?? ''}
        tone={confirmCopy?.tone ?? 'primary'}
        busy={action.busy}
        error={action.error}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void runConfirm()}
      />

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
          <Field label={t('name')} htmlFor="editName">
            <Input
              id="editName"
              value={editForm.name}
              onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
            />
          </Field>
          <Field label={t('customerIdPrefix')} hint={t('customerIdPrefixHint')} htmlFor="editPrefix">
            <Input
              id="editPrefix"
              maxLength={2}
              placeholder={t('customerIdPrefixPlaceholder')}
              value={editForm.customerIdPrefix}
              onChange={(event) =>
                setEditForm({
                  ...editForm,
                  customerIdPrefix: event.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase(),
                })
              }
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('city')} htmlFor="editCity">
              <Input
                id="editCity"
                value={editForm.city}
                onChange={(event) => setEditForm({ ...editForm, city: event.target.value })}
              />
            </Field>
            <Field label={t('category')} htmlFor="editCategory">
              <Select
                id="editCategory"
                value={editForm.category}
                onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}
              >
                <option value="" disabled>
                  {t('categoryPlaceholder')}
                </option>
                {BUSINESS_CATEGORIES.map((category) => (
                  <option key={category.key} value={category.key}>
                    {tCommon(`categories.${category.key}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t('address')} htmlFor="editAddress">
            <Input
              id="editAddress"
              value={editForm.address}
              onChange={(event) => setEditForm({ ...editForm, address: event.target.value })}
            />
          </Field>
          <Field label={t('description')} htmlFor="editDescription">
            <Input
              id="editDescription"
              value={editForm.description}
              onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
            />
          </Field>
        </div>
      </ConfirmDialog>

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
          <Field
            label={t('owner')}
            hint={ownersError ?? (owners.length === 0 ? t('ownerNone') : t('ownerHint'))}
            error={ownersError ?? undefined}
            htmlFor="ownerId"
          >
            <Select
              id="ownerId"
              value={form.ownerId}
              onChange={(event) => setForm({ ...form, ownerId: event.target.value })}
            >
              {owners.map((owner) => (
                <option key={owner.id} value={owner.id}>
                  {owner.email ?? owner.phone} · {owner.phone}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('name')} htmlFor="name">
            <Input
              id="name"
              placeholder={t('namePlaceholder')}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <Field label={t('customerIdPrefix')} hint={t('customerIdPrefixHint')} htmlFor="customerIdPrefix">
            <Input
              id="customerIdPrefix"
              maxLength={2}
              placeholder={t('customerIdPrefixPlaceholder')}
              value={form.customerIdPrefix}
              onChange={(event) =>
                setForm({
                  ...form,
                  customerIdPrefix: event.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase(),
                })
              }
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
              <Select
                id="category"
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
              >
                <option value="" disabled>
                  {t('categoryPlaceholder')}
                </option>
                {BUSINESS_CATEGORIES.map((category) => (
                  <option key={category.key} value={category.key}>
                    {tCommon(`categories.${category.key}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
