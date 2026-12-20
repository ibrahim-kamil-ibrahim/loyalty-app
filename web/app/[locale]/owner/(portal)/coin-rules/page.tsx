'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  createCoinRule,
  deleteCoinRule,
  listCoinRules,
  updateCoinRule,
  type CoinRule,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi } from '@/lib/hooks/use-api';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const DECIMAL_12_2 = /^\d{1,10}(\.\d{1,2})?$/;
const DECIMAL_4_2 = /^\d{1,2}(\.\d{1,2})?$/;
/** Mirrors the backend: a positive decimal (must contain a nonzero digit). */
const DECIMAL_12_2_POSITIVE = /^(?=.*[1-9])\d{1,10}(\.\d{1,2})?$/;
const MAX_COINS_PER_TRANSACTION = 1_000_000;
const MAX_WALLET_BALANCE = 10_000_000;

/** Optional coin cap: empty = no limit, otherwise a positive integer in range. */
function optionalPositiveInt(value: string, max: number): boolean {
  if (value === '') return true;
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max;
}

export default function Page() {
  return (
    <RequireAuth>
      <CoinRulesPage />
    </RequireAuth>
  );
}

function CoinRulesPage() {
  const t = useTranslations('owner.coinRules');
  const { businessId } = useBusiness();
  const rules = useApi(() => listCoinRules(businessId), businessId);

  const [toast, setToast] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const action = useAction();
  const rule = rules.data?.[0] ?? null;

  async function remove(): Promise<void> {
    if (!rule) return;
    const ok = await action.run(async () => {
      await deleteCoinRule(businessId, rule.id);
    });
    if (ok) {
      setToast(t('deleted'));
      setDeleteOpen(false);
      rules.reload();
    }
  }

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          rule ? (
            <Button variant="danger" onClick={() => { action.reset(); setDeleteOpen(true); }}>
              {t('delete')}
            </Button>
          ) : null
        }
      />

      {rules.error ? (
        <ErrorBlock message={rules.error} onRetry={rules.reload} />
      ) : rules.loading && !rules.data ? (
        <LoadingBlock rows={4} />
      ) : (
        <CoinRuleForm
          key={rule?.id ?? 'new'}
          rule={rule}
          onSaved={(message) => {
            setToast(message);
            rules.reload();
          }}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        title={t('deleteTitle')}
        description={t('deleteBody')}
        confirmLabel={t('delete')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void remove()}
      />

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}

function CoinRuleForm({
  rule,
  onSaved,
}: {
  rule: CoinRule | null;
  onSaved: (message: string) => void;
}) {
  const t = useTranslations('owner.coinRules');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();
  const action = useAction();

  const [form, setForm] = useState({
    etbPerCoin: rule?.etbPerCoin ?? '100.00',
    bonusMultiplier: rule?.bonusMultiplier ?? '1.00',
    coinExpiryDays: String(rule?.coinExpiryDays ?? 0),
    dailyLimitPerCustomer: String(rule?.dailyLimitPerCustomer ?? 0),
    // Optional earn limits: empty string = no limit (null on the wire).
    minPurchaseEtb: rule?.minPurchaseEtb ?? '',
    maxCoinsPerTransaction:
      rule?.maxCoinsPerTransaction != null ? String(rule.maxCoinsPerTransaction) : '',
    maxWalletBalance: rule?.maxWalletBalance != null ? String(rule.maxWalletBalance) : '',
    active: rule?.active ?? true,
  });
  const [exampleEtb, setExampleEtb] = useState('250');

  const errors = {
    etbPerCoin: DECIMAL_12_2.test(form.etbPerCoin) ? null : t('etbHint'),
    bonusMultiplier: DECIMAL_4_2.test(form.bonusMultiplier) ? null : t('multiplierHint'),
    coinExpiryDays: /^\d+$/.test(form.coinExpiryDays) ? null : t('expiryHint'),
    dailyLimitPerCustomer: /^\d+$/.test(form.dailyLimitPerCustomer) ? null : t('dailyHint'),
    minPurchaseEtb:
      form.minPurchaseEtb === '' || DECIMAL_12_2_POSITIVE.test(form.minPurchaseEtb)
        ? null
        : t('minPurchaseHint'),
    maxCoinsPerTransaction: optionalPositiveInt(
      form.maxCoinsPerTransaction,
      MAX_COINS_PER_TRANSACTION,
    )
      ? null
      : t('maxCoinsHint'),
    maxWalletBalance: optionalPositiveInt(form.maxWalletBalance, MAX_WALLET_BALANCE)
      ? null
      : t('maxWalletHint'),
  };
  const valid = Object.values(errors).every((error) => error === null);

  // Live example, mirroring the server's evaluateEarn(): the minimum-purchase
  // gate, floor(amount / rate * multiplier), then the per-transaction cap. The
  // wallet-balance cap depends on the customer's current balance, so it is not
  // applied here (the note under the result explains it).
  const example = useMemo(() => {
    const amount = Number(exampleEtb);
    const rate = Number(form.etbPerCoin);
    const multiplier = Number(form.bonusMultiplier);
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (!Number.isFinite(rate) || rate <= 0) return null;
    if (!Number.isFinite(multiplier) || multiplier <= 0) return null;

    const min = form.minPurchaseEtb === '' ? null : Number(form.minPurchaseEtb);
    if (min !== null && amount < min) {
      return { coins: 0, belowMin: true, cappedBy: null as string | null };
    }

    let coins = Math.floor((amount / rate) * multiplier);
    let cappedBy: string | null = null;

    const maxCoins =
      form.maxCoinsPerTransaction === '' ? null : Number(form.maxCoinsPerTransaction);
    if (maxCoins !== null && coins > maxCoins) {
      coins = maxCoins;
      cappedBy = 'maxCoinsPerTransaction';
    }

    return { coins, belowMin: false, cappedBy };
  }, [
    exampleEtb,
    form.etbPerCoin,
    form.bonusMultiplier,
    form.minPurchaseEtb,
    form.maxCoinsPerTransaction,
  ]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!valid) return;

    const payload = {
      etbPerCoin: form.etbPerCoin,
      bonusMultiplier: form.bonusMultiplier,
      coinExpiryDays: Number(form.coinExpiryDays),
      dailyLimitPerCustomer: Number(form.dailyLimitPerCustomer),
      minPurchaseEtb: form.minPurchaseEtb === '' ? null : form.minPurchaseEtb,
      maxCoinsPerTransaction:
        form.maxCoinsPerTransaction === '' ? null : Number(form.maxCoinsPerTransaction),
      maxWalletBalance: form.maxWalletBalance === '' ? null : Number(form.maxWalletBalance),
      active: form.active,
    };

    const ok = await action.run(async () => {
      if (rule) await updateCoinRule(businessId, rule.id, payload);
      else await createCoinRule(businessId, payload);
    });

    if (ok) onSaved(rule ? t('saved') : t('created'));
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
      <form
        onSubmit={onSubmit}
        className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm"
      >
        <h2 className="text-sm font-semibold text-foreground/80">
          {rule ? t('editTitle') : t('createTitle')}
        </h2>

        {action.error ? <Alert tone="error">{action.error}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('etbPerCoin')} hint={t('etbHint')} error={errors.etbPerCoin} htmlFor="etbPerCoin">
            <Input
              id="etbPerCoin"
              inputMode="decimal"
              value={form.etbPerCoin}
              onChange={(event) => setForm({ ...form, etbPerCoin: event.target.value })}
            />
          </Field>
          <Field
            label={t('bonusMultiplier')}
            hint={t('multiplierHint')}
            error={errors.bonusMultiplier}
            htmlFor="bonusMultiplier"
          >
            <Input
              id="bonusMultiplier"
              inputMode="decimal"
              value={form.bonusMultiplier}
              onChange={(event) => setForm({ ...form, bonusMultiplier: event.target.value })}
            />
          </Field>
          <Field label={t('expiryDays')} hint={t('expiryHint')} error={errors.coinExpiryDays} htmlFor="expiry">
            <Input
              id="expiry"
              inputMode="numeric"
              value={form.coinExpiryDays}
              onChange={(event) => setForm({ ...form, coinExpiryDays: event.target.value })}
            />
          </Field>
          <Field label={t('dailyLimit')} hint={t('dailyHint')} error={errors.dailyLimitPerCustomer} htmlFor="dailyLimit">
            <Input
              id="dailyLimit"
              inputMode="numeric"
              value={form.dailyLimitPerCustomer}
              onChange={(event) => setForm({ ...form, dailyLimitPerCustomer: event.target.value })}
            />
          </Field>
          <Field
            label={t('minPurchase')}
            hint={t('minPurchaseHint')}
            error={errors.minPurchaseEtb}
            htmlFor="minPurchase"
          >
            <Input
              id="minPurchase"
              inputMode="decimal"
              placeholder={t('noLimit')}
              value={form.minPurchaseEtb}
              onChange={(event) => setForm({ ...form, minPurchaseEtb: event.target.value })}
            />
          </Field>
          <Field
            label={t('maxCoinsPerTransaction')}
            hint={t('maxCoinsHint')}
            error={errors.maxCoinsPerTransaction}
            htmlFor="maxCoins"
          >
            <Input
              id="maxCoins"
              inputMode="numeric"
              placeholder={t('noLimit')}
              value={form.maxCoinsPerTransaction}
              onChange={(event) => setForm({ ...form, maxCoinsPerTransaction: event.target.value })}
            />
          </Field>
          <Field
            label={t('maxWalletBalance')}
            hint={t('maxWalletHint')}
            error={errors.maxWalletBalance}
            htmlFor="maxWallet"
          >
            <Input
              id="maxWallet"
              inputMode="numeric"
              placeholder={t('noLimit')}
              value={form.maxWalletBalance}
              onChange={(event) => setForm({ ...form, maxWalletBalance: event.target.value })}
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm font-medium text-foreground/75">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(event) => setForm({ ...form, active: event.target.checked })}
            className="size-4 accent-[var(--brand)]"
          />
          {t('active')}
          <span className="text-xs font-normal text-foreground/45">({t('inactiveHint')})</span>
        </label>

        <div className="flex justify-end">
          <Button type="submit" disabled={action.busy || !valid}>
            {action.busy ? <Spinner /> : null}
            {action.busy ? tCommon('saving') : t('save')}
          </Button>
        </div>
      </form>

      <section className="h-fit rounded-2xl border border-brand/10 bg-white p-5 shadow-sm lg:sticky lg:top-20">
        <h2 className="text-sm font-semibold text-foreground/80">{t('calculator')}</h2>
        <p className="mt-1 text-xs text-foreground/50">{t('calculatorBody')}</p>

        <div className="mt-4 flex flex-col gap-3">
          <Field label={t('calculatorAmount')} htmlFor="exampleEtb">
            <Input
              id="exampleEtb"
              inputMode="decimal"
              value={exampleEtb}
              onChange={(event) => setExampleEtb(event.target.value)}
            />
          </Field>

          <div className="rounded-xl bg-brand-soft/60 p-4 text-center">
            <p className="text-[11px] font-semibold tracking-wider text-brand/60 uppercase">
              {t('calculatorCoins')}
            </p>
            <p className="mt-1 text-3xl font-semibold text-brand">
              {example === null ? '—' : example.coins}
            </p>
          </div>

          {example?.belowMin ? (
            <Alert tone="warning">{t('calcBelowMin')}</Alert>
          ) : example?.cappedBy === 'maxCoinsPerTransaction' ? (
            <Alert tone="info">{t('calcCappedTransaction')}</Alert>
          ) : null}

          {form.maxWalletBalance !== '' ? (
            <p className="text-xs text-foreground/50">{t('calcWalletNote')}</p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
