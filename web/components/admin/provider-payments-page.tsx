'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  getAdminEvidenceBlob,
  getEbirrPaymentDetail,
  getEbirrSummary,
  listEbirrPayments,
  processAdminPaymentEvidence,
  uploadAdminPaymentEvidence,
  type EbirrEvidenceDetail,
  type EbirrEvidenceStatus,
  type EbirrPaymentRow,
  type PaymentMonitoringProvider,
} from '@/lib/api/admin';
import { useApi, usePaged } from '@/lib/hooks/use-api';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/admin/badge';
import { DataTable, type Column } from '@/components/admin/data-table';
import { DetailRow, Drawer } from '@/components/admin/drawer';
import { PageHeader } from '@/components/admin/page-header';
import { PaginationBar } from '@/components/admin/pagination-bar';
import { StatCard } from '@/components/admin/stat-card';
import { Alert, Button, Field, Input, Select } from '@/components/admin/ui';
import { RequireAuth } from '@/components/auth/require-auth';

const TABS = [
  '',
  'AUTO_VERIFIED',
  'AUTO_REWARDED',
  'PENDING',
  'UNMATCHED',
  'DUPLICATE',
  'NO_REWARD',
  'REWARD_FAILED',
  'FAILED',
  'REVERSED',
];

const EVIDENCE_FILTERS: Array<'' | EbirrEvidenceStatus> = [
  '',
  'NOT_PROVIDED',
  'PENDING',
  'MATCHED',
  'MISMATCHED',
  'MANUAL_REVIEW',
  'OCR_FAILED',
];

export function ProviderPaymentsPage({
  providerId = 'ebirr',
}: {
  providerId?: PaymentMonitoringProvider;
}) {
  return (
    <RequireAuth>
      <EbirrPaymentsPage providerId={providerId} />
    </RequireAuth>
  );
}

