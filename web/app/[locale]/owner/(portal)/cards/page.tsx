'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  assignOwnerCard,
  listOwnerCards,
  updateCardAmount,
  updateCardStatus,
  type AssignCardResult,
  type PhysicalCard,
} from '@/lib/api/cards';
import { listBusinessCustomers } from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi } from '@/lib/hooks/use-api';
import { formatDate, formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock, EmptyBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const NEW_CUSTOMER_VALUE = '__NEW__';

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
  const customers = useApi(() => listBusinessCustomers(businessId, { limit: 100 }), businessId);

  const [cardCode, setCardCode] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [amountEtb, setAmountEtb] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [editCard, setEditCard] = useState<PhysicalCard | null>(null);
  const [editAmount, setEditAmount] = useState('');

  const availableCards = (cards.data ?? []).filter((c) => c.status === 'GENERATED');
  const selectedCard = availableCards.find((c) => c.cardCode === cardCode) ?? null;
  const previewCoins = (() => {
    if (!selectedCard) return null;
    const amt = Number(amountEtb);
    const rate = Number(selectedCard.etbPerCoin);
    const mult = Number(selectedCard.bonusMultiplier);
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(mult) || mult <= 0) {
      return null;
    }
    return Math.floor((amt / rate) * mult);
  })();
  const customerList = customers.data?.data ?? [];
  const isNewCustomer =
    selectedCustomer === NEW_CUSTOMER_VALUE || (!customers.loading && customerList.length === 0);

  const assignAction = useAction();
  const toggleAction = useAction();
  const amountAction = useAction();

  function onCustomerChange(value: string): void {
    setSelectedCustomer(value);
    if (!value || value === NEW_CUSTOMER_VALUE) {
      setFullName('');
      setPhone('');
      return;
    }
    const found = customerList.find((w) => w.customer.id === value);
    if (found) {
      setFullName(found.customer.displayName?.trim() || found.customer.phone);
      setPhone(found.customer.phone);
    }
  }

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
      setSelectedCustomer('');
      setFullName('');
      setPhone('');
      setAmountEtb('');
      cards.reload();
      customers.reload();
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

  function openEditAmount(card: PhysicalCard): void {
    setEditCard(card);
    setEditAmount(card.loadedAmountEtb ?? '');
    amountAction.reset();
  }

  function closeEditAmount(): void {
    setEditCard(null);
    amountAction.reset();
  }

  async function onSaveAmount(): Promise<void> {
    if (!editCard) return;
    const trimmed = editAmount.trim();
    await amountAction.run(async () => {
      if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
        throw new Error(t('amountInvalid'));
      }
      const result = await updateCardAmount(businessId, editCard.id, trimmed);
      const delta = result.coinsDelta;
      setToast(
        t('amountUpdatedToast', {
          amount: trimmed,
          delta: `${delta > 0 ? '+' : ''}${formatNumber(delta)}`,
        }),
      );
      setEditCard(null);
      cards.reload();
    });
  }

  const columns: Column<PhysicalCard>[] = [
    {
      key: 'cardCode',
      header: t('colCardId'),
      render: (row) => (
        <div>
          <span className="font-mono font-semibold text-brand">{row.cardCode}</span>
          <p className="text-[11px] text-foreground/55">
            {row.etbPerCoin} ETB = 1 coin (×{row.bonusMultiplier})
          </p>
        </div>
      ),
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
      key: 'loadedAmountEtb',
      header: t('colAmount'),
      render: (row) =>
        row.loadedAmountEtb !== null ? (
          <span className="flex items-center gap-2">
            <span className="font-medium text-foreground/85">{row.loadedAmountEtb}</span>
            <button
              type="button"
              className="text-xs font-medium text-brand hover:underline"
              onClick={() => openEditAmount(row)}
            >
              {t('editAmount')}
            </button>
          </span>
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
            <Select
              id="assign-card-id"
              value={cardCode}
              onChange={(e) => setCardCode(e.target.value)}
              disabled={availableCards.length === 0}
              required
            >
              <option value="">
                {availableCards.length === 0 ? t('noAvailableCards') : t('selectCardPlaceholder')}
              </option>
              {availableCards.map((card) => (
                <option key={card.id} value={card.cardCode}>
                  {card.cardCode}
                </option>
              ))}
            </Select>
          </Field>

          {customerList.length > 0 ? (
            <Field label={t('customerLabel')} htmlFor="assign-customer">
              <Select
                id="assign-customer"
                value={selectedCustomer}
                onChange={(e) => onCustomerChange(e.target.value)}
                required={!isNewCustomer}
              >
                <option value="">{t('selectCustomerPlaceholder')}</option>
                {customerList.map((wallet) => (
                  <option key={wallet.customer.id} value={wallet.customer.id}>
                    {wallet.customer.displayName
                      ? `${wallet.customer.displayName} (${wallet.customer.phone})`
                      : wallet.customer.phone}
                  </option>
                ))}
                <option value={NEW_CUSTOMER_VALUE}>{t('addNewCustomerOption')}</option>
              </Select>
            </Field>
          ) : null}

          {isNewCustomer ? (
            <>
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
            </>
          ) : null}

          <Field
            label={t('amountLabel')}
            hint={
              selectedCard
                ? `${t('cardRuleBadge', { etb: selectedCard.etbPerCoin, multiplier: selectedCard.bonusMultiplier })}${previewCoins !== null ? ` · ${t('coinsPreview', { coins: formatNumber(previewCoins) })}` : ''}`
                : t('amountHint')
            }
            htmlFor="assign-amount"
          >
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
          <Button type="submit" disabled={assignAction.busy || availableCards.length === 0}>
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

      <ConfirmDialog
        open={editCard !== null}
        title={t('editAmountTitle')}
        description={t('editAmountHint', { code: editCard?.cardCode ?? '' })}
        confirmLabel={t('amountSave')}
        tone="primary"
        busy={amountAction.busy}
        error={amountAction.error}
        onConfirm={() => void onSaveAmount()}
        onCancel={closeEditAmount}
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void onSaveAmount();
          }}
        >
          <Field
            label={t('amountLabel')}
            hint={
              editCard
                ? t('cardRuleBadge', { etb: editCard.etbPerCoin, multiplier: editCard.bonusMultiplier })
                : t('amountHint')
            }
            htmlFor="edit-amount"
          >
            <Input
              id="edit-amount"
              inputMode="decimal"
              placeholder="500.00"
              value={editAmount}
              onChange={(event) => setEditAmount(event.target.value)}
              autoFocus
              autoComplete="off"
              disabled={amountAction.busy}
              required
            />
          </Field>
        </form>
      </ConfirmDialog>

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
