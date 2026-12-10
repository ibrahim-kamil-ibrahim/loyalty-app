'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  createCampaign,
  deleteCampaign,
  listCampaigns,
  updateCampaign,
  type Campaign,
} from '@/lib/api/owner';
import { useBusiness } from '@/lib/business/business-provider';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDate } from '@/lib/utils';
import { StatusBadge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Toast } from '@/components/admin/toast';
import { Alert, Button, Field, Input, Select, Spinner } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const DECIMAL_4_2 = /^\d{1,2}(\.\d{1,2})?$/;
const toLocalInput = (iso: string): string => iso.slice(0, 16);

export default function Page() {
  return (
    <RequireAuth>
      <CampaignsPage />
    </RequireAuth>
  );
}

function CampaignsPage() {
  const t = useTranslations('owner.campaigns');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();

  const [status, setStatus] = useState('');
  const paged = usePaged(
    (cursor) =>
      listCampaigns(businessId, {
        status: status ? (status as Campaign['status']) : undefined,
        cursor,
        limit: 10,
      }),
    `${businessId}|${status}`,
  );

  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const action = useAction();

  async function remove(): Promise<void> {
    if (!deleteTarget) return;
    const ok = await action.run(async () => {
      await deleteCampaign(businessId, deleteTarget.id);
    });
    if (ok) {
      setToast(t('deleted'));
      setDeleteTarget(null);
      paged.reload();
    }
  }

  const typeLabel = (type: Campaign['type']) =>
    type === 'MULTIPLIER' ? t('typeMultiplier') : t('typeBonus');

  const columns: Column<Campaign>[] = [
    {
      key: 'type',
      header: t('type'),
      render: (campaign) => (
        <div>
          <p className="font-semibold text-foreground/90">{typeLabel(campaign.type)}</p>
          <p className="text-xs text-foreground/45">×{campaign.multiplier}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: t('status'),
      render: (campaign) => <StatusBadge status={campaign.status} />,
    },
    {
      key: 'window',
      header: `${t('startsAt')} → ${t('endsAt')}`,
      render: (campaign) => (
        <span className="text-xs text-foreground/55">
          {formatDate(campaign.startsAt)} → {formatDate(campaign.endsAt)}
        </span>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'actions',
      header: tCommon('actions'),
      render: (campaign) => (
        <div className="flex justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button size="sm" variant="secondary" onClick={() => setEditing(campaign)}>
            {t('edit')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50 hover:text-red-700"
            onClick={() => {
              action.reset();
              setDeleteTarget(campaign);
            }}
          >
            {t('delete')}
          </Button>
        </div>
      ),
      className: 'w-44',
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={<Button onClick={() => { action.reset(); setEditing('new'); }}>{t('create')}</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          aria-label={t('statusFilter')}
          className="w-48"
        >
          <option value="">{tCommon('all')}</option>
          <option value="DRAFT">{t('statusDraft')}</option>
          <option value="ACTIVE">{t('statusActive')}</option>
          <option value="ENDED">{t('statusEnded')}</option>
        </Select>
        <p className="text-xs text-foreground/45">
          {t('activeHint')} {t('draftHint')}
        </p>
      </div>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(campaign) => campaign.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        emptyMessage={
          <span>
            <span className="block font-semibold text-foreground/70">{t('empty')}</span>
            <span className="mt-1 block">{t('emptyBody')}</span>
          </span>
        }
        onRowClick={(campaign) => setEditing(campaign)}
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
        title={editing === 'new' || editing === null ? t('createTitle') : t('edit')}
        onClose={() => setEditing(null)}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {tCommon('cancel')}
            </Button>
            <Button type="submit" form="campaign-form">
              {t('save')}
            </Button>
          </div>
        }
      >
        <CampaignForm
          key={editing === 'new' || editing === null ? 'new' : editing.id}
          campaign={editing === 'new' ? null : editing}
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

function CampaignForm({
  campaign,
  onSaved,
}: {
  campaign: Campaign | null;
  onSaved: (message: string) => void;
}) {
  const t = useTranslations('owner.campaigns');
  const tCommon = useTranslations('common');
  const { businessId } = useBusiness();
  const action = useAction();

  const now = new Date();
  const [form, setForm] = useState({
    type: campaign?.type ?? 'MULTIPLIER',
    multiplier: campaign?.multiplier ?? '1.50',
    startsAt: toLocalInput((campaign?.startsAt ?? now.toISOString())),
    endsAt: toLocalInput(
      campaign?.endsAt ?? new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    ),
    status: campaign?.status ?? 'DRAFT',
  });

  const multiplierError = DECIMAL_4_2.test(form.multiplier) ? null : t('multiplierHint');
  const windowError =
    form.startsAt && form.endsAt && form.endsAt > form.startsAt ? null : t('multiplierHint');
  const valid = multiplierError === null && windowError === null;

  function applyPreset(preset: 'double' | 'birthday'): void {
    if (preset === 'double') {
      setForm((current) => ({ ...current, type: 'MULTIPLIER', multiplier: '2.00' }));
    } else {
      setForm((current) => ({ ...current, type: 'BONUS_COINS', multiplier: '1.00' }));
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!valid) return;

    const payload = {
      type: form.type as Campaign['type'],
      multiplier: form.multiplier,
      startsAt: new Date(form.startsAt).toISOString(),
      endsAt: new Date(form.endsAt).toISOString(),
      status: form.status as Campaign['status'],
    };

    const ok = await action.run(async () => {
      if (campaign) await updateCampaign(businessId, campaign.id, payload);
      else await createCampaign(businessId, payload);
    });

    if (ok) onSaved(campaign ? t('updated') : t('created'));
  }

  return (
    <form id="campaign-form" onSubmit={onSubmit} className="flex flex-col gap-4">
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}

      <div>
        <p className="mb-2 text-xs font-semibold tracking-wider text-foreground/45 uppercase">
          {t('presets')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => applyPreset('double')}>
            ×2 {t('doubleCoins')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => applyPreset('birthday')}>
            {t('birthdayBonus')}
          </Button>
        </div>
      </div>

      <Field label={t('type')} htmlFor="campaign-type">
        <Select
          id="campaign-type"
          value={form.type}
          onChange={(event) =>
            setForm({ ...form, type: event.target.value as Campaign['type'] })
          }
        >
          <option value="MULTIPLIER">{t('typeMultiplier')}</option>
          <option value="BONUS_COINS">{t('typeBonus')}</option>
        </Select>
      </Field>

      {form.type === 'BONUS_COINS' ? <Alert tone="warning">{t('birthdayHint')}</Alert> : null}

      <Field label={t('multiplier')} hint={t('multiplierHint')} error={multiplierError} htmlFor="multiplier">
        <Input
          id="multiplier"
          inputMode="decimal"
          value={form.multiplier}
          onChange={(event) => setForm({ ...form, multiplier: event.target.value })}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('startsAt')} htmlFor="startsAt">
          <Input
            id="startsAt"
            type="datetime-local"
            value={form.startsAt}
            onChange={(event) => setForm({ ...form, startsAt: event.target.value })}
          />
        </Field>
        <Field
          label={t('endsAt')}
          error={windowError}
          htmlFor="endsAt"
        >
          <Input
            id="endsAt"
            type="datetime-local"
            value={form.endsAt}
            onChange={(event) => setForm({ ...form, endsAt: event.target.value })}
          />
        </Field>
      </div>

      <Field label={t('status')} htmlFor="campaign-status">
        <Select
          id="campaign-status"
          value={form.status}
          onChange={(event) =>
            setForm({ ...form, status: event.target.value as Campaign['status'] })
          }
        >
          <option value="DRAFT">{t('statusDraft')}</option>
          <option value="ACTIVE">{t('statusActive')}</option>
          <option value="ENDED">{t('statusEnded')}</option>
        </Select>
      </Field>

      {action.busy ? (
        <p className="flex items-center gap-2 text-xs text-foreground/45">
          <Spinner /> {tCommon('saving')}
        </p>
      ) : null}
    </form>
  );
}
