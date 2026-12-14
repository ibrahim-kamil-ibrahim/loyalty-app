'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { deleteOwner, listCustomers, registerOwner, resetOwnerPassword, updateOwner, type OwnerCreated } from '@/lib/api/admin';
import type { AdminCustomer } from '@/lib/api/types';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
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
  const [selected, setSelected] = useState<AdminCustomer | null>(null);
  const [form, setForm] = useState({ fullName: '', phone: '', email: '' });
  const [generated, setGenerated] = useState<{ phone: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  /** Password generated in this session; only ever the value just issued. */
  const [revealed, setRevealed] = useState<{ ownerId: string; password: string } | null>(null);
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
    setSelected(null);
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
    setSelected(null);
    paged.reload();
  }

  async function runReset(): Promise<void> {
    if (!resetting) return;
    const target = resetting;
    let temporaryPassword: string | null = null;
    const ok = await action.run(async () => {
      const result = await resetOwnerPassword(target.id);
      temporaryPassword = result.temporaryPassword;
    });
    if (!ok || !temporaryPassword) return;

    const password = temporaryPassword;
    setGenerated({ phone: target.phone, password });
    // Keep the drawer open so the admin can read and copy it right there.
    stashRevealed(target.id, password);
    setRevealed({ ownerId: target.id, password });
    setCopied(false);
    setNotice(null);
    setResetting(null);
  }

  /** Survives reloads in this tab; cleared when the tab closes. */
  function stashRevealed(ownerId: string, password: string): void {
    try {
      window.sessionStorage.setItem(`owner-pw:${ownerId}`, password);
    } catch {
      // Storage can be unavailable (private mode); the in-memory value still works.
    }
  }

  function revealedFor(ownerId: string): string | null {
    if (revealed?.ownerId === ownerId) return revealed.password;
    try {
      return window.sessionStorage.getItem(`owner-pw:${ownerId}`);
    } catch {
      return null;
    }
  }

  async function copyRevealed(): Promise<void> {
    const password = selected ? revealedFor(selected.id) : null;
    if (!password) return;
    await navigator.clipboard.writeText(password);
    setCopied(true);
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
        onRowClick={(owner) => {
          if (revealed?.ownerId !== owner.id) setRevealed(null);
          setSelected(owner);
        }}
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
        title={selected?.fullName ?? selected?.phone ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
        footer={
          selected ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => openEdit(selected)}>
                {t('edit')}
              </Button>
              <Button variant="secondary" onClick={() => openReset(selected)}>
                {t('reset')}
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
            <DetailRow label={t('portalEmail')}>{selected.email ?? '—'}</DetailRow>
            <DetailRow label={tCommon('phone')}>{selected.phone}</DetailRow>
            <DetailRow label={tCommon('status')}>
              <StatusBadge status={selected.status} />
            </DetailRow>
            <DetailRow label={tCommon('created')}>{formatDate(selected.createdAt)}</DetailRow>
            <DetailRow label={t('portal')}>
              <Link href="/owner/login" className="text-brand underline underline-offset-2">
                /owner/login
              </Link>
            </DetailRow>
            <DetailRow label={t('passwordLabel2')}>
              {selected && revealedFor(selected.id) ? (
                <span className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-black/5 px-2 py-0.5 font-mono text-xs">
                    {revealedFor(selected.id)}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => void copyRevealed()}>
                    {copied ? tCommon('copied') : tCommon('copy')}
                  </Button>
                </span>
              ) : (
                t('passwordHint')
              )}
            </DetailRow>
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
              type="text"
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
