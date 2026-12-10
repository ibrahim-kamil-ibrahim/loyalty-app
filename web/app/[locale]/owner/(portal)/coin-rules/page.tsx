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
    active: rule?.active ?? true,
  });
  const [exampleEtb, setExampleEtb] = useState('250');

  const errors = {
    etbPerCoin: DECIMAL_12_2.test(form.etbPerCoin) ? null : t('etbHint'),
    bonusMultiplier: DECIMAL_4_2.test(form.bonusMultiplier) ? null : t('multiplierHint'),
    coinExpiryDays: /^\d+$/.test(form.coinExpiryDays) ? null : t('expiryHint'),
    dailyLimitPerCustomer: /^\d+$/.test(form.dailyLimitPerCustomer) ? null : t('dailyHint'),
  };
  const valid = Object.values(errors).every((error) => error === null);

  // Live example, same formula the API uses: floor(amount / rate * multiplier).
  const exampleCoins = useMemo(() => {
    const amount = Number(exampleEtb);
    const rate = Number(form.etbPerCoin);
    const multiplier = Number(form.bonusMultiplier);
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (!Number.isFinite(rate) || rate <= 0) return null;
    if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
    return Math.floor((amount / rate) * multiplier);
  }, [exampleEtb, form.etbPerCoin, form.bonusMultiplier]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!valid) return;

    const payload = {
      etbPerCoin: form.etbPerCoin,
      bonusMultiplier: form.bonusMultiplier,
      coinExpiryDays: Number(form.coinExpiryDays),
      dailyLimitPerCustomer: Number(form.dailyLimitPerCustomer),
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
              {exampleCoins === null ? '—' : exampleCoins}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
