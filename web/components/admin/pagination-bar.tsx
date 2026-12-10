'use client';

import { useTranslations } from 'next-intl';
import { Button } from './ui';

/** Cursor pagination controls (works with `usePaged`). */
export function PaginationBar({
  hasPrevious,
  hasNext,
  loading,
  onPrevious,
  onNext,
  count,
}: {
  hasPrevious: boolean;
  hasNext: boolean;
  loading?: boolean;
  onPrevious: () => void;
  onNext: () => void;
  count?: number;
}) {
  const t = useTranslations('common');

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-foreground/45">
      <span>{count === undefined ? null : t('showing', { count })}</span>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={!hasPrevious || loading}
          onClick={onPrevious}
        >
          {t('previous')}
        </Button>
        <Button size="sm" variant="secondary" disabled={!hasNext || loading} onClick={onNext}>
          {t('next')}
        </Button>
      </div>
    </div>
  );
}
