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
import { useRevealedPassword } from '@/lib/hooks/use-revealed-password';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { GeneratedPasswordAlert } from '@/components/admin/generated-password-alert';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Toast } from '@/components/admin/toast';
import { Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const LANGUAGES = ['EN', 'AM', 'OM', 'SO'] as const;

type CreatedStaff = Awaited<ReturnType<typeof createStaff>>;
type ResetStaff = Awaited<ReturnType<typeof resetStaffPassword>>;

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

  const [selected, setSelected] = useState<StaffMember | null>(null);
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<StaffMember | null>(null);
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [createdPassword, setCreatedPassword] = useState<{ phone: string; password: string } | null>(
    null,
  );
  const { reveal, revealedFor, copy, copied } = useRevealedPassword();
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();

  const [form, setForm] = useState({
    phone: '',
    email: '',
    language: 'EN' as (typeof LANGUAGES)[number],
  });

  async function runCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    let created: CreatedStaff | null = null;
    const ok = await action.run(async () => {
      created = await createStaff(businessId, {
        phone: form.phone,
        ...(form.email ? { email: form.email } : {}),
        language: form.language,
      });
    });
    if (!ok || created === null) return;

    const staff: CreatedStaff = created;
    setCreatedPassword({ phone: staff.user.phone, password: staff.temporaryPassword });
    setToast(t('createdToast'));
    setCreating(false);
    setForm({ phone: '', email: '', language: 'EN' });
    paged.reload();
  }

  async function runStatus(): Promise<void> {
    if (!statusTarget) return;
    const next = statusTarget.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const ok = await action.run(async () => {
      await setStaffStatus(businessId, statusTarget.id, next);
    });
    if (!ok) return;

    setToast(next === 'SUSPENDED' ? t('deactivated') : t('activated'));
    setStatusTarget(null);
    paged.reload();
  }

  async function runReset(): Promise<void> {
    if (!resetTarget) return;
    const target = resetTarget;
    let reset: ResetStaff | null = null;
    const ok = await action.run(async () => {
      reset = await resetStaffPassword(businessId, target.id);
    });
    if (!ok || reset === null) return;

    const result: ResetStaff = reset;
    reveal(target.user.id, result.temporaryPassword);
    setToast(t('resetDone'));
    setResetTarget(null);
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
      header: t('createdAt'),
      render: (member) => (
        <span className="text-xs text-foreground/50">{formatDate(member.createdAt)}</span>
      ),
      className: 'hidden sm:table-cell',
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (member) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              action.reset();
              setResetTarget(member);
            }}
          >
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
            onClick={() => {
              action.reset();
              setStatusTarget(member);
            }}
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
        actions={
          <Button
            onClick={() => {
              action.reset();
              setCreating(true);
            }}
          >
            {t('create')}
          </Button>
        }
      />

      {createdPassword ? (
        <GeneratedPasswordAlert
          label={t('generatedFor', { phone: createdPassword.phone })}
          password={createdPassword.password}
        />
      ) : null}

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(member) => member.id}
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
        title={selected?.user.phone ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
        footer={
          selected ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  action.reset();
                  setResetTarget(selected);
                }}
              >
                {t('reset')}
              </Button>
              <Button
                variant="ghost"
                className={
                  selected.status === 'ACTIVE'
                    ? 'text-red-600 hover:bg-red-50 hover:text-red-700'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }
                onClick={() => {
                  action.reset();
                  setStatusTarget(selected);
                }}
              >
                {selected.status === 'ACTIVE' ? t('deactivate') : t('activate')}
              </Button>
            </div>
          ) : null
        }
      >
        {selected ? (
          <dl>
            <DetailRow label={t('staffId')}>
              <code className="text-xs">{selected.id}</code>
            </DetailRow>
            <DetailRow label={t('userId')}>
              <code className="text-xs">{selected.user.id}</code>
            </DetailRow>
            <DetailRow label={tCommon('phone')}>{selected.user.phone}</DetailRow>
            <DetailRow label={tCommon('email')}>{selected.user.email ?? t('noEmail')}</DetailRow>
            <DetailRow label={t('language')}>{languageLabel(selected.user.language)}</DetailRow>
            <DetailRow label={t('status')}>
              <StatusBadge status={selected.status} />
            </DetailRow>
            <DetailRow label={t('accountStatus')}>
              <StatusBadge status={selected.user.status} />
            </DetailRow>
            <DetailRow label={tCommon('created')}>{formatDate(selected.createdAt)}</DetailRow>
            <DetailRow label={t('password')}>
              {revealedFor(selected.user.id) ? (
                <span className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-black/5 px-2 py-0.5 font-mono text-xs">
                    {revealedFor(selected.user.id)}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => void copy(selected.user.id)}>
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
        <form
          id="create-staff-form"
          onSubmit={(event) => void runCreate(event)}
          className="flex flex-col gap-3"
        >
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
        confirmLabel={statusTarget?.status === 'ACTIVE' ? t('deactivate') : t('activate')}
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        busy={action.busy}
        error={action.error}
        onCancel={() => setStatusTarget(null)}
        onConfirm={() => void runStatus()}
      />

      <ConfirmDialog
        open={resetTarget !== null}
        title={t('resetTitle')}
        description={
          resetTarget ? t('resetBody', { name: resetTarget.user.phone }) : undefined
        }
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
