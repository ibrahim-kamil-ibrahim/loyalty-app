'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { getBusiness, updateBusiness } from '@/lib/api/owner';
import type { Business } from '@/lib/api/types';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { PageHeader } from '@/components/admin/page-header';
import { ErrorBlock, LoadingBlock } from '@/components/admin/states';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';
import { BUSINESS_CATEGORIES, normalizeBusinessCategory } from '@/lib/business/categories';

export default function Page() {
  return (
    <RequireAuth>
      <BusinessProfilePage />
    </RequireAuth>
  );
}

function BusinessProfilePage() {
  const t = useTranslations('owner.profile');
  const { businessId } = useBusiness();
  const business = useApi(() => getBusiness(businessId), businessId);

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {business.error ? (
        <ErrorBlock message={business.error} onRetry={business.reload} />
      ) : business.data ? (
        <ProfileForm key={business.data.id} business={business.data} onSaved={business.reload} />
      ) : (
        <LoadingBlock rows={4} />
      )}
    </div>
  );
}

function ProfileForm({ business, onSaved }: { business: Business; onSaved: () => void }) {
  const t = useTranslations('owner.profile');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();
  const action = useAction();
  const [toast, setToast] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: business.name,
    category: normalizeBusinessCategory(business.category),
    city: business.city ?? '',
    address: business.address ?? '',
    description: business.description ?? '',
    logoUrl: business.logoUrl ?? '',
  });

  function set<K extends keyof typeof form>(key: K, value: string): void {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const ok = await action.run(async () => {
      await updateBusiness(businessId, {
        name: form.name,
        ...(form.category ? { category: form.category } : {}),
        ...(form.city ? { city: form.city } : {}),
        ...(form.address ? { address: form.address } : {}),
        ...(form.description ? { description: form.description } : {}),
        ...(form.logoUrl ? { logoUrl: form.logoUrl } : {}),
      });
    });
    if (ok) {
      setToast(t('saved'));
      onSaved();
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
      <form
        onSubmit={onSubmit}
        className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-white p-5 shadow-sm"
      >
        {action.error ? <Alert tone="error">{action.error}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('name')} htmlFor="name">
            <Input
              id="name"
              value={form.name}
              placeholder={t('namePlaceholder')}
              onChange={(event) => set('name', event.target.value)}
              required
            />
          </Field>
          <Field label={t('category')} htmlFor="category">
            <Select
              id="category"
              value={form.category}
              onChange={(event) => set('category', event.target.value)}
              required
            >
              <option value="" disabled>
                {t('categoryPlaceholder')}
              </option>
              {BUSINESS_CATEGORIES.map((category) => (
                <option key={category.key} value={category.key}>
                  {category.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('city')} htmlFor="city">
            <Input
              id="city"
              value={form.city}
              placeholder={t('cityPlaceholder')}
              onChange={(event) => set('city', event.target.value)}
            />
          </Field>
          <Field label={t('address')} htmlFor="address">
            <Input
              id="address"
              value={form.address}
              placeholder={t('addressPlaceholder')}
              onChange={(event) => set('address', event.target.value)}
            />
          </Field>
        </div>

        <Field label={t('description')} htmlFor="description">
          <Textarea
            id="description"
            value={form.description}
            placeholder={t('descriptionPlaceholder')}
            onChange={(event) => set('description', event.target.value)}
          />
        </Field>

        <Field label={t('logoUrl')} hint={t('logoHint')} htmlFor="logoUrl">
          <Input
            id="logoUrl"
            type="url"
            value={form.logoUrl}
            placeholder="https://…"
            onChange={(event) => set('logoUrl', event.target.value)}
          />
        </Field>

        <div className="flex justify-end">
          <Button type="submit" disabled={action.busy || form.name.trim().length < 2}>
            {action.busy ? <Spinner /> : null}
            {action.busy ? tCommon('saving') : t('save')}
          </Button>
        </div>
      </form>

      <aside className="flex flex-col gap-4">
        <section className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-foreground/80">{t('status')}</h2>
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-foreground/50">{t('status')}</dt>
              <dd>
                <StatusBadge status={business.status} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-foreground/50">{t('owner')}</dt>
              <dd className="truncate text-xs text-foreground/70">{business.ownerId}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-foreground/50">{t('created')}</dt>
              <dd className="text-xs text-foreground/70">{formatDate(business.createdAt)}</dd>
            </div>
          </dl>
        </section>
      </aside>

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}
