'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  assignOwnerCard,
  listOwnerCards,
  updateCardStatus,
  type AssignCardResult,
  type PhysicalCard,
} from '@/lib/api/cards';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi } from '@/lib/hooks/use-api';
import { formatDate, formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock, EmptyBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <OwnerCardsPage />
    </RequireAuth>
  );
}

function OwnerCardsPage() {
  const t = useTranslations('owner.cards');
  const { businessId } = useBusiness();
  const cards = useApi(() => listOwnerCards(businessId), businessId);

  const [cardCode, setCardCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [amountEtb, setAmountEtb] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const assignAction = useAction();
  const toggleAction = useAction();

  async function onAssign(e: FormEvent): Promise<void> {
    e.preventDefault();
    let res: AssignCardResult | null = null;
    const ok = await assignAction.run(async () => {
      res = await assignOwnerCard(businessId, {
        cardCode: cardCode.trim().toUpperCase(),
        fullName: fullName.trim(),
        phone: phone.trim(),
        amountEtb: amountEtb.trim(),
      });
    });
    if (ok && res) {
      const assigned: AssignCardResult = res;
      setToast(
        t('assignedToast', {
          coins: formatNumber(assigned.coinsLoaded),
          balance: formatNumber(assigned.walletBalance),
        }),
      );
      setCardCode('');
      setFullName('');
      setPhone('');
      setAmountEtb('');
      cards.reload();
    }
  }

  async function toggleStatus(card: PhysicalCard): Promise<void> {
    const next = card.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    const ok = await toggleAction.run(async () => {
      await updateCardStatus(businessId, card.id, next);
    });
    if (ok) {
      setToast(next === 'ACTIVE' ? t('activatedToast') : t('disabledToast'));
      cards.reload();
    }
  }

  const columns: Column<PhysicalCard>[] = [
    {
      key: 'cardCode',
      header: t('colCardId'),
      render: (row) => <span className="font-mono font-semibold text-brand">{row.cardCode}</span>,
    },
    {
      key: 'status',
      header: t('colStatus'),
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'customer',
      header: t('colCustomer'),
      render: (row) =>
        row.customerName ? (
          <div>
            <p className="font-medium text-foreground">{row.customerName}</p>
            <p className="text-xs text-foreground/55">{row.customerPhone}</p>
          </div>
        ) : (
          <span className="text-xs text-foreground/45">{t('unassigned')}</span>
        ),
    },
    {
      key: 'walletBalance',
      header: t('colBalance'),
      render: (row) =>
        row.walletBalance !== null ? (
          <span className="font-semibold text-brand">{formatNumber(row.walletBalance)}</span>
        ) : (
          '—'
        ),
    },
    {
      key: 'assignedAt',
      header: t('colAssignedAt'),
      render: (row) => (row.assignedAt ? formatDate(row.assignedAt) : '—'),
    },
    {
      key: 'actions',
      header: '',
      render: (row) =>
        row.customerId ? (
          <Button
            size="sm"
            variant={row.status === 'ACTIVE' ? 'secondary' : 'primary'}
            disabled={toggleAction.busy}
            onClick={() => void toggleStatus(row)}
          >
            {row.status === 'ACTIVE' ? t('disable') : t('activate')}
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <form
        onSubmit={onAssign}
        className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm"
      >
        <div>
          <h2 className="text-sm font-semibold text-foreground/85">{t('assignTitle')}</h2>
          <p className="text-xs text-foreground/55">{t('assignSubtitle')}</p>
        </div>

        {assignAction.error ? <Alert tone="error">{assignAction.error}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('cardIdLabel')} hint={t('cardIdHint')} htmlFor="assign-card-id">
            <Input
              id="assign-card-id"
              placeholder="LC-A1B2-C3D4"
              value={cardCode}
              onChange={(e) => setCardCode(e.target.value)}
              required
            />
          </Field>
          <Field label={t('fullNameLabel')} htmlFor="assign-name">
            <Input
              id="assign-name"
              placeholder={t('fullNamePlaceholder')}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </Field>
          <Field label={t('phoneLabel')} hint={t('phoneHint')} htmlFor="assign-phone">
            <Input
              id="assign-phone"
              placeholder="+2519..."
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
            />
          </Field>
          <Field label={t('amountLabel')} hint={t('amountHint')} htmlFor="assign-amount">
            <Input
              id="assign-amount"
              inputMode="decimal"
              placeholder="500.00"
              value={amountEtb}
              onChange={(e) => setAmountEtb(e.target.value)}
              required
            />
          </Field>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={assignAction.busy}>
            {assignAction.busy ? <Spinner /> : null}
            {t('assignButton')}
          </Button>
        </div>
      </form>

      <section className="flex flex-col gap-3 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-foreground/85">{t('listTitle')}</h2>
        {cards.error ? (
          <ErrorBlock message={cards.error} onRetry={cards.reload} />
        ) : cards.loading && !cards.data ? (
          <LoadingBlock rows={4} />
        ) : !cards.data || cards.data.length === 0 ? (
          <EmptyBlock>
            <p className="font-semibold text-foreground/75">{t('emptyTitle')}</p>
            <p className="mt-1 text-xs">{t('emptyBody')}</p>
          </EmptyBlock>
        ) : (
          <DataTable rows={cards.data} columns={columns} rowKey={(r) => r.id} />
        )}
      </section>

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
