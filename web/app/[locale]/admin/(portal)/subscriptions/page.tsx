'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  createSubscription,
  listBusinesses,
  listSubscriptions,
  updateSubscription,
} from '@/lib/api/admin';
import type { Subscription } from '@/lib/api/types';
import { useAction, useApi } from '@/lib/hooks/use-api';
import { formatDate, toDateInput } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { Alert, Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const PLANS: Subscription['plan'][] = ['FREE', 'STANDARD', 'PREMIUM'];

/** One year from today, for the plan form defaults. */
function defaultEnd(): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return toDateInput(date);
}

export default function Page() {
  return (
    <RequireAuth>
      <SubscriptionsPage />
    </RequireAuth>
  );
}

function SubscriptionsPage() {
  const t = useTranslations('admin.subscriptions');
  const tCommon = useTranslations('common');

  const businesses = useApi(() => listBusinesses({ limit: 100 }), 'business-options');
  const [businessId, setBusinessId] = useState('');

  const subscriptions = useApi(
    () => (businessId ? listSubscriptions(businessId) : Promise.resolve([])),
    `subs|${businessId}`,
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ plan: 'STANDARD' as Subscription['plan'], startsAt: toDateInput(new Date()), endsAt: defaultEnd() });
  const [cancelTarget, setCancelTarget] = useState<Subscription | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  const businessName = useMemo(
    () => businesses.data?.data.find((business) => business.id === businessId)?.name ?? '',
    [businesses.data, businessId],
  );

  async function runCreate(): Promise<void> {
    const ok = await action.run(async () => {
      await createSubscription(businessId, {
        plan: form.plan,
        startsAt: new Date(`${form.startsAt}T00:00:00.000Z`).toISOString(),
        endsAt: new Date(`${form.endsAt}T23:59:59.000Z`).toISOString(),
      });
    });
    if (!ok) return;

    setNotice(t('created'));
    setCreateOpen(false);
    subscriptions.reload();
  }

  async function runCancel(): Promise<void> {
    if (!cancelTarget) return;
    const ok = await action.run(async () => {
      await updateSubscription(cancelTarget.id, { status: 'CANCELLED' });
    });
    if (!ok) return;

    setNotice(t('cancelled'));
    setCancelTarget(null);
    subscriptions.reload();
  }

  const columns: Column<Subscription>[] = [
    {
      key: 'plan',
      header: t('plan'),
      render: (subscription) => <StatusBadge status={subscription.plan} />,
    },
    {
      key: 'status',
      header: tCommon('status'),
      render: (subscription) => <StatusBadge status={subscription.status} />,
    },
    {
      key: 'starts',
      header: t('startsAt'),
      render: (subscription) => (
        <span className="text-xs text-foreground/60">{formatDate(subscription.startsAt)}</span>
      ),
    },
    {
      key: 'ends',
      header: t('endsAt'),
      render: (subscription) => (
        <span className="text-xs text-foreground/60">{formatDate(subscription.endsAt)}</span>
      ),
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (subscription) => (
        <div className="flex justify-end">
          {subscription.status === 'ACTIVE' ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600 hover:bg-red-50 hover:text-red-700"
              onClick={() => {
                action.reset();
                setCancelTarget(subscription);
              }}
            >
              {t('cancel')}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <Button disabled={!businessId} onClick={() => { action.reset(); setCreateOpen(true); }}>
            {t('create')}
          </Button>
        }
      />

      {notice ? (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      ) : null}

      <div className="mb-5 max-w-sm">
        <Field label={t('business')} htmlFor="business">
          <Select
            id="business"
            value={businessId}
            onChange={(event) => setBusinessId(event.target.value)}
          >
            <option value="">{t('selectBusiness')}</option>
            {(businesses.data?.data ?? []).map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </Select>
        </Field>
        {businesses.error ? (
          <p className="mt-2 text-xs text-red-600">{businesses.error}</p>
        ) : null}
      </div>

      {businessId ? (
        <>
          <h2 className="mb-3 text-sm font-semibold text-foreground/70">
            {t('current')} · {businessName}
          </h2>
          <DataTable
            columns={columns}
            rows={subscriptions.data}
            rowKey={(subscription) => subscription.id}
            loading={subscriptions.loading}
            error={subscriptions.error}
            onRetry={subscriptions.reload}
            emptyMessage={t('empty')}
          />
        </>
      ) : null}

      <ConfirmDialog
        open={createOpen}
        title={t('createTitle')}
        description={t('planHint')}
        confirmLabel={t('create')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setCreateOpen(false)}
        onConfirm={() => void runCreate()}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('plan')} htmlFor="plan">
            <Select
              id="plan"
              value={form.plan}
              onChange={(event) => setForm({ ...form, plan: event.target.value as Subscription['plan'] })}
            >
              {PLANS.map((plan) => (
                <option key={plan} value={plan}>
                  {tCommon.has(`statuses.${plan}`) ? tCommon(`statuses.${plan}`) : plan}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('startsAt')} htmlFor="startsAt">
              <Input
                id="startsAt"
                type="date"
                value={form.startsAt}
                onChange={(event) => setForm({ ...form, startsAt: event.target.value })}
              />
            </Field>
            <Field label={t('endsAt')} htmlFor="endsAt">
              <Input
                id="endsAt"
                type="date"
                value={form.endsAt}
                onChange={(event) => setForm({ ...form, endsAt: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={cancelTarget !== null}
        title={t('cancelTitle')}
        description={t('cancelBody')}
        confirmLabel={t('cancel')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => void runCancel()}
      />
    </div>
  );
}
