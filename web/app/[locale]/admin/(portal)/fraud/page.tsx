'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { listFraudFlags, resolveFraudFlag } from '@/lib/api/admin';
import type { FraudFlag } from '@/lib/api/types';
import { useAction, usePaged } from '@/lib/hooks/use-api';
import { formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/admin/badge';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer, JsonBlock } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Alert, Button, Select, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

type ResolutionFilter = 'open' | 'resolved' | 'all';

export default function Page() {
  return (
    <RequireAuth>
      <FraudMonitorPage />
    </RequireAuth>
  );
}

function FraudMonitorPage() {
  const t = useTranslations('admin.fraud');
  const tCommon = useTranslations('common');

  const [filter, setFilter] = useState<ResolutionFilter>('open');
  const [type, setType] = useState('');

  const paged = usePaged(
    (cursor) =>
      listFraudFlags({
        resolved: filter === 'all' ? undefined : filter === 'resolved',
        type: type ? (type as FraudFlag['type']) : undefined,
        cursor,
        limit: 10,
      }),
    `${filter}|${type}`,
  );

  const [selected, setSelected] = useState<FraudFlag | null>(null);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  const typeLabel = (flagType: FraudFlag['type']) =>
    flagType === 'EARN_VELOCITY' ? t('velocity') : t('highAmount');

  async function runResolve(): Promise<void> {
    if (!selected) return;
    const ok = await action.run(async () => {
      await resolveFraudFlag(selected.id, note.trim() || undefined);
    });
    if (!ok) return;

    setNotice(t('resolvedSuccess'));
    setResolveOpen(false);
    setSelected(null);
    setNote('');
    paged.reload();
  }

  const columns: Column<FraudFlag>[] = [
    {
      key: 'type',
      header: t('type'),
      render: (flag) => <Badge tone="warning">{typeLabel(flag.type)}</Badge>,
    },
    {
      key: 'customer',
      header: t('customer'),
      render: (flag) => <code className="text-xs text-foreground/60">{flag.customerId.slice(0, 8)}…</code>,
      className: 'hidden md:table-cell',
    },
    {
      key: 'created',
      header: t('created'),
      render: (flag) => (
        <span className="text-xs text-foreground/50">{formatDateTime(flag.createdAt)}</span>
      ),
    },
    {
      key: 'resolved',
      header: t('resolved'),
      render: (flag) =>
        flag.resolvedAt ? (
          <Badge tone="success">{t('resolved')}</Badge>
        ) : (
          <Badge tone="danger">{t('open')}</Badge>
        ),
    },
  ];

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {notice ? (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-2">
        <Select
          value={filter}
          onChange={(event) => setFilter(event.target.value as ResolutionFilter)}
          aria-label={t('resolved')}
          className="w-48"
        >
          <option value="open">{t('filterOpen')}</option>
          <option value="resolved">{t('filterResolved')}</option>
          <option value="all">{t('filterAll')}</option>
        </Select>
        <Select
          value={type}
          onChange={(event) => setType(event.target.value)}
          aria-label={t('typeFilter')}
          className="w-48"
        >
          <option value="">{tCommon('all')}</option>
          <option value="EARN_VELOCITY">{t('velocity')}</option>
          <option value="HIGH_EARN_AMOUNT">{t('highAmount')}</option>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(flag) => flag.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        onRowClick={setSelected}
        emptyMessage={t('empty')}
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
        open={selected !== null}
        title={selected ? typeLabel(selected.type) : ''}
        subtitle={selected ? formatDateTime(selected.createdAt) : undefined}
        onClose={() => setSelected(null)}
        footer={
          selected && !selected.resolvedAt ? (
            <div className="flex justify-end">
              <Button onClick={() => { action.reset(); setResolveOpen(true); }}>
                {t('resolve')}
              </Button>
            </div>
          ) : null
        }
      >
        {selected ? (
          <div className="flex flex-col gap-4">
            <dl>
              <DetailRow label={tCommon('id')}>
                <code className="text-xs">{selected.id}</code>
              </DetailRow>
              <DetailRow label={t('customer')}>
                <code className="text-xs">{selected.customerId}</code>
              </DetailRow>
              <DetailRow label={t('staff')}>
                <code className="text-xs">{selected.staffId ?? '—'}</code>
              </DetailRow>
              <DetailRow label={t('transaction')}>
                <code className="text-xs">{selected.transactionId ?? '—'}</code>
              </DetailRow>
              <DetailRow label={t('resolvedAt')}>
                {selected.resolvedAt ? formatDateTime(selected.resolvedAt) : t('open')}
              </DetailRow>
              <DetailRow label={t('resolvedBy')}>
                <code className="text-xs">{selected.resolvedBy ?? '—'}</code>
              </DetailRow>
              <DetailRow label={t('resolution')}>{selected.resolution ?? '—'}</DetailRow>
            </dl>

            <div>
              <p className="mb-2 text-xs font-semibold tracking-wider text-foreground/45 uppercase">
                {t('metadata')}
              </p>
              <JsonBlock value={selected.metadata} />
            </div>
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={resolveOpen}
        title={t('resolveTitle')}
        description={t('resolveBody')}
        confirmLabel={t('resolve')}
        tone="primary"
        busy={action.busy}
        error={action.error}
        onCancel={() => setResolveOpen(false)}
        onConfirm={() => void runResolve()}
      >
        <Textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('resolutionPlaceholder')}
          maxLength={500}
          aria-label={t('resolution')}
        />
      </ConfirmDialog>
    </div>
  );
}
