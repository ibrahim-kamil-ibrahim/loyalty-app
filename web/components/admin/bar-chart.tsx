import { cn } from '@/lib/utils';

export type ChartSeries = { name: string; className: string };
export type ChartGroup = { label: string; values: number[] };

/**
 * Dependency-free grouped bar chart (CSS heights).
 * Good enough for the admin dashboard and reports; no chart library needed.
 */
export function BarChart({
  groups,
  series,
  formatValue = (value: number) => String(value),
  emptyLabel,
}: {
  groups: ChartGroup[];
  series: ChartSeries[];
  formatValue?: (value: number) => string;
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...groups.flatMap((group) => group.values));

  if (groups.length === 0) {
    return (
      <div className="grid h-52 place-items-center rounded-xl border border-dashed border-brand/20 text-sm text-foreground/45">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {groups.map((group) => (
          <div key={group.label} className="flex min-w-9 flex-1 flex-col items-center">
            <div className="flex h-44 w-full items-end justify-center gap-1">
              {group.values.map((value, index) => (
                <div
                  key={series[index]?.name ?? index}
                  title={`${series[index]?.name ?? ''}: ${formatValue(value)}`}
                  className={cn(
                    'w-2.5 rounded-t transition-all duration-300',
                    series[index]?.className ?? 'bg-brand',
                    value === 0 && 'opacity-25',
                  )}
                  style={{
                    height: `${Math.max(value === 0 ? 2 : 6, (value / max) * 100)}%`,
                  }}
                />
              ))}
            </div>
            <span className="mt-1.5 max-w-14 truncate text-[10px] text-foreground/40">
              {group.label}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4">
        {series.map((entry) => (
          <span key={entry.name} className="flex items-center gap-1.5 text-xs text-foreground/55">
            <span className={cn('size-2.5 rounded-sm', entry.className)} />
            {entry.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal proportion bar for status breakdowns. */
export function BreakdownBar({
  segments,
}: {
  segments: { label: string; value: number; className: string }[];
}) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0) || 1;

  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-brand/5">
        {segments.map((segment) => (
          <div
            key={segment.label}
            title={`${segment.label}: ${segment.value}`}
            className={segment.className}
            style={{ width: `${(segment.value / total) * 100}%` }}
          />
        ))}
      </div>
      <ul className="mt-3 grid gap-1.5">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-foreground/60">
              <span className={`size-2 rounded-sm ${segment.className}`} />
              {segment.label}
            </span>
            <span className="font-semibold text-foreground/75">{segment.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
