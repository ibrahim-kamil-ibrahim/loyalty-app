'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { listAuditLogs } from '@/lib/api/admin';
import type { AuditLog } from '@/lib/api/types';
import { usePaged } from '@/lib/hooks/use-api';
import { formatDateTime } from '@/lib/utils';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer, JsonBlock } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { Button, Input } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function Page() {
  return (
    <RequireAuth>
      <AuditLogPage />
    </RequireAuth>
  );
}

function AuditLogPage() {
  const t = useTranslations('admin.audit');
  const tCommon = useTranslations('common');

  const [actionDraft, setActionDraft] = useState('');
  const [entityDraft, setEntityDraft] = useState('');
  const [filters, setFilters] = useState({ action: '', entity: '' });

  const paged = usePaged(
    (cursor) =>
      listAuditLogs({
        action: filters.action || undefined,
        entity: filters.entity || undefined,
        cursor,
        limit: 15,
      }),
    `${filters.action}|${filters.entity}`,
  );

  const [selected, setSelected] = useState<AuditLog | null>(null);

  function onFilter(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setFilters({ action: actionDraft.trim(), entity: entityDraft.trim() });
  }

  const columns: Column<AuditLog>[] = [
    {
      key: 'action',
      header: t('action'),
      render: (log) => <code className="text-xs font-semibold text-brand">{log.action}</code>,
    },
    {
      key: 'entity',
      header: t('entity'),
      render: (log) => (
        <span className="text-sm">
          {log.entity}
          {log.entityId ? (
            <span className="text-foreground/35"> · {log.entityId.slice(0, 8)}…</span>
          ) : null}
        </span>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'actor',
      header: t('actor'),
      render: (log) =>
        log.actorId ? (
          <code className="text-xs text-foreground/60">{log.actorId.slice(0, 8)}…</code>
        ) : (
          <span className="text-xs text-foreground/40">{t('system')}</span>
        ),
      className: 'hidden sm:table-cell',
    },
    {
      key: 'created',
      header: t('createdAt'),
      render: (log) => (
        <span className="text-xs text-foreground/50">{formatDateTime(log.createdAt)}</span>
      ),
    },
  ];

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <form onSubmit={onFilter} className="mb-4 flex flex-wrap items-end gap-2">
        <Input
          value={actionDraft}
          onChange={(event) => setActionDraft(event.target.value)}
          placeholder={t('filterAction')}
          aria-label={t('filterAction')}
          className="max-w-56"
        />
        <Input
          value={entityDraft}
          onChange={(event) => setEntityDraft(event.target.value)}
          placeholder={t('filterEntity')}
          aria-label={t('filterEntity')}
          className="max-w-56"
        />
        <Button type="submit" variant="secondary">
          {tCommon('search')}
        </Button>
        <span className="text-xs text-foreground/40">{t('filterHint')}</span>
      </form>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(log) => log.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        onRowClick={setSelected}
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
        title={selected?.action ?? ''}
        subtitle={t('detail')}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="flex flex-col gap-4">
            <dl>
              <DetailRow label={tCommon('id')}>
                <code className="text-xs">{selected.id}</code>
              </DetailRow>
              <DetailRow label={t('entity')}>
                {selected.entity} · <code className="text-xs">{selected.entityId ?? '—'}</code>
              </DetailRow>
              <DetailRow label={t('actor')}>
                {selected.actorId ? (
                  <code className="text-xs">{selected.actorId}</code>
                ) : (
                  t('system')
                )}
              </DetailRow>
              <DetailRow label={t('createdAt')}>{formatDateTime(selected.createdAt)}</DetailRow>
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
    </div>
  );
}
