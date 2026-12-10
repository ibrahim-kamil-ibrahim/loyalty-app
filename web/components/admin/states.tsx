import type { ReactNode } from 'react';
import { Button } from './ui';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** Skeleton block for loading states. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-brand/10', className)} />;
}

export function LoadingBlock({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2', className)} aria-busy="true">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function ErrorBlock({
  message,
  onRetry,
}: {
  message?: string | null;
  onRetry?: () => void;
}) {
  const t = useTranslations('common');
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
      <p className="font-semibold">{t('errorTitle')}</p>
      <p className="mt-1 text-red-700/80">{message || t('errorBody')}</p>
      {onRetry ? (
        <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
          {t('retry')}
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyBlock({ children }: { children?: ReactNode }) {
  const t = useTranslations('common');
  return (
    <div className="rounded-xl border border-dashed border-brand/20 bg-white/50 px-6 py-10 text-center text-sm text-foreground/50">
      {children ?? t('empty')}
    </div>
  );
}

/** Full-page indicator used while the session bootstraps or redirects. */
export function PageLoader() {
  const t = useTranslations('common');
  return (
    <div className="grid min-h-dvh place-items-center bg-background">
      <div className="flex items-center gap-3 text-sm font-medium text-brand/70">
        <span className="size-5 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
        {t('loading')}
      </div>
    </div>
  );
}
