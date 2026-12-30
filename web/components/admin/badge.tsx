'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'info' | 'accent';

const TONES: Record<Tone, string> = {
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  warning: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  danger: 'bg-red-50 text-red-700 ring-red-600/20',
  neutral: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  info: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  accent: 'bg-amber-50 text-amber-800 ring-amber-500/30',
};

/** Maps every backend status string the portal displays to a tone. */
export function statusTone(status: string): Tone {
  switch (status) {
    case 'ACTIVE':
    case 'USED':
    case 'VERIFIED':
    case 'REWARDED':
    case 'MATCHED':
    case 'AWARDED':
      return 'success';
    case 'PENDING':
    case 'PENDING_CUSTOMER_MATCH':
    case 'UNVERIFIED':
    case 'NO_REWARD':
    case 'DRAFT':
    case 'LOCKED':
      return 'warning';
    case 'GENERATED':
    case 'PROCESSING':
      return 'info';
    case 'SUSPENDED':
    case 'CANCELLED':
    case 'EXPIRED':
    case 'DISABLED':
    case 'FAILED':
    case 'REWARD_FAILED':
    case 'REVERSED':
    case 'REJECTED':
    case 'DUPLICATE':
      return 'danger';
    case 'ENDED':
    case 'IGNORED':
    case 'NOT_PROCESSED':
      return 'neutral';
    case 'FREE':
      return 'neutral';
    case 'STANDARD':
      return 'info';
    case 'PREMIUM':
      return 'accent';
    default:
      return 'neutral';
  }
}

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase ring-1 ring-inset',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const t = useTranslations('common.statuses');
  return <Badge tone={statusTone(status)}>{t.has(status) ? t(status) : status}</Badge>;
}
