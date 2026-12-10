'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { Skeleton } from './states';

export type Column<T> = {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  className?: string;
};

type DataTableProps<T> = {
  columns: Column<T>[];
  rows: T[] | null;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  emptyMessage?: ReactNode;
};

/**
 * Responsive table with built-in loading / error / empty states.
 * Rows are provided by the caller (typically `usePaged`).
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  onRowClick,
  emptyMessage,
}: DataTableProps<T>) {
  const t = useTranslations('common');

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        <p className="font-semibold">{t('errorTitle')}</p>
        <p className="mt-1 text-red-700/80">{error}</p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
          >
            {t('retry')}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-brand/10 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="bg-brand-soft/60 text-[11px] tracking-wider text-brand/80 uppercase">
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cn('px-4 py-3 font-semibold', column.className)}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-brand/5">
            {loading && !rows
              ? columns.map((column, index) => (
                  <tr key={`skeleton-${column.key}`}>
                    {columns.map((inner) => (
                      <td key={inner.key} className="px-4 py-3.5">
                        <Skeleton className={index % 2 === 0 ? 'h-4 w-3/4' : 'h-4 w-1/2'} />
                      </td>
                    ))}
                  </tr>
                ))
              : null}

            {!loading && rows && rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-foreground/50">
                  {emptyMessage ?? t('empty')}
                </td>
              </tr>
            ) : null}

            {rows?.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  'transition',
                  onRowClick ? 'cursor-pointer hover:bg-brand-soft/40' : 'hover:bg-brand-soft/20',
                )}
              >
                {columns.map((column) => (
                  <td key={column.key} className={cn('px-4 py-3.5 align-middle', column.className)}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {loading && rows ? (
        <div className="border-t border-brand/5 px-4 py-2 text-xs text-brand/60">{t('loading')}</div>
      ) : null}
    </div>
  );
}