function EbirrPaymentsPage({
  providerId = 'ebirr',
}: {
  providerId?: PaymentMonitoringProvider;
}) {
  const t = useTranslations('admin.ebirrPayments');
  const isTelebirr = providerId === 'telebirr';
  const pageTitle = isTelebirr ? 'Telebirr Payments' : t('title');
  const pageSubtitle = isTelebirr
    ? 'Automatic Telebirr verification, customer matching and coin reward monitoring.'
    : t('subtitle');
  const emptyMessage = isTelebirr ? 'No Telebirr payments found.' : t('empty');
  const revenueLabel = isTelebirr ? 'Telebirr revenue' : t('revenue');
  const summary = useApi(() => getEbirrSummary(providerId), `${providerId}-summary`);
  const [tab, setTab] = useState('');
  const [evidenceFilter, setEvidenceFilter] = useState<'' | EbirrEvidenceStatus>('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const paged = usePaged(
    (cursor) =>
      listEbirrPayments({
        tab: tab || undefined,
        evidenceStatus: evidenceFilter || undefined,
        search: search || undefined,
        cursor,
        limit: 10,
        providerId,
      }),
    `${providerId}|${tab}|${evidenceFilter}|${search}`,
  );

  const columns: Column<EbirrPaymentRow>[] = [
    {
      key: 'ref',
      header: t('reference'),
      render: (row) => <span className="font-mono text-xs">{row.transactionRef ?? 'ÔÇö'}</span>,
    },
    {
      key: 'amount',
      header: t('amount'),
      render: (row) => <span className="font-semibold">ETB {formatNumber(Number(row.amountEtb))}</span>,
    },
    {
      key: 'customer',
      header: t('customer'),
      render: (row) => (
        <div className="text-xs">
          <div>{row.customerName ?? 'ÔÇö'}</div>
          <div className="text-foreground/45">{row.customerPhone ?? 'ÔÇö'}</div>
        </div>
      ),
      className: 'hidden md:table-cell',
    },
    {
      key: 'business',
      header: t('business'),
      render: (row) => <span className="text-xs">{row.businessName}</span>,
      className: 'hidden lg:table-cell',
    },
    {
      key: 'date',
      header: t('date'),
      render: (row) => <span className="text-xs text-foreground/60">{formatDateTime(row.transactionAt)}</span>,
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => (
        <StatusBadge status={row.status === 'REWARDED' ? 'VERIFIED' : row.status} />
      ),
    },
    {
      key: 'reward',
      header: t('reward'),
      render: (row) => <StatusBadge status={row.rewardStatus} />,
    },
    {
      key: 'evidence',
      header: t('evidence'),
      render: (row) => <StatusBadge status={row.evidenceStatus} />,
    },
    {
      key: 'reason',
      header: t('reason'),
      render: (row) => (
        <div className="max-w-56 text-xs">
          <div>{row.rewardReason ?? row.failureReason ?? row.verificationReason ?? 'ÔÇö'}</div>
          {row.autoRewarded ? (
            <span className="mt-1 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
              {t('autoRewarded')}
            </span>
          ) : row.autoVerified ? (
            <span className="mt-1 inline-block rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
              {t('autoVerified')}
            </span>
          ) : null}
        </div>
      ),
    },
  ];

  const data = summary.data;

  return (
    <div>
      <PageHeader title={pageTitle} subtitle={pageSubtitle} />

      {summary.error ? (
        <Alert tone="error" className="mb-4">
          {summary.error}
        </Alert>
      ) : null}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('autoVerified')} value={data?.autoVerified ?? 0} />
        <StatCard label={t('autoRewarded')} value={data?.autoRewarded ?? 0} tone="sky" />
        <StatCard label={t('pendingReview')} value={data?.pendingReview ?? 0} tone="accent" />
        <StatCard label={t('unmatched')} value={data?.unmatchedCustomers ?? 0} tone="rose" />
        <StatCard label={t('duplicates')} value={data?.duplicates ?? 0} />
        <StatCard label={t('failed')} value={data?.failed ?? 0} tone="rose" />
        <StatCard label={t('noReward')} value={data?.noReward ?? 0} tone="accent" />
        <StatCard label={t('rewardFailed')} value={data?.rewardFailed ?? 0} tone="rose" />
        <StatCard label={t('evidenceMatched')} value={data?.evidenceMatched ?? 0} tone="sky" />
        <StatCard label={t('evidenceMismatched')} value={data?.evidenceMismatched ?? 0} tone="rose" />
        <StatCard
          label={revenueLabel}
          value={`ETB ${formatNumber(Number(data?.totalRevenueEtb ?? 0))}`}
        />
        <StatCard
          label={t('coinsDistributed')}
          value={formatNumber(data?.totalCoinsDistributed ?? 0)}
          tone="sky"
        />
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-brand/10 bg-white p-4 shadow-sm">
        <Field label={t('view')} htmlFor="ebirr-tab" className="w-56">
          <Select id="ebirr-tab" value={tab} onChange={(event) => setTab(event.target.value)}>
            {TABS.map((value) => (
              <option key={value || 'all'} value={value}>
                {value ? t(`tabs.${value}`) : t('tabs.ALL')}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('evidenceFilter')} htmlFor="ebirr-evidence" className="w-56">
          <Select
            id="ebirr-evidence"
            value={evidenceFilter}
            onChange={(event) => setEvidenceFilter(event.target.value as '' | EbirrEvidenceStatus)}
          >
            {EVIDENCE_FILTERS.map((value) => (
              <option key={value || 'all-evidence'} value={value}>
                {value ? t(`evidenceFilters.${value}`) : t('evidenceFilters.ALL')}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('search')} htmlFor="ebirr-search" className="min-w-56 flex-1">
          <Input
            id="ebirr-search"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <Button
          variant="secondary"
          onClick={() => {
            setSearch(searchDraft.trim());
            summary.reload();
            paged.reload();
          }}
        >
          {t('apply')}
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={paged.data?.data ?? null}
        rowKey={(row) => row.id}
        loading={paged.loading}
        error={paged.error}
        onRetry={paged.reload}
        onRowClick={(row) => setSelectedId(row.id)}
        emptyMessage={emptyMessage}
      />
      <PaginationBar
        hasPrevious={paged.hasPrevious}
        hasNext={paged.hasNext}
        loading={paged.loading}
        onPrevious={paged.previous}
        onNext={paged.next}
        count={paged.data?.data.length}
      />

      {selectedId ? (
        <EbirrPaymentDetailDrawer
          paymentId={selectedId}
          providerId={providerId}
          onClose={() => setSelectedId(null)}
          onChanged={() => {
            summary.reload();
            paged.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function EbirrPaymentDetailDrawer({
  paymentId,
  providerId = 'ebirr',
  onClose,
  onChanged,
}: {
  paymentId: string;
  providerId?: PaymentMonitoringProvider;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations('admin.ebirrPayments');
  const detail = useApi(
    () => getEbirrPaymentDetail(paymentId, providerId),
    `${providerId}:${paymentId}`,
  );
  const item = detail.data;
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  const uploadAndProcess = async (file: File | undefined) => {
    if (!file || !item || evidenceBusy) return;
    setEvidenceBusy(true);
    setEvidenceError(null);
    try {
      const uploaded = await uploadAdminPaymentEvidence(
        item.payment.businessId,
        item.payment.id,
        file,
      );
      if (!uploaded.duplicate || uploaded.evidence.evidenceMatchStatus === 'PENDING') {
        await processAdminPaymentEvidence(
          item.payment.businessId,
          item.payment.id,
          uploaded.evidence.id,
        );
      }
      detail.reload();
      onChanged();
    } catch (caught) {
      setEvidenceError(caught instanceof Error ? caught.message : t('uploadFailed'));
    } finally {
      setEvidenceBusy(false);
    }
  };

  const retryEvidence = async (evidenceId: string) => {
    if (!item || evidenceBusy) return;
    setEvidenceBusy(true);
    setEvidenceError(null);
    try {
      await processAdminPaymentEvidence(item.payment.businessId, item.payment.id, evidenceId);
      detail.reload();
      onChanged();
    } catch (caught) {
      setEvidenceError(caught instanceof Error ? caught.message : t('uploadFailed'));
    } finally {
      setEvidenceBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={item?.payment.transactionRef ?? t('paymentDetail')}
      subtitle={item?.payment.businessName}
    >
      {detail.loading ? <p className="text-sm text-foreground/50">{t('loading')}</p> : null}
      {detail.error ? <Alert tone="error">{detail.error}</Alert> : null}
      {item ? (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">
              {t('payment')}: {item.payment.status === 'REWARDED' ? 'VERIFIED' : item.payment.status}
            </Badge>
            <Badge tone="info">
              {t('verification')}: {item.payment.verificationStatus}
            </Badge>
            <StatusBadge status={item.payment.rewardStatus} />
            <StatusBadge status={item.payment.evidenceStatus} />
          </div>

          <section>
            <h3 className="mb-2 text-sm font-semibold">{t('primaryPaymentEvidence')}</h3>
            <dl>
              <DetailRow label={t('ownerSms')}>
                {item.payment.ownerSms.senderId} ┬À {item.payment.ownerSms.source}
              </DetailRow>
              <DetailRow label={t('reference')}>
                <span className="font-mono text-xs">{item.payment.transactionRef ?? 'ÔÇö'}</span>
              </DetailRow>
              <DetailRow label={t('amount')}>ETB {formatNumber(Number(item.payment.amountEtb))}</DetailRow>
              <DetailRow label={t('sender')}>
                {item.payment.ownerSms.customerName ?? 'ÔÇö'}
                {item.payment.ownerSms.customerPhone
                  ? ` ┬À ${item.payment.ownerSms.customerPhone}`
                  : ''}
              </DetailRow>
              <DetailRow label={t('receiver')}>
                {item.payment.ownerSms.receiverName ?? t('notProvided')}
                {item.payment.ownerSms.receiverAccountMasked
                  ? ` ┬À ${item.payment.ownerSms.receiverAccountMasked}`
                  : ''}
              </DetailRow>
              <DetailRow label={t('matchStatus')}>{item.payment.matchStatus}</DetailRow>
              <DetailRow label="FS No (Order ID)">{item.payment.fsNo ?? '—'}</DetailRow>
              <DetailRow label="Workflow stage">{item.payment.workflowStage ?? '—'}</DetailRow>
              <DetailRow label="Owner SMS trusted">
                {item.payment.ownerEvidenceTrusted ? 'Yes' : 'No'}
              </DetailRow>
              <DetailRow label="Customer evidence matched">
                {item.payment.customerEvidenceMatched ? 'Yes' : 'No'}
              </DetailRow>
              <DetailRow label={t('date')}>{formatDateTime(item.payment.transactionAt)}</DetailRow>
              <DetailRow label={t('reason')}>
                {item.payment.rewardReason ??
                  item.payment.failureReason ??
                  item.payment.ownerSms.parserTemplate ??
                  'ÔÇö'}
              </DetailRow>
            </dl>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">{t('customerEvidence')}</h3>
            <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-800">
              <p className="font-semibold">{t('customerEvidenceNote')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-brand/20 bg-white px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand-soft">
                  {t('uploadScreenshot')}
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    disabled={evidenceBusy}
                    onChange={(event) => {
                      void uploadAndProcess(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-brand/20 bg-white px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand-soft">
                  {t('takePhoto')}
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    capture="environment"
                    className="hidden"
                    disabled={evidenceBusy}
                    onChange={(event) => {
                      void uploadAndProcess(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                </label>
              </div>
              {evidenceBusy ? (
                <p className="mt-2 text-sky-700">{t('uploadProcessing')}</p>
              ) : null}
              {evidenceError ? (
                <p className="mt-2 text-red-700">{evidenceError}</p>
              ) : null}
            </div>
            {item.evidence.length === 0 ? (
              <p className="rounded-lg border border-dashed border-brand/15 p-3 text-xs text-foreground/50">
                {t('noEvidence')}
              </p>
            ) : (
              <div className="space-y-4">
                {item.evidence.map((evidence) => (
                  <EvidenceCard
                    key={evidence.id}
                    evidence={evidence}
                    busy={evidenceBusy}
                    onRetry={() => void retryEvidence(evidence.id)}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">{t('auditHistory')}</h3>
            <div className="space-y-2">
              {item.auditHistory.map((entry) => (
                <div key={entry.id} className="rounded-lg border border-brand/10 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{entry.action}</span>
                    <span className="text-foreground/45">{formatDateTime(entry.createdAt)}</span>
                  </div>
                  {Object.keys(entry.metadata ?? {}).length > 0 ? (
                    <div className="mt-1 text-[11px] text-foreground/55">
                      {JSON.stringify(entry.metadata)}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}

function EvidenceCard({
  evidence,
  busy,
  onRetry,
}: {
  evidence: EbirrEvidenceDetail;
  busy?: boolean;
  onRetry?: () => void;
}) {
  const t = useTranslations('admin.ebirrPayments');
  const extracted = evidence.ocrExtractedData ?? {};
  const readText = (key: string): string | null => {
    const value = extracted[key];
    if (value == null) return null;
    const text = String(value).trim();
    return text.length > 0 ? text : null;
  };
  const extractedRows = [
    ['Provider', readText('providerId')],
    [t('reference'), readText('transactionRef')],
    [t('amount'), readText('amountEtb')],
    ['Sender name', readText('senderName')],
    ['Sender phone', readText('senderPhone')],
    [t('receiver'), readText('receiverName')],
    ['Receiver account', readText('receiverAccount')],
    ['Date', readText('transactionDate') ?? readText('transactionAt')],
    ['Direction', readText('direction')],
    ['Transaction status', readText('transactionStatus')],
  ].filter((row): row is [string, string] => row[1] != null);
  const ocrText = readText('ocrText');
  const canRunOcr =
    evidence.evidenceMatchStatus === 'PENDING' ||
    evidence.evidenceMatchStatus === 'OCR_FAILED' ||
    evidence.evidenceMatchStatus === 'MANUAL_REVIEW';
  return (
    <div className="rounded-xl border border-brand/10 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {evidence.evidenceRole ? (
            <Badge tone="info">{evidence.evidenceRole}</Badge>
          ) : null}
          <StatusBadge status={evidence.evidenceMatchStatus} />
        </div>
        <span className="text-[11px] text-foreground/45">{formatDateTime(evidence.createdAt)}</span>
      </div>
      {canRunOcr && onRetry ? (
        <div className="mb-2">
          <Button variant="secondary" onClick={onRetry} disabled={busy}>
            {evidence.evidenceMatchStatus === 'PENDING' ? t('runOcr') : t('retryOcr')}
          </Button>
        </div>
      ) : null}
      <EvidenceImage imageUrl={evidence.imageUrl} alt={t('customerEvidence')} />
      <p className="mt-2 text-[11px] text-foreground/50">
        {t('ocrConfidence')}:{' '}
        {evidence.ocrConfidence != null ? `${Math.round(evidence.ocrConfidence * 100)}%` : 'ÔÇö'}
      </p>
      {evidence.mismatchReasons.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {evidence.mismatchReasons.map((reason) => (
            <Badge key={reason} tone="danger">
              {reason}
            </Badge>
          ))}
        </div>
      ) : null}
      {evidence.missingFields.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {evidence.missingFields.map((reason) => (
            <Badge key={reason} tone="warning">
              {reason}
            </Badge>
          ))}
        </div>
      ) : null}
      {extractedRows.length > 0 || ocrText ? (
        <div className="mt-3">
          <p className="mb-1 text-xs font-semibold">{t('ocrExtracted')}</p>
          {extractedRows.length > 0 ? (
            <dl className="rounded-lg border border-brand/10 bg-brand-soft/20 p-2.5 text-xs">
              {extractedRows.map(([label, value]) => (
                <DetailRow key={label} label={label}>
                  <span className="break-words">{value}</span>
                </DetailRow>
              ))}
            </dl>
          ) : null}
          {ocrText ? (
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950/95 p-3 text-xs leading-relaxed text-emerald-100">
              {ocrText}
            </pre>
          ) : null}
        </div>
      ) : null}
      {evidence.comparisonResults.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="text-foreground/45">
              <tr>
                <th className="py-1 pe-2">{t('field')}</th>
                <th className="py-1 pe-2">{t('payment')}</th>
                <th className="py-1 pe-2">{t('screenshot')}</th>
                <th className="py-1">{t('result')}</th>
              </tr>
            </thead>
            <tbody>
              {evidence.comparisonResults.map((field) => (
                <tr key={field.field} className="border-t border-brand/5">
                  <td className="py-1 pe-2 font-medium">
                    {field.field
                      .replace(/([a-z])([A-Z])/g, '$1 $2')
                      .replaceAll('_', ' ')
                      .replace(/^./, (char) => char.toUpperCase())}
                  </td>
                  <td className="py-1 pe-2 break-all">{field.expected ?? 'ÔÇö'}</td>
                  <td className="py-1 pe-2 break-all">{field.actual ?? 'ÔÇö'}</td>
                  <td className="py-1">
                    {field.matched === true ? (
                      <span className="text-emerald-700">{t('match')}</span>
                    ) : field.matched === false ? (
                      <span className="text-red-700">{field.reason ?? t('mismatch')}</span>
                    ) : (
                      <span className="text-amber-700">{t('notProvided')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function EvidenceImage({ imageUrl, alt }: { imageUrl: string; alt: string }) {
  const t = useTranslations('admin.ebirrPayments');
  const [loaded, setLoaded] = useState<{
    source: string;
    url: string | null;
    error: string | null;
  }>({ source: '', url: null, error: null });
  const current = loaded.source === imageUrl ? loaded : { source: imageUrl, url: null, error: null };

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    getAdminEvidenceBlob(imageUrl)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ source: imageUrl, url: objectUrl, error: null });
      })
      .catch((caught: unknown) => {
        if (active) {
          setLoaded({
            source: imageUrl,
            url: null,
            error: caught instanceof Error ? caught.message : t('imageLoadFailed'),
          });
        }
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl, t]);

  if (current.error) return <Alert tone="error">{current.error}</Alert>;
  if (!current.url) {
    return (
      <div className="grid h-32 place-items-center rounded-lg bg-slate-50 text-xs text-foreground/50">
        {t('loading')}
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={current.url} alt={alt} className="max-h-72 w-full rounded-lg object-contain" />;
}
