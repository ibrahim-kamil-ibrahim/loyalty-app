'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { deleteOwner, listCustomers, registerOwner, resetOwnerPassword, updateOwner, type OwnerCreated } from '@/lib/api/admin';
import type { AdminCustomer } from '@/lib/api/types';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Alert, Button, Field, Input } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <OwnersPage />
    </RequireAuth>
  );
}

function OwnersPage() {
  const t = useTranslations('admin.owners');
  const tCommon = useTranslations('common');

  const paged = usePaged(
    (cursor) => listCustomers({ role: 'OWNER', cursor, limit: 10 }),
    'owners',
  );

  const [registerOpen, setRegisterOpen] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', email: '' });
  const [generated, setGenerated] = useState<{ phone: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState<AdminCustomer | null>(null);
  const [editForm, setEditForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    password: '',
  });
  const [deleting, setDeleting] = useState<AdminCustomer | null>(null);
  const [resetting, setResetting] = useState<AdminCustomer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  function openRegister(): void {
    action.reset();
    setRegisterOpen(true);
  }

  function openEdit(owner: AdminCustomer): void {
    action.reset();
    setEditForm({
      fullName: owner.fullName ?? '',
      phone: owner.phone,
      email: owner.email ?? '',
      password: '',
    });
    setEditing(owner);
  }

  function openDelete(owner: AdminCustomer): void {
    action.reset();
    setDeleting(owner);
  }

  function openReset(owner: AdminCustomer): void {
    action.reset();
    setResetting(owner);
  }

  async function runRegister(): Promise<void> {
    let created: OwnerCreated | null = null;
    const ok = await action.run(async () => {
      created = await registerOwner(form);
    });
    if (!ok || !created) return;

    const owner: OwnerCreated = created;
    setGenerated(
      owner.temporaryPassword
        ? { phone: owner.phone, password: owner.temporaryPassword }
        : null,
    );
    setCopied(false);
    setNotice(t('registered'));
    setRegisterOpen(false);
    setForm({ fullName: '', phone: '', email: '' });
    paged.reload();
  }

  async function copyPassword(): Promise<void> {
    if (!generated) return;
    await navigator.clipboard.writeText(generated.password);
    setCopied(true);
  }

  async function runEdit(): Promise<void> {
    if (!editing) return;
    const ok = await action.run(async () => {
      await updateOwner(editing.id, {
        fullName: editForm.fullName || undefined,
        phone: editForm.phone || undefined,
        email: editForm.email || undefined,
        password: editForm.password || undefined,
      });
    });
    if (!ok) return;

    setNotice(t('updated'));
    setEditing(null);
    paged.reload();
  }

  async function runDelete(): Promise<void> {
    if (!deleting) return;
    const ok = await action.run(async () => {
      await deleteOwner(deleting.id);
    });
    if (!ok) return;

    setNotice(t('deleted'));
    setDeleting(null);
    paged.reload();
  }

  async function runReset(): Promise<void> {
    if (!resetting) return;
    let temporaryPassword: string | null = null;
    const ok = await action.run(async () => {
      const result = await resetOwnerPassword(resetting!.id);
      temporaryPassword = result.temporaryPassword;
    });
    if (!ok || !temporaryPassword) return;

    setGenerated({ phone: resetting.phone, password: temporaryPassword });
    setCopied(false);
    setNotice(null);
    setResetting(null);
  }

  const columns: Column<AdminCustomer>[] = [
    {
      key: 'name',
      header: t('fullName'),
      render: (owner) => (
        <div>
          <p className="font-semibold text-foreground/90">{owner.fullName ?? '—'}</p>
          <p className="text-xs text-foreground/45">{owner.phone}</p>
        </div>
      ),
    },
    {
      key: 'email',
      header: tCommon('email'),
      render: (owner) => owner.email ?? '—',
      className: 'hidden md:table-cell',
    },
    {
      key: 'status',
      header: tCommon('status'),
      render: (owner) => <StatusBadge status={owner.status} />,
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (owner) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button size="sm" variant="secondary" onClick={() => openEdit(owner)}>
            {t('edit')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openReset(owner)}>
            {t('reset')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50 hover:text-red-700"
            onClick={() => openDelete(owner)}
          >
            {t('delete')}
          </Button>
        </div>
      ),
      className: 'w-64',
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={<Button onClick={openRegister}>{t('register')}</Button>}
      />

      {generated ? (
        <Alert tone="success" className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('generatedFor', { phone: generated.phone })}</span>
            <code className="rounded bg-black/5 px-2 py-0.5 font-mono text-xs">
              {generated.password}
            </code>
            <Button size="sm" variant="secondary" onClick={() => void copyPassword()}>
              {copied ? tCommon('copied') : tCommon('copy')}
            </Button>
          </div>
        </Alert>
      ) : null}

      {notice ? (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      ) : null}

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(owner) => owner.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
      />

      <PaginationBar
        hasPrevious={paged.hasPrevious}
        hasNext={paged.hasNext}
        loading={paged.loading}
        onPrevious={paged.previous}
        onNext={paged.next}
        count={paged.data?.data.length}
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
          <Field label={t('fullName')} htmlFor="ownerFullName">
            <Input
              id="ownerFullName"
              value={form.fullName}
              onChange={(event) => setForm({ ...form, fullName: event.target.value })}
            />
          </Field>
          <Field label={tCommon('phone')} htmlFor="ownerPhone">
            <Input
              id="ownerPhone"
              placeholder="+251 911 000 002"
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
            />
          </Field>
          <Field label={tCommon('email')} htmlFor="ownerEmail">
            <Input
              id="ownerEmail"
              type="email"
              placeholder="owner@example.et"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </Field>
          <p className="text-xs text-foreground/50">{t('passwordAuto')}</p>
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
          <Field label={t('fullName')} htmlFor="editOwnerFullName">
            <Input
              id="editOwnerFullName"
              value={editForm.fullName}
              onChange={(event) => setEditForm({ ...editForm, fullName: event.target.value })}
            />
          </Field>
          <Field label={tCommon('phone')} htmlFor="editOwnerPhone">
            <Input
              id="editOwnerPhone"
              value={editForm.phone}
              onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })}
            />
          </Field>
          <Field label={tCommon('email')} htmlFor="editOwnerEmail">
            <Input
              id="editOwnerEmail"
              type="email"
              value={editForm.email}
              onChange={(event) => setEditForm({ ...editForm, email: event.target.value })}
            />
          </Field>
          <Field label={t('editPassword')} htmlFor="editOwnerPassword">
            <Input
              id="editOwnerPassword"
              type="password"
              value={editForm.password}
              onChange={(event) => setEditForm({ ...editForm, password: event.target.value })}
            />
          </Field>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        title={t('deleteTitle')}
        description={
          deleting ? t('deleteBody', { name: deleting.fullName ?? deleting.phone }) : undefined
        }
        confirmLabel={tCommon('confirm')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void runDelete()}
      />

      <ConfirmDialog
        open={resetting !== null}
        title={t('resetTitle')}
        description={
          resetting ? t('resetBody', { name: resetting.fullName ?? resetting.phone }) : undefined
        }
        confirmLabel={t('reset')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setResetting(null)}
        onConfirm={() => void runReset()}
      />
    </div>
  );
}
