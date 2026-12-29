'use client';

import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { listBusinesses } from '@/lib/api/admin';
import {
  deleteAdminCard,
  deleteAllAdminCards,
  generateAdminCards,
  listAdminCards,
  updateAdminBusinessLogo,
  updateAdminCard,
  uploadCardDesignImage,
  type CardDesignTemplate,
  type PhysicalCard,
  type PhysicalCardStatus,
} from '@/lib/api/cards';
import { listCoinRules, type CoinRule } from '@/lib/api/owner';
import type { Business } from '@/lib/api/types';
import { useAction } from '@/lib/hooks/use-api';
import { formatNumber } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';
import {
  MasterCardPreview,
  openAllCardsPrintWindow,
  openSingleCardPrintWindow,
  resolveCardImageUrl,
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
  const tRule = useTranslations('owner.coinRules');
  const tCommon = useTranslations('common');
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessId, setBusinessId] = useState('');
  const [loadingBusinesses, setLoadingBusinesses] = useState(true);
  const [businessError, setBusinessError] = useState<string | null>(null);

  const [coinRule, setCoinRule] = useState<CoinRule | null>(null);

  const [cards, setCards] = useState<PhysicalCard[]>([]);
  const [loadedBusinessId, setLoadedBusinessId] = useState<string>('');
  const [cardsError, setCardsError] = useState<string | null>(null);

  const [count, setCount] = useState('10');
  const [designTemplate, setDesignTemplate] = useState<CardDesignTemplate>('navy-gold');
  const [etbPerCoin, setEtbPerCoin] = useState('1');
  const [bonusMultiplier, setBonusMultiplier] = useState('1');
  const [frontImageUrl, setFrontImageUrl] = useState<string | null>(null);
  const [backImageUrl, setBackImageUrl] = useState<string | null>(null);
  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | 'logo' | null>(null);

  const [editingCard, setEditingCard] = useState<PhysicalCard | null>(null);
  const [editTemplate, setEditTemplate] = useState<CardDesignTemplate>('navy-gold');
  const [editEtbPerCoin, setEditEtbPerCoin] = useState('1');
  const [editBonusMultiplier, setEditBonusMultiplier] = useState('1');
  const [editFrontUrl, setEditFrontUrl] = useState<string | null>(null);
  const [editBackUrl, setEditBackUrl] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<PhysicalCardStatus>('GENERATED');

  const [deleteTarget, setDeleteTarget] = useState<PhysicalCard | 'ALL' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const generateAction = useAction();
  const editAction = useAction();
  const deleteAction = useAction();
  const statusLabel = (status: string) =>
    tCommon.has(`statuses.${status}`) ? tCommon(`statuses.${status}`) : status;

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
        setCoinRule(rules[0] ?? null);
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

  async function handleDesignUpload(
    e: ChangeEvent<HTMLInputElement>,
    side: 'front' | 'back',
    forEdit = false,
  ): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingSide(side);
    try {
      const res = await uploadCardDesignImage(file);
      if (forEdit) {
        if (side === 'front') setEditFrontUrl(res.imageUrl);
        else setEditBackUrl(res.imageUrl);
      } else {
        if (side === 'front') setFrontImageUrl(res.imageUrl);
        else setBackImageUrl(res.imageUrl);
      }
      setToast(t('uploadSuccess'));
    } catch (err) {
      setToast(err instanceof Error ? err.message : t('loadError'));
    } finally {
      setUploadingSide(null);
    }
  }

  async function handleBusinessLogoUpload(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !businessId) return;

    setUploadingSide('logo');
    try {
      const uploaded = await uploadCardDesignImage(file);
      const updated = await updateAdminBusinessLogo(businessId, uploaded.imageUrl);
      setBusinesses((prev) =>
        prev.map((b) => (b.id === businessId ? { ...b, logoUrl: updated.logoUrl } : b)),
      );
      setCards((prev) => prev.map((c) => ({ ...c, businessLogoUrl: updated.logoUrl })));
      setToast(t('logoUploadSuccess'));
    } catch (err) {
      setToast(err instanceof Error ? err.message : t('loadError'));
    } finally {
      setUploadingSide(null);
    }
  }

  async function handleClearBusinessLogo(): Promise<void> {
    if (!businessId) return;
    setUploadingSide('logo');
    try {
      const updated = await updateAdminBusinessLogo(businessId, null);
      setBusinesses((prev) =>
        prev.map((b) => (b.id === businessId ? { ...b, logoUrl: updated.logoUrl } : b)),
      );
      setCards((prev) => prev.map((c) => ({ ...c, businessLogoUrl: updated.logoUrl })));
      setToast(t('logoRemovedToast'));
    } catch (err) {
      setToast(err instanceof Error ? err.message : t('loadError'));
    } finally {
      setUploadingSide(null);
    }
  }

  async function onGenerate(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!businessId) return;
    const num = Number(count);
    if (!Number.isInteger(num) || num < 1 || num > 200) return;

    const rate = etbPerCoin.trim();
    const mult = bonusMultiplier.trim();
    let created: PhysicalCard[] = [];
    const ok = await generateAction.run(async () => {
      if (!/^\d+(\.\d{1,2})?$/.test(rate) || Number(rate) <= 0 || !/^\d+(\.\d{1,2})?$/.test(mult) || Number(mult) <= 0) {
        throw new Error(t('invalidCardRule'));
      }
      created = await generateAdminCards(businessId, {
        count: num,
        designTemplate,
        frontImageUrl,
        backImageUrl,
        etbPerCoin: rate,
        bonusMultiplier: mult,
      });
    });
    if (ok && created.length > 0) {
      setCards((prev) => [...created, ...prev]);
      setToast(t('generatedToast', { count: created.length }));
    }
  }

  function openEdit(card: PhysicalCard) {
    editAction.reset();
    setEditingCard(card);
    setEditTemplate(card.designTemplate);
    setEditEtbPerCoin(card.etbPerCoin);
    setEditBonusMultiplier(card.bonusMultiplier);
    setEditFrontUrl(card.frontImageUrl);
    setEditBackUrl(card.backImageUrl);
    setEditStatus(card.status);
  }

  async function onSaveEdit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!editingCard || !businessId) return;
    const rate = editEtbPerCoin.trim();
    const mult = editBonusMultiplier.trim();
    let updated: PhysicalCard | null = null;
    const ok = await editAction.run(async () => {
      if (!/^\d+(\.\d{1,2})?$/.test(rate) || Number(rate) <= 0 || !/^\d+(\.\d{1,2})?$/.test(mult) || Number(mult) <= 0) {
        throw new Error(t('invalidCardRule'));
      }
      updated = await updateAdminCard(businessId, editingCard.id, {
        designTemplate: editTemplate,
        frontImageUrl: editFrontUrl,
        backImageUrl: editBackUrl,
        status: editStatus,
        etbPerCoin: rate,
        bonusMultiplier: mult,
      });
    });
    if (ok && updated) {
      const nextCard: PhysicalCard = updated;
      setCards((prev) => prev.map((c) => (c.id === nextCard.id ? nextCard : c)));
      setEditingCard(null);
      setToast(t('cardUpdatedToast'));
    }
  }

  async function onConfirmDelete(): Promise<void> {
    if (!deleteTarget || !businessId) return;
    let deletedCount = 0;
    const ok = await deleteAction.run(async () => {
      if (deleteTarget === 'ALL') {
        const res = await deleteAllAdminCards(businessId);
        deletedCount = res.deletedCount;
      } else {
        await deleteAdminCard(businessId, deleteTarget.id);
        deletedCount = 1;
      }
    });
    if (ok) {
      if (deleteTarget === 'ALL') {
        setCards([]);
        setToast(t('deletedAllToast', { count: deletedCount }));
      } else {
        setCards((prev) => prev.filter((c) => c.id !== deleteTarget.id));
        setToast(t('deletedOneToast'));
      }
      setDeleteTarget(null);
    }
  }

  const selectedBusiness = businesses.find((b) => b.id === businessId);
  const cardPrintLabels = {
    brand: t('cardBrand'),
    cardId: t('cardIdLabel'),
    pass: t('cardPassLabel'),
    scanHint: t('cardScanHint'),
  };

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
                      {b.name} ({statusLabel(b.status)})
                    </option>
                  ))}
                </Select>
              </Field>

              <div className="rounded-xl border border-brand/10 bg-brand-soft/40 p-4">
                <div className="flex items-start justify-between gap-2">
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
                  {coinRule ? (
                    <span
                      className={
                        coinRule.active
                          ? 'rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700'
                          : 'rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700'
                      }
                    >
                      {coinRule.active ? tRule('active') : t('ruleInactive')}
                    </span>
                  ) : null}
                </div>

                {coinRule ? (
                  <>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-brand/10 pt-3">
                      <RuleItem label={tRule('etbPerCoin')} value={coinRule.etbPerCoin} />
                      <RuleItem label={tRule('bonusMultiplier')} value={coinRule.bonusMultiplier} />
                      <RuleItem
                        label={tRule('expiryDays')}
                        value={
                          coinRule.coinExpiryDays > 0
                            ? formatNumber(coinRule.coinExpiryDays)
                            : t('neverExpires')
                        }
                      />
                      <RuleItem
                        label={tRule('dailyLimit')}
                        value={
                          coinRule.dailyLimitPerCustomer > 0
                            ? formatNumber(coinRule.dailyLimitPerCustomer)
                            : tRule('noLimit')
                        }
                      />
                      <RuleItem
                        label={tRule('minPurchase')}
                        value={coinRule.minPurchaseEtb ?? tRule('noLimit')}
                      />
                      <RuleItem
                        label={tRule('maxCoinsPerTransaction')}
                        value={
                          coinRule.maxCoinsPerTransaction != null
                            ? formatNumber(coinRule.maxCoinsPerTransaction)
                            : tRule('noLimit')
                        }
                      />
                      <RuleItem
                        label={tRule('maxWalletBalance')}
                        value={
                          coinRule.maxWalletBalance != null
                            ? formatNumber(coinRule.maxWalletBalance)
                            : tRule('noLimit')
                        }
                      />
                      <RuleItem
                        label={tRule('redeemActivationCoins')}
                        value={
                          coinRule.redeemActivationCoins != null
                            ? formatNumber(coinRule.redeemActivationCoins)
                            : tRule('noLimit')
                        }
                      />
                    </dl>
                    <p className="mt-3 border-t border-brand/10 pt-3 text-[11px] leading-relaxed text-foreground/50">
                      {t('ruleReadOnly')}
                    </p>
                  </>
                ) : null}
              </div>
            </section>

            {/* Step 2: Front/Back Design Upload & Generation */}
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

                {/* Physical Card Prepaid Rule */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('etbPerCoinLabel')} hint={t('etbPerCoinHint')} htmlFor="card-etb-per-coin">
                    <Input
                      id="card-etb-per-coin"
                      inputMode="decimal"
                      placeholder="1"
                      value={etbPerCoin}
                      onChange={(e) => setEtbPerCoin(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label={t('bonusMultiplierLabel')} hint={t('bonusMultiplierHint')} htmlFor="card-multiplier">
                    <Input
                      id="card-multiplier"
                      inputMode="decimal"
                      placeholder="1"
                      value={bonusMultiplier}
                      onChange={(e) => setBonusMultiplier(e.target.value)}
                      required
                    />
                  </Field>
                </div>

                {/* Business Logo + Front & Back custom design uploads */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <DesignUploadBox
                    label={t('businessLogoLabel')}
                    uploadText={t('uploadDesign')}
                    clearText={t('clearDesign')}
                    imageUrl={selectedBusiness?.logoUrl ?? null}
                    uploading={uploadingSide === 'logo'}
                    onFileChange={(e) => void handleBusinessLogoUpload(e)}
                    onClear={() => void handleClearBusinessLogo()}
                  />
                  <DesignUploadBox
                    label={t('frontDesignLabel')}
                    uploadText={t('uploadDesign')}
                    clearText={t('clearDesign')}
                    imageUrl={frontImageUrl}
                    uploading={uploadingSide === 'front'}
                    onFileChange={(e) => void handleDesignUpload(e, 'front')}
                    onClear={() => setFrontImageUrl(null)}
                  />
                  <DesignUploadBox
                    label={t('backDesignLabel')}
                    uploadText={t('uploadDesign')}
                    clearText={t('clearDesign')}
                    imageUrl={backImageUrl}
                    uploading={uploadingSide === 'back'}
                    onFileChange={(e) => void handleDesignUpload(e, 'back')}
                    onClear={() => setBackImageUrl(null)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-foreground/55">
                    {selectedBusiness ? t('printNote', { business: selectedBusiness.name }) : ''}
                  </p>
                  <Button
                    type="submit"
                    disabled={generateAction.busy || uploadingSide !== null || !businessId}
                  >
                    {generateAction.busy ? <Spinner /> : null}
                    {t('generateButton')}
                  </Button>
                </div>
              </form>
            </section>
          </div>

          {/* Step 3: Print (One by One & All), Edit & Delete */}
          <section className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground/85">{t('cardsListTitle')}</h2>
                <p className="text-xs text-foreground/50">{t('cardsListSubtitle')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                  {cards.length}
                </span>
                {cards.length > 0 ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void openAllCardsPrintWindow(
                          cards,
                          t('printDocumentTitle', { count: cards.length }),
                          cardPrintLabels,
                        )
                      }
                    >
                      {t('printAll')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        deleteAction.reset();
                        setDeleteTarget('ALL');
                      }}
                    >
                      {t('deleteAll')}
                    </Button>
                  </>
                ) : null}
              </div>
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
                      businessLogoUrl={card.businessLogoUrl ?? selectedBusiness?.logoUrl ?? null}
                      cardCode={card.cardCode}
                      qrToken={card.qrToken}
                      designTemplate={card.designTemplate}
                      frontImageUrl={card.frontImageUrl}
                      backImageUrl={card.backImageUrl}
                      printLabel={t('printOne')}
                      frontLabel={t('frontSide')}
                      backLabel={t('backSide')}
                      onPrint={(qrDataUrl) =>
                        openSingleCardPrintWindow(
                          {
                            businessName: card.businessName,
                            businessLogoUrl: card.businessLogoUrl ?? selectedBusiness?.logoUrl ?? null,
                            cardCode: card.cardCode,
                            qrToken: card.qrToken,
                            designTemplate: card.designTemplate,
                            frontImageUrl: card.frontImageUrl,
                            backImageUrl: card.backImageUrl,
                            qrDataUrl,
                          },
                          cardPrintLabels,
                        )
                      }
                    />
                    <div className="flex items-center justify-between px-1 text-xs">
                      <StatusBadge status={card.status} />
                      <span className="truncate text-foreground/60">
                        {card.customerName
                          ? `${card.customerName} (${card.customerPhone ?? ''})`
                          : t('unassigned')}
                      </span>
                    </div>
                    <div className="px-1 text-[11px] font-medium text-brand/80">
                      {t('cardRuleSummary', { etb: card.etbPerCoin, multiplier: card.bonusMultiplier })}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Button size="sm" variant="secondary" onClick={() => openEdit(card)}>
                        {t('editOne')}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          deleteAction.reset();
                          setDeleteTarget(card);
                        }}
                      >
                        {t('deleteOne')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Edit single card drawer */}
      <Drawer
        open={editingCard !== null}
        title={editingCard ? `${t('editCardTitle')} (${editingCard.cardCode})` : ''}
        onClose={() => setEditingCard(null)}
      >
        {editingCard ? (
          <form onSubmit={onSaveEdit} className="flex flex-col gap-4">
            {editAction.error ? <Alert tone="error">{editAction.error}</Alert> : null}

            <Field label={t('designLabel')} htmlFor="edit-template">
              <Select
                id="edit-template"
                value={editTemplate}
                onChange={(e) => setEditTemplate(e.target.value as CardDesignTemplate)}
              >
                <option value="navy-gold">{t('designs.navy-gold')}</option>
                <option value="emerald-gold">{t('designs.emerald-gold')}</option>
                <option value="obsidian-gold">{t('designs.obsidian-gold')}</option>
              </Select>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('etbPerCoinLabel')} htmlFor="edit-etb-per-coin">
                <Input
                  id="edit-etb-per-coin"
                  inputMode="decimal"
                  value={editEtbPerCoin}
                  onChange={(e) => setEditEtbPerCoin(e.target.value)}
                  required
                />
              </Field>
              <Field label={t('bonusMultiplierLabel')} htmlFor="edit-multiplier">
                <Input
                  id="edit-multiplier"
                  inputMode="decimal"
                  value={editBonusMultiplier}
                  onChange={(e) => setEditBonusMultiplier(e.target.value)}
                  required
                />
              </Field>
            </div>

            <Field label={tCommon('status')} htmlFor="edit-status">
              <Select
                id="edit-status"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as PhysicalCardStatus)}
              >
                <option value="GENERATED">{tCommon('statuses.GENERATED')}</option>
                <option value="ACTIVE">{tCommon('statuses.ACTIVE')}</option>
                <option value="DISABLED">{tCommon('statuses.DISABLED')}</option>
              </Select>
            </Field>

            <DesignUploadBox
              label={t('frontDesignLabel')}
              uploadText={t('uploadDesign')}
              clearText={t('clearDesign')}
              imageUrl={editFrontUrl}
              uploading={uploadingSide === 'front'}
              onFileChange={(e) => void handleDesignUpload(e, 'front', true)}
              onClear={() => setEditFrontUrl(null)}
            />

            <DesignUploadBox
              label={t('backDesignLabel')}
              uploadText={t('uploadDesign')}
              clearText={t('clearDesign')}
              imageUrl={editBackUrl}
              uploading={uploadingSide === 'back'}
              onFileChange={(e) => void handleDesignUpload(e, 'back', true)}
              onClear={() => setEditBackUrl(null)}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditingCard(null)}>
                {tCommon('cancel')}
              </Button>
              <Button type="submit" disabled={editAction.busy || uploadingSide !== null}>
                {editAction.busy ? <Spinner /> : null}
                {tCommon('save')}
              </Button>
            </div>
          </form>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget === 'ALL' ? t('deleteAllTitle') : t('deleteOneTitle')}
        description={
          deleteTarget === 'ALL'
            ? t('deleteAllBody')
            : deleteTarget
              ? t('deleteOneBody', { code: deleteTarget.cardCode })
              : ''
        }
        confirmLabel={deleteTarget === 'ALL' ? t('deleteAll') : t('deleteOne')}
        tone="danger"
        busy={deleteAction.busy}
        error={deleteAction.error}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void onConfirmDelete()}
      />

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}

/** Read-only label/value pair in the coin rule summary. */
function RuleItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-medium text-foreground/55">{label}</dt>
      <dd className="text-sm font-semibold text-foreground/85">{value}</dd>
    </div>
  );
}

function DesignUploadBox({
  label,
  uploadText,
  clearText,
  imageUrl,
  uploading,
  onFileChange,
  onClear,
}: {
  label: string;
  uploadText: string;
  clearText: string;
  imageUrl: string | null;
  uploading: boolean;
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onClear: () => void;
}) {
  const preview = resolveCardImageUrl(imageUrl);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-brand/15 bg-brand-soft/25 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground/80">{label}</span>
        {preview ? (
          <button
            type="button"
            onClick={onClear}
            className="text-[11px] font-semibold text-red-600 hover:underline"
          >
            {clearText}
          </button>
        ) : null}
      </div>
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview}
          alt={label}
          className="aspect-[1.586/1] w-full rounded-lg object-cover ring-1 ring-brand/10"
        />
      ) : null}
      <label className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-brand/20 bg-white px-3 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand-soft">
        {uploading ? <Spinner /> : uploadText}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={onFileChange}
          disabled={uploading}
        />
      </label>
    </div>
  );
}
