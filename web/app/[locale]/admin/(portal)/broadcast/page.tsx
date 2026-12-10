'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { broadcastNotification } from '@/lib/api/admin';
import { useAction } from '@/lib/hooks/use-api';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { PageHeader } from '@/components/admin/page-header';
import { Alert, Button, Field, Input, Select, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const AUDIENCES = ['', 'CLIENT', 'STAFF', 'OWNER', 'SUPER_ADMIN'] as const;

export default function Page() {
  return (
    <RequireAuth>
      <BroadcastPage />
    </RequireAuth>
  );
}

function BroadcastPage() {
  const t = useTranslations('admin.broadcast');
  const tCommon = useTranslations('common');

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [role, setRole] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const action = useAction();

  const valid = title.trim().length >= 2 && body.trim().length >= 1;

  async function send(): Promise<void> {
    const ok = await action.run(async () => {
      const result = await broadcastNotification({
        title: title.trim(),
        body: body.trim(),
        role: role ? (role as 'CLIENT' | 'STAFF' | 'OWNER' | 'SUPER_ADMIN') : undefined,
      });
      setSent(result.sent);
      setTitle('');
      setBody('');
      setRole('');
    });
    if (ok) setConfirmOpen(false);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!valid) return;
    action.reset();
    setConfirmOpen(true);
  }

  const roleLabel = (value: string) =>
    value === '' ? t('allRoles') : tCommon.has(`statuses.${value}`) ? tCommon(`statuses.${value}`) : value;

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {sent !== null ? (
        <Alert tone="success" className="mb-4">
          {t('sent', { count: sent })}
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <form
          onSubmit={onSubmit}
          className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm"
        >
          <Field label={t('notificationTitle')} htmlFor="title">
            <Input
              id="title"
              value={title}
              maxLength={160}
              placeholder={t('titlePlaceholder')}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>

          <Field label={t('body')} htmlFor="body">
            <Textarea
              id="body"
              value={body}
              maxLength={2000}
              placeholder={t('bodyPlaceholder')}
              onChange={(event) => setBody(event.target.value)}
              className="min-h-32"
            />
          </Field>

          <Field label={t('role')} htmlFor="role">
            <Select id="role" value={role} onChange={(event) => setRole(event.target.value)}>
              {AUDIENCES.map((audience) => (
                <option key={audience || 'all'} value={audience}>
                  {roleLabel(audience)}
                </option>
              ))}
            </Select>
          </Field>

          <div className="flex justify-end">
            <Button type="submit" disabled={!valid}>
              {t('send')}
            </Button>
          </div>
        </form>

        <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
          <p className="mb-3 text-xs font-semibold tracking-wider text-foreground/45 uppercase">
            {t('body')}
          </p>
          <div className="rounded-xl border border-brand/10 bg-brand-soft/40 p-4">
            <p className="text-sm font-semibold text-brand">{title || t('titlePlaceholder')}</p>
            <p className="mt-1 text-sm whitespace-pre-wrap text-foreground/65">
              {body || t('bodyPlaceholder')}
            </p>
            <p className="mt-3 text-[11px] text-foreground/40">{roleLabel(role)}</p>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={t('confirmTitle')}
        description={t('confirmBody')}
        confirmLabel={t('send')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void send()}
      />
    </div>
  );
}
