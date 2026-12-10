'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  createStaff,
  listStaff,
  resetStaffPassword,
  setStaffStatus,
  type StaffMember,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const LANGUAGES = ['EN', 'AM', 'OM'] as const;

export default function Page() {
  return (
    <RequireAuth>
      <StaffPage />
    </RequireAuth>
  );
}

function StaffPage() {
  const t = useTranslations('owner.staff');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const paged = usePaged((cursor) => listStaff(businessId, { cursor, limit: 10 }), businessId);

  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<StaffMember | null>(null);
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();

  const [form, setForm] = useState({ phone: '', email: '', language: 'EN' as (typeof LANGUAGES)[number] });

  async function runCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const ok = await action.run(async () => {
      const created = await createStaff(businessId, {
        phone: form.phone,
        ...(form.email ? { email: form.email } : {}),
        language: form.language,
      });
      setTempPassword(created.temporaryPassword);
    });
    if (ok) {
      setToast(t('created'));
      setCreating(false);
      setForm({ phone: '', email: '', language: 'EN' });
      paged.reload();
    }
  }

  async function runStatus(): Promise<void> {
    if (!statusTarget) return;
    const next = statusTarget.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const ok = await action.run(async () => {
      await setStaffStatus(businessId, statusTarget.id, next);
    });
    if (ok) {
      setToast(next === 'SUSPENDED' ? t('deactivated') : t('activated'));
      setStatusTarget(null);
      paged.reload();
    }
  }

  async function runReset(): Promise<void> {
    if (!resetTarget) return;
    const ok = await action.run(async () => {
      const result = await resetStaffPassword(businessId, resetTarget.id);
      setTempPassword(result.temporaryPassword);
    });
    if (ok) {
      setToast(t('resetDone'));
      setResetTarget(null);
    }
  }

  const languageLabel = (language: StaffMember['user']['language']) =>
    tCommon.has(`statuses.${language}`) ? tCommon(`statuses.${language}`) : language;

  const columns: Column<StaffMember>[] = [
    {
      key: 'phone',
      header: t('phone'),
      render: (member) => (
        <div>
          <p className="font-semibold text-foreground/90">{member.user.phone}</p>
          <p className="text-xs text-foreground/45">{member.user.email ?? t('noEmail')}</p>
        </div>
      ),
    },
    {
      key: 'language',
      header: t('language'),
      render: (member) => languageLabel(member.user.language),
      className: 'hidden md:table-cell',
    },
    {
      key: 'status',
      header: t('status'),
      render: (member) => <StatusBadge status={member.status} />,
    },
    {
      key: 'created',
      header: t('created'),
      render: (member) => (
        <span className="text-xs text-foreground/50">{formatDate(member.createdAt)}</span>
      ),
      className: 'hidden sm:table-cell',
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (member) => (
        <div className="flex justify-end gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => { action.reset(); setResetTarget(member); }}>
            {t('reset')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={
              member.status === 'ACTIVE'
                ? 'text-red-600 hover:bg-red-50 hover:text-red-700'
                : 'text-emerald-700 hover:bg-emerald-50'
            }
            onClick={() => { action.reset(); setStatusTarget(member); }}
          >
            {member.status === 'ACTIVE' ? t('deactivate') : t('activate')}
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
        actions={<Button onClick={() => { action.reset(); setCreating(true); }}>{t('create')}</Button>}
      />

      {tempPassword ? (
        <Alert tone="success" className="mb-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{t('tempPassword')}</p>
              <code className="mt-1 block text-base font-bold tracking-wide">{tempPassword}</code>
              <p className="mt-1 text-xs opacity-80">{t('tempPasswordHint')}</p>
            </div>
            <button
              type="button"
              className="rounded p-1 text-sm opacity-60 hover:opacity-100"
              aria-label={tCommon('close')}
              onClick={() => setTempPassword(null)}
            >
              ✕
            </button>
          </div>
        </Alert>
      ) : null}

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(member) => member.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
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

      <ConfirmDialog
        open={creating}
        title={t('createTitle')}
        confirmLabel={t('createSubmit')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setCreating(false)}
        onConfirm={() => {
          const formElement = document.getElementById('create-staff-form') as HTMLFormElement | null;
          formElement?.requestSubmit();
        }}
      >
        <form id="create-staff-form" onSubmit={(event) => void runCreate(event)} className="flex flex-col gap-3">
          <Field label={t('phone')} htmlFor="staff-phone">
            <Input
              id="staff-phone"
              value={form.phone}
              placeholder="+251911123456"
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
              required
            />
          </Field>
          <Field label={t('email')} htmlFor="staff-email">
            <Input
              id="staff-email"
              type="email"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </Field>
          <Field label={t('language')} htmlFor="staff-language">
            <Select
              id="staff-language"
              value={form.language}
              onChange={(event) =>
                setForm({ ...form, language: event.target.value as (typeof LANGUAGES)[number] })
              }
            >
              {LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {languageLabel(language)}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </ConfirmDialog>

      <ConfirmDialog
        open={statusTarget !== null}
        title={t('deactivateTitle')}
        description={t('deactivateBody')}
        confirmLabel={
          statusTarget?.status === 'ACTIVE' ? t('deactivate') : t('activate')
        }
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        busy={action.busy}
        error={action.error}
        onCancel={() => setStatusTarget(null)}
        onConfirm={() => void runStatus()}
      />

      <ConfirmDialog
        open={resetTarget !== null}
        title={t('resetTitle')}
        description={t('resetBody')}
        confirmLabel={t('reset')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setResetTarget(null)}
        onConfirm={() => void runReset()}
      />

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
