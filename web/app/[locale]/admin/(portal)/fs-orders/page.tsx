'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  createAdminFsOrder,
  getAdminFsOrderDetail,
  importAdminFsOrders,
  listAdminFsOrders,
  listBusinesses,
  updateAdminFsOrder,
  type AdminFsOrderDetail,
  type AdminFsOrderRow,
} from '@/lib/api/admin';
import type { Business } from '@/lib/api/types';
import { useApi } from '@/lib/hooks/use-api';
import { formatDateTime } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { Alert, Button, Field, Input, Select, Textarea } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

export default function AdminFsOrdersPage() {
  return (
    <RequireAuth>
      <FsOrdersView />
    </RequireAuth>
  );
}

function FsOrdersView() {
  const t = useTranslations('admin.fsOrders');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [businessFilter, setBusinessFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [selected, setSelected] = useState<AdminFsOrderDetail | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const orders = useApi(
    () =>
      listAdminFsOrders({
        search: search || undefined,
        businessId: businessFilter || undefined,
        active: activeFilter === '' ? undefined : activeFilter === 'true',
        limit: 200,
      }),
    `${search}|${businessFilter}|${activeFilter}`,
  );
  const businessesState = useApi(() => listBusinesses({ limit: 100 }), 'fs-orders-businesses');
  const businesses: Business[] = businessesState.data?.data ?? [];
  const rows: AdminFsOrderRow[] | null = orders.data?.data ?? null;
  const loading = orders.loading;
  const error = orders.error;
  const reload = orders.reload;

  const openDetail = async (order: AdminFsOrderRow) => {
    setDrawerOpen(true);
    setActionError(null);
    try {
      setSelected(await getAdminFsOrderDetail(order.id));
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : t('actionError'));
      setDrawerOpen(false);
    }
  };

  const toggleOrder = async (order: AdminFsOrderRow) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await updateAdminFsOrder(order.id, { active: !order.active });
      setMessage(t('updated'));
      reload();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<AdminFsOrderRow>[] = [
    {
      key: 'fsNo',
      header: t('fsNo'),
      render: (row) => <span className="font-mono text-xs font-semibold">{row.fsNo}</span>,
    },
    {
      key: 'business',
      header: t('business'),
      render: (row) => <span className="text-xs">{row.businessName}</span>,
    },
    {
      key: 'guest',
      header: t('guest'),
      render: (row) => (
        <div className="text-xs">
          <div>{row.guestName ?? row.customerName ?? '—'}</div>
          <div className="text-foreground/45">{row.customerPhone ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'orderInfo',
      header: t('orderInfo'),
      render: (row) => <span className="text-xs">{row.orderInfo ?? '—'}</span>,
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge status={row.orderStatus} />
          <Badge tone={row.active ? 'success' : 'warning'}>
            {row.active ? t('active') : t('inactive')}
          </Badge>
        </div>
      ),
    },
    {
      key: 'payment',
      header: t('linkedPayment'),
      render: (row) =>
        row.linkedPayment ? (
          <div className="text-xs">
            <div className="font-mono">{row.linkedPayment.transactionRef ?? row.linkedPayment.id}</div>
            <div className="text-foreground/45">
              {row.linkedPayment.status} · {row.linkedPayment.rewardStatus}
            </div>
          </div>
        ) : (
          <span className="text-xs text-foreground/45">—</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (row) => (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            void toggleOrder(row);
          }}
        >
          {row.active ? t('deactivate') : t('activate')}
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {message ? (
        <Alert tone="success" className="mb-4">
          {message}
        </Alert>
      ) : null}
      {actionError ? (
        <Alert tone="error" className="mb-4">
          {actionError}
        </Alert>
      ) : null}

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
        <Field label={t('search')} htmlFor="fs-search" className="min-w-56 flex-1">
          <Input
            id="fs-search"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <Field label={t('business')} htmlFor="fs-business" className="w-56">
          <Select
            id="fs-business"
            value={businessFilter}
            onChange={(event) => setBusinessFilter(event.target.value)}
          >
            <option value="">—</option>
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('active')} htmlFor="fs-active" className="w-36">
          <Select
            id="fs-active"
            value={activeFilter}
            onChange={(event) => setActiveFilter(event.target.value)}
          >
            <option value="">—</option>
            <option value="true">{t('active')}</option>
            <option value="false">{t('inactive')}</option>
          </Select>
        </Field>
        <Button
          variant="secondary"
          onClick={() => {
            setSearch(searchDraft.trim());
          }}
        >
          {t('apply')}
        </Button>
        <Button onClick={() => setShowAdd(true)}>{t('add')}</Button>
        <Button variant="secondary" onClick={() => setShowImport(true)}>
          {t('import')}
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={loading}
        error={error}
        onRetry={reload}
        onRowClick={(row) => void openDetail(row)}
        emptyMessage={t('none')}
      />

      {showAdd ? (
        <AddFsOrderDialog
          businesses={businesses}
          defaultBusinessId={businessFilter}
          onClose={() => setShowAdd(false)}
          onCreated={async () => {
            setShowAdd(false);
            setMessage(t('created'));
            reload();
          }}
        />
      ) : null}

      {showImport ? (
        <ImportFsOrdersDialog
          businesses={businesses}
          defaultBusinessId={businessFilter}
          onClose={() => setShowImport(false)}
          onImported={async () => {
            setShowImport(false);
            setMessage(t('imported'));
            reload();
          }}
        />
      ) : null}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selected?.fsNo ?? t('detail')}
        subtitle={selected?.businessName}
      >
        {selected ? (
          <div className="space-y-5">
            <dl>
              <DetailRow label={t('fsNo')}>{selected.fsNo}</DetailRow>
              <DetailRow label={t('business')}>{selected.businessName}</DetailRow>
              <DetailRow label={t('guest')}>
                {selected.guestName ?? selected.customerName ?? '—'}
              </DetailRow>
              <DetailRow label={t('customer')}>
                {selected.customerName ?? '—'}
                {selected.customerPhone ? ` · ${selected.customerPhone}` : ''}
              </DetailRow>
              <DetailRow label={t('orderInfo')}>{selected.orderInfo ?? '—'}</DetailRow>
              <DetailRow label={t('status')}>
                {selected.orderStatus} · {selected.active ? t('active') : t('inactive')}
              </DetailRow>
              <DetailRow label={t('externalSource')}>{selected.externalSource}</DetailRow>
              <DetailRow label={t('externalReference')}>
                {selected.externalReference ?? '—'}
              </DetailRow>
              <DetailRow label={t('linkedPayment')}>
                {selected.linkedPayment ? (
                  <span>
                    {selected.linkedPayment.transactionRef ?? selected.linkedPayment.id} ·{' '}
                    {selected.linkedPayment.status} · {selected.linkedPayment.rewardStatus} ·{' '}
                    {selected.linkedPayment.coinsAwarded} coins
                  </span>
                ) : (
                  t('noLinkedPayment')
                )}
              </DetailRow>
            </dl>
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t('auditHistory')}</h3>
              {selected.audit.length === 0 ? (
                <p className="text-xs text-foreground/50">{t('noAudit')}</p>
              ) : (
                <div className="space-y-2">
                  {selected.audit.map((entry) => (
                    <div key={entry.id} className="rounded-lg border border-brand/10 p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{entry.action}</span>
                        <span className="text-foreground/45">
                          {formatDateTime(entry.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          <p className="text-sm text-foreground/50">Loading...</p>
        )}
      </Drawer>
    </div>
  );
}

function AddFsOrderDialog({
  businesses,
  defaultBusinessId,
  onClose,
  onCreated,
}: {
  businesses: Business[];
  defaultBusinessId: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const t = useTranslations('admin.fsOrders');
  const [businessId, setBusinessId] = useState(defaultBusinessId);
  const [fsNo, setFsNo] = useState('');
  const [guestName, setGuestName] = useState('');
  const [orderInfo, setOrderInfo] = useState('');
  const [orderStatus, setOrderStatus] = useState('OPEN');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!businessId) {
      setError(t('selectBusiness'));
      return;
    }
    if (!fsNo.trim()) {
      setError(t('fsNo'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createAdminFsOrder({
        businessId,
        fsNo: fsNo.trim(),
        guestName: guestName.trim() || undefined,
        orderInfo: orderInfo.trim() || undefined,
        orderStatus,
      });
      await onCreated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open onClose={onClose} title={t('addTitle')}>
      <div className="space-y-4">
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Field label={t('business')} htmlFor="add-fs-business">
          <Select
            id="add-fs-business"
            value={businessId}
            onChange={(event) => setBusinessId(event.target.value)}
          >
            <option value="">{t('selectBusiness')}</option>
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fsNo')} htmlFor="add-fs-no">
          <Input id="add-fs-no" value={fsNo} onChange={(event) => setFsNo(event.target.value)} />
        </Field>
        <Field label={t('guest')} htmlFor="add-fs-guest">
          <Input
            id="add-fs-guest"
            value={guestName}
            onChange={(event) => setGuestName(event.target.value)}
          />
        </Field>
        <Field label={t('orderInfo')} htmlFor="add-fs-info">
          <Input
            id="add-fs-info"
            value={orderInfo}
            onChange={(event) => setOrderInfo(event.target.value)}
          />
        </Field>
        <Field label={t('status')} htmlFor="add-fs-status">
          <Select
            id="add-fs-status"
            value={orderStatus}
            onChange={(event) => setOrderStatus(event.target.value)}
          >
            <option value="OPEN">OPEN</option>
            <option value="CONFIRMED">CONFIRMED</option>
            <option value="CLOSED">CLOSED</option>
            <option value="CANCELLED">CANCELLED</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('close')}
          </Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {t('create')}
          </Button>
        </div>
      </div>
    </Drawer>
  );
}

function ImportFsOrdersDialog({
  businesses,
  defaultBusinessId,
  onClose,
  onImported,
}: {
  businesses: Business[];
  defaultBusinessId: string;
  onClose: () => void;
  onImported: () => Promise<void>;
}) {
  const t = useTranslations('admin.fsOrders');
  const [businessId, setBusinessId] = useState(defaultBusinessId);
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!businessId) {
      setError(t('selectBusiness'));
      return;
    }
    const orders = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/[,\t]/).map((part) => part.trim());
        return {
          fsNo: parts[0] ?? '',
          guestName: parts[1] || undefined,
          orderInfo: parts.slice(2).filter(Boolean).join(' / ') || undefined,
          orderStatus: 'OPEN',
          externalSource: 'MANUAL_IMPORT',
        };
      })
      .filter((order) => order.fsNo.length > 0);
    if (orders.length === 0) {
      setError(t('addTitle'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await importAdminFsOrders({ businessId, orders });
      await onImported();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open onClose={onClose} title={t('import')}>
      <div className="space-y-4">
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Field label={t('business')} htmlFor="import-fs-business">
          <Select
            id="import-fs-business"
            value={businessId}
            onChange={(event) => setBusinessId(event.target.value)}
          >
            <option value="">{t('selectBusiness')}</option>
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('import')} hint={t('importHint')} htmlFor="import-fs-raw">
          <Textarea
            id="import-fs-raw"
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
            placeholder="FS-2027-0001, Guest Name, Room 204"
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('close')}
          </Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {t('import')}
          </Button>
        </div>
      </div>
    </Drawer>
  );
}
