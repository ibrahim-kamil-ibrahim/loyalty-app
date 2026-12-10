/** Parse `15m`, `30d`, `90s`, `2h` (or a bare number of seconds) into seconds. */
export function durationToSeconds(value: string | undefined, fallbackSeconds: number): number {
  if (!value) return fallbackSeconds;

  const match = /^(\d+)\s*(s|m|h|d)?$/i.exec(value.trim());
  if (!match) return fallbackSeconds;

  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();

  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3_600, d: 86_400 };
  return amount * (multipliers[unit] ?? 1);
}
