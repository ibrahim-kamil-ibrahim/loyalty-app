'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { listBusinesses } from '@/lib/api/admin';
import {
  generateAdminCards,
  listAdminCards,
  type CardDesignTemplate,
  type PhysicalCard,
} from '@/lib/api/cards';
import { createCoinRule, listCoinRules, updateCoinRule, type CoinRule } from '@/lib/api/owner';
import type { Business } from '@/lib/api/types';
import { useAction } from '@/lib/hooks/use-api';
import { StatusBadge } from '@/components/admin/badge';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock, EmptyBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';
import {
  MasterCardPreview,
  openSingleCardPrintWindow,
} from '@/components/cards/master-card-preview';

export default function Page() {
  return (
    <RequireAuth>
      <AdminCardsPage />
    </RequireAuth>
  );
}

function AdminCardsPage() {
  const t = useTranslations('admin.cards');
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessId, setBusinessId] = useState('');
  const [loadingBusinesses, setLoadingBusinesses] = useState(true);
  const [businessError, setBusinessError] = useState<string | null>(null);

  const [coinRule, setCoinRule] = useState<CoinRule | null>(null);
  const [ruleEtb, setRuleEtb] = useState('100.00');
  const [ruleMultiplier, setRuleMultiplier] = useState('1.00');
  const [editingRule, setEditingRule] = useState(false);

  const [cards, setCards] = useState<PhysicalCard[]>([]);
  const [loadedBusinessId, setLoadedBusinessId] = useState<string>('');
  const [cardsError, setCardsError] = useState<string | null>(null);

  const [count, setCount] = useState('10');
  const [designTemplate, setDesignTemplate] = useState<CardDesignTemplate>('navy-gold');
  const [toast, setToast] = useState<string | null>(null);

  const generateAction = useAction();
  const ruleAction = useAction();

  useEffect(() => {
    let active = true;
    listBusinesses({ limit: 100 })
      .then((page) => {
        if (!active) return;
        setBusinesses(page.data);
        if (page.data.length > 0) {
          setBusinessId((prev) => prev || page.data[0].id);
        }
        setBusinessError(null);
      })
      .catch((err) => {
        if (active) setBusinessError(err instanceof Error ? err.message : t('loadError'));
      })
      .finally(() => {
        if (active) setLoadingBusinesses(false);
      });
    return () => {
      active = false;
    };
  }, [t]);

  useEffect(() => {
    if (!businessId) return;
    let active = true;

    Promise.all([listAdminCards(businessId), listCoinRules(businessId).catch(() => [])])
      .then(([cardList, rules]) => {
        if (!active) return;
        setCards(cardList);
        setCardsError(null);
        setLoadedBusinessId(businessId);
        const firstRule = rules[0] ?? null;
        setCoinRule(firstRule);
        if (firstRule) {
          setRuleEtb(firstRule.etbPerCoin);
          setRuleMultiplier(firstRule.bonusMultiplier);
        } else {
          setRuleEtb('100.00');
          setRuleMultiplier('1.00');
        }
      })
      .catch((err) => {
        if (active) {
          setCardsError(err instanceof Error ? err.message : t('loadError'));
          setLoadedBusinessId(businessId);
        }
      });

    return () => {
      active = false;
    };
  }, [businessId, t]);

  const loadingCards = Boolean(businessId) && loadedBusinessId !== businessId;

  async function onSaveRule(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!businessId) return;
    let saved: CoinRule | null = null;
    const ok = await ruleAction.run(async () => {
      saved = coinRule
        ? await updateCoinRule(businessId, coinRule.id, {
            etbPerCoin: ruleEtb,
            bonusMultiplier: ruleMultiplier,
            active: true,
          })
        : await createCoinRule(businessId, {
            etbPerCoin: ruleEtb,
            bonusMultiplier: ruleMultiplier,
            coinExpiryDays: 0,
            dailyLimitPerCustomer: 0,
            active: true,
          });
    });
    if (ok && saved) {
      setCoinRule(saved);
      setEditingRule(false);
      setToast(t('ruleSaved'));
    }
  }

  async function onGenerate(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!businessId) return;
    const num = Number(count);
    if (!Number.isInteger(num) || num < 1 || num > 200) return;

    let created: PhysicalCard[] = [];
    const ok = await generateAction.run(async () => {
      created = await generateAdminCards(businessId, { count: num, designTemplate });
    });
    if (ok && created.length > 0) {
      setCards((prev) => [...created, ...prev]);
      setToast(t('generatedToast', { count: created.length }));
    }
  }

  const selectedBusiness = businesses.find((b) => b.id === businessId);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {businessError ? (
        <ErrorBlock message={businessError} />
      ) : loadingBusinesses ? (
        <LoadingBlock rows={3} />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Step 1: Select Business & Coin Rule */}
            <section className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground/85">{t('stepBusinessRule')}</h2>
              <Field label={t('businessLabel')} htmlFor="card-business">
                <Select
                  id="card-business"
                  value={businessId}
                  onChange={(e) => setBusinessId(e.target.value)}
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.status})
                    </option>
                  ))}
                </Select>
              </Field>

              <div className="rounded-xl border border-brand/10 bg-brand-soft/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold tracking-wider text-brand/70 uppercase">
                      {t('coinRuleTitle')}
                    </p>
                    {coinRule ? (
                      <p className="mt-1 text-sm font-medium text-foreground">
                        {t('coinRuleSummary', {
                          etb: coinRule.etbPerCoin,
                          multiplier: coinRule.bonusMultiplier,
                        })}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-amber-700">{t('noCoinRule')}</p>
                    )}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditingRule((v) => !v)}
                  >
                    {editingRule ? t('cancelRule') : coinRule ? t('editRule') : t('createRule')}
                  </Button>
                </div>

                {editingRule ? (
                  <form onSubmit={onSaveRule} className="mt-3 flex flex-col gap-3 border-t border-brand/10 pt-3">
                    {ruleAction.error ? <Alert tone="error">{ruleAction.error}</Alert> : null}
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t('etbPerCoin')} htmlFor="rule-etb">
                        <Input
                          id="rule-etb"
                          inputMode="decimal"
                          value={ruleEtb}
                          onChange={(e) => setRuleEtb(e.target.value)}
                        />
                      </Field>
                      <Field label={t('bonusMultiplier')} htmlFor="rule-mult">
                        <Input
                          id="rule-mult"
                          inputMode="decimal"
                          value={ruleMultiplier}
                          onChange={(e) => setRuleMultiplier(e.target.value)}
                        />
                      </Field>
                    </div>
                    <div className="flex justify-end">
                      <Button type="submit" size="sm" disabled={ruleAction.busy}>
                        {ruleAction.busy ? <Spinner /> : null}
                        {t('saveRule')}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>
            </section>

            {/* Step 2: Design & Generate Batch */}
            <section className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground/85">{t('stepGenerate')}</h2>
              <form onSubmit={onGenerate} className="flex flex-col gap-4">
                {generateAction.error ? <Alert tone="error">{generateAction.error}</Alert> : null}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('quantityLabel')} hint={t('quantityHint')} htmlFor="card-count">
                    <Input
                      id="card-count"
                      type="number"
                      min={1}
                      max={200}
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                    />
                  </Field>
                  <Field label={t('designLabel')} htmlFor="card-design">
                    <Select
                      id="card-design"
                      value={designTemplate}
                      onChange={(e) => setDesignTemplate(e.target.value as CardDesignTemplate)}
                    >
                      <option value="navy-gold">{t('designs.navy-gold')}</option>
                      <option value="emerald-gold">{t('designs.emerald-gold')}</option>
                      <option value="obsidian-gold">{t('designs.obsidian-gold')}</option>
                    </Select>
                  </Field>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-foreground/55">
                    {selectedBusiness ? t('printNote', { business: selectedBusiness.name }) : ''}
                  </p>
                  <Button type="submit" disabled={generateAction.busy || !businessId || !coinRule}>
                    {generateAction.busy ? <Spinner /> : null}
                    {t('generateButton')}
                  </Button>
                </div>
              </form>
            </section>
          </div>

          {/* Step 3: Print Cards One By One */}
          <section className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-foreground/85">{t('cardsListTitle')}</h2>
                <p className="text-xs text-foreground/50">{t('cardsListSubtitle')}</p>
              </div>
              <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                {cards.length}
              </span>
            </div>

            {cardsError ? (
              <ErrorBlock message={cardsError} />
            ) : loadingCards ? (
              <LoadingBlock rows={3} />
            ) : cards.length === 0 ? (
              <EmptyBlock>
                <p className="font-semibold text-foreground/75">{t('emptyTitle')}</p>
                <p className="mt-1 text-xs">{t('emptyBody')}</p>
              </EmptyBlock>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {cards.map((card) => (
                  <div
                    key={card.id}
                    className="flex flex-col gap-3 rounded-2xl border border-brand/10 bg-slate-50/70 p-3"
                  >
                    <MasterCardPreview
                      businessName={card.businessName}
                      cardCode={card.cardCode}
                      qrToken={card.qrToken}
                      designTemplate={card.designTemplate}
                      printLabel={t('printOne')}
                      onPrint={(qrDataUrl) =>
                        openSingleCardPrintWindow({
                          businessName: card.businessName,
                          cardCode: card.cardCode,
                          designTemplate: card.designTemplate,
                          qrDataUrl,
                        })
                      }
                    />
                    <div className="flex items-center justify-between px-1 text-xs">
                      <StatusBadge status={card.status} />
                      <span className="text-foreground/60">
                        {card.customerName
                          ? `${card.customerName} (${card.customerPhone ?? ''})`
                          : t('unassigned')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
