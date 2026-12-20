'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  createService,
  deleteService,
  listCoinRules,
  listServices,
  updateService,
  uploadServiceImage,
  type Service,
} from '@/lib/api/owner';
import { API_URL } from '@/lib/api/client';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, useApi, usePaged } from '@/lib/hooks/use-api';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <ServicesPage />
    </RequireAuth>
  );
}

function ServicesPage() {
  const t = useTranslations('owner.services');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');

  const paged = usePaged(
    (cursor) => listServices(businessId, { search: search || undefined, cursor, limit: 10 }),
    `${businessId}|${search}`,
  );
  const rules = useApi(() => listCoinRules(businessId), businessId);
  const etbPerCoin = rules.data?.[0]?.etbPerCoin ?? null;

  const [editing, setEditing] = useState<Service | 'new' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Service | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();

  async function remove(): Promise<void> {
    if (!deleteTarget) return;
    const ok = await action.run(async () => {
      await deleteService(businessId, deleteTarget.id);
    });
    if (ok) {
      setToast(t('deleted'));
      setDeleteTarget(null);
      paged.reload();
    }
  }

  const columns: Column<Service>[] = [
    {
      key: 'name',
      header: t('name'),
      render: (service) => (
        <div className="flex items-center gap-3">
          {service.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user-uploaded file served by the API
            <img
              src={`${API_URL}${service.imageUrl}`}
              alt=""
              className="size-9 rounded-lg object-cover ring-1 ring-brand/10"
            />
          ) : (
            <span className="grid size-9 place-items-center rounded-lg bg-brand-soft text-xs font-bold text-brand">
              {service.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground/90">{service.name}</p>
            <p className="truncate text-xs text-foreground/45">{service.description ?? '—'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'price',
      header: t('price'),
      render: (service) => (
        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-500/20 ring-inset">
          {service.priceCoins}
        </span>
      ),
    },
    {
      key: 'stock',
      header: t('stock'),
      render: (service) =>
        service.stock === null ? (
          <span className="text-xs text-foreground/45">{t('unlimitedStock')}</span>
        ) : service.stock === 0 ? (
          <span className="text-xs font-medium text-red-600">{t('noStock')}</span>
        ) : (
          <span className="text-xs">{service.stock}</span>
        ),
      className: 'hidden sm:table-cell',
    },
    {
      key: 'status',
      header: t('status'),
      render: (service) => <StatusBadge status={service.status} />,
      className: 'hidden md:table-cell',
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (service) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button size="sm" variant="secondary" onClick={() => setEditing(service)}>
            {t('edit')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50 hover:text-red-700"
            onClick={() => {
              action.reset();
              setDeleteTarget(service);
            }}
          >
            {t('delete')}
          </Button>
        </div>
      ),
      className: 'w-56',
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <Button onClick={() => { action.reset(); setEditing('new'); }}>{t('create')}</Button>
        }
      />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(searchDraft.trim());
        }}
        className="mb-4 flex flex-wrap items-center gap-2"
      >
        <Input
          value={searchDraft}
          onChange={(event) => setSearchDraft(event.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={tCommon('search')}
          className="max-w-xs"
        />
        <Button type="submit" variant="secondary">
          {tCommon('search')}
        </Button>
      </form>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(service) => service.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        emptyMessage={
          <span>
            <span className="block font-semibold text-foreground/70">{t('empty')}</span>
            <span className="mt-1 block">{t('emptyBody')}</span>
          </span>
        }
        onRowClick={(service) => setEditing(service)}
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
        open={editing !== null}
        title={editing === 'new' || editing === null ? t('createTitle') : t('editTitle')}
        onClose={() => setEditing(null)}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="service-form">
              {t('save')}
            </Button>
          </div>
        }
      >
        <ServiceForm
          key={editing === 'new' || editing === null ? 'new' : editing.id}
          service={editing === 'new' ? null : editing}
          etbPerCoin={etbPerCoin}
          onSaved={(message) => {
            setToast(message);
            setEditing(null);
            paged.reload();
          }}
        />
      </Drawer>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('deleteTitle')}
        description={t('deleteBody')}
        confirmLabel={t('delete')}
        tone="danger"
        busy={action.busy}
        error={action.error}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void remove()}
      />

      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  );
}

function ServiceForm({
  service,
  etbPerCoin,
  onSaved,
}: {
  service: Service | null;
  etbPerCoin: string | null;
  onSaved: (message: string) => void;
}) {
  const t = useTranslations('owner.services');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();
  const action = useAction();

  const [form, setForm] = useState({
    name: service?.name ?? '',
    description: service?.description ?? '',
    priceCoins: String(service?.priceCoins ?? ''),
    stock: service?.stock === null || service?.stock === undefined ? '' : String(service.stock),
    status: service?.status ?? 'ACTIVE',
  });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [helperEtb, setHelperEtb] = useState('');
  const [helperReturnPct, setHelperReturnPct] = useState('10');

  const rate = etbPerCoin ? Number(etbPerCoin) : null;
  const serviceEtbNum = Number(helperEtb);
  const returnPctNum = Number(helperReturnPct);
  const suggestedCoins =
    rate && rate > 0 && Number.isFinite(serviceEtbNum) && serviceEtbNum > 0 && Number.isFinite(returnPctNum) && returnPctNum > 0
      ? Math.max(1, Math.ceil(serviceEtbNum / ((returnPctNum / 100) * rate)))
      : null;
  const currentPriceNum = Number(form.priceCoins);
  const refReturnPct =
    rate && rate > 0 && Number.isFinite(serviceEtbNum) && serviceEtbNum > 0 && Number.isFinite(currentPriceNum) && currentPriceNum > 0
      ? ((serviceEtbNum / (currentPriceNum * rate)) * 100).toFixed(1)
      : null;

  const errors = {
    name: form.name.trim().length < 2 ? tCommon('empty') : null,
    priceCoins: /^\d+$/.test(form.priceCoins) && Number(form.priceCoins) >= 1 ? null : t('priceHint'),
    stock: form.stock === '' || /^\d+$/.test(form.stock) ? null : t('stockHint'),
  };
  const valid = errors.name === null && errors.priceCoins === null && errors.stock === null;

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!valid) return;

    const ok = await action.run(async () => {
      const payload = {
        name: form.name.trim(),
        ...(form.description ? { description: form.description } : {}),
        priceCoins: Number(form.priceCoins),
        stock: form.stock === '' ? null : Number(form.stock),
        status: form.status as Service['status'],
      };

      if (service) await updateService(businessId, service.id, payload);
      else await createService(businessId, payload);
    });

    if (ok) onSaved(service ? t('updated') : t('created'));
  }

  async function onUpload(file: File | undefined): Promise<void> {
    if (!file || !service) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadServiceImage(businessId, service.id, file);
      onSaved(t('uploaded'));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    } finally {
      setUploading(false);
    }
  }

  return (
    <form id="service-form" onSubmit={onSubmit} className="flex flex-col gap-4">
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}

      <Field label={t('name')} error={errors.name} htmlFor="service-name">
        <Input
          id="service-name"
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
          required
        />
      </Field>

      <Field label={t('description')} htmlFor="service-description">
        <Textarea
          id="service-description"
          value={form.description}
          placeholder={t('descriptionPlaceholder')}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('price')} hint={t('priceHint')} error={errors.priceCoins} htmlFor="service-price">
          <Input
            id="service-price"
            inputMode="numeric"
            value={form.priceCoins}
            onChange={(event) => setForm({ ...form, priceCoins: event.target.value })}
          />
        </Field>
        <Field label={t('stock')} hint={t('stockHint')} error={errors.stock} htmlFor="service-stock">
          <Input
            id="service-stock"
            inputMode="numeric"
            value={form.stock}
            onChange={(event) => setForm({ ...form, stock: event.target.value })}
          />
        </Field>
      </div>

      <div className="rounded-xl border border-brand/10 bg-brand-soft/30 p-3">
        <p className="text-xs font-semibold tracking-wider text-foreground/60 uppercase">
          {t('priceHelperTitle')}
        </p>
        {rate && rate > 0 ? (
          <div className="mt-2 flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <Field label={t('priceHelperEtb')} htmlFor="helper-etb">
                <Input
                  id="helper-etb"
                  inputMode="decimal"
                  placeholder="30"
                  value={helperEtb}
                  onChange={(event) => setHelperEtb(event.target.value)}
                />
              </Field>
              <Field label={t('priceHelperReturn')} htmlFor="helper-return">
                <Input
                  id="helper-return"
                  inputMode="decimal"
                  placeholder="10"
                  value={helperReturnPct}
                  onChange={(event) => setHelperReturnPct(event.target.value)}
                />
              </Field>
            </div>
            {suggestedCoins !== null ? (
              <div className="flex items-center justify-between gap-2 text-xs text-foreground/75">
                <span>{t('priceHelperSuggested', { coins: suggestedCoins })}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setForm({ ...form, priceCoins: String(suggestedCoins) })}
                >
                  {t('priceHelperUse', { coins: suggestedCoins })}
                </Button>
              </div>
            ) : null}
            {refReturnPct !== null ? (
              <p className="text-xs text-foreground/55">
                {t('priceHelperRefReturn', { coins: currentPriceNum, pct: refReturnPct })}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="mt-1 text-xs text-foreground/50">{t('priceHelperNoRule')}</p>
        )}
      </div>

      <Field label={t('status')} htmlFor="service-status">
        <Select
          id="service-status"
          value={form.status}
          onChange={(event) => setForm({ ...form, status: event.target.value as Service['status'] })}
        >
          <option value="ACTIVE">{t('statusActive')}</option>
          <option value="INACTIVE">{t('statusInactive')}</option>
        </Select>
      </Field>

      {service ? (
        <div className="rounded-xl border border-brand/10 bg-brand-soft/30 p-3">
          <p className="text-xs font-semibold tracking-wider text-foreground/50 uppercase">
            {t('image')}
          </p>
          {service.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user-uploaded file served by the API
            <img
              src={`${API_URL}${service.imageUrl}`}
              alt=""
              className="mt-2 h-28 w-full rounded-lg object-cover ring-1 ring-brand/10"
            />
          ) : null}
          <label className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-brand/25 bg-white px-3 py-2 text-xs font-medium text-brand hover:bg-brand-soft">
            {uploading ? <Spinner /> : null}
            {uploading ? t('uploading') : t('upload')}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => void onUpload(event.target.files?.[0])}
            />
          </label>
          <p className="mt-1 text-[11px] text-foreground/45">{t('imageHint')}</p>
          {uploadError ? <p className="mt-1 text-xs text-red-600">{uploadError}</p> : null}
        </div>
      ) : null}
    </form>
  );
}
