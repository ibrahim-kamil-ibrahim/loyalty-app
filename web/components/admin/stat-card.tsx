import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Dashboard metric card. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'brand',
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: 'brand' | 'accent' | 'sky' | 'rose';
}) {
  const tones = {
    brand: 'bg-brand-soft text-brand',
    accent: 'bg-amber-50 text-amber-700',
    sky: 'bg-sky-50 text-sky-700',
    rose: 'bg-rose-50 text-rose-700',
  } as const;

  return (
    <div className="rounded-2xl border border-brand/10 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold tracking-wider text-foreground/50 uppercase">{label}</p>
        {icon ? (
          <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', tones[tone])}>
            {icon}
          </span>
        ) : null}
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-brand">{value}</p>
      {hint ? <p className="mt-1 text-xs text-foreground/50">{hint}</p> : null}
    </div>
  );
}
