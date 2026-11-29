import { appTimeZone } from './time';

const LOCALE = 'ar-SA-u-ca-gregory-nu-latn';

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: appTimeZone(),
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${Math.round(value)}%`;
}

export function formatNumber(value: number | null | undefined, maxFractionDigits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: maxFractionDigits }).format(value);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ARABIC_LATN = 'ar-u-nu-latn';

/**
 * A duration given in hours, in Arabic words with correct plurals: "أقل من ساعة", "9 ساعات", "2.5 يوم", "27 يومًا".
 * By default the value is rounded to the nearest step. With `floor` it is rounded down instead, for a waiting
 * time shown next to day thresholds: 67 hours read "2.5 يوم" (not "3 أيام") and 167 hours "6.5 يوم" (not "7 أيام").
 */
export function formatDuration(hours: number | null | undefined, options: { floor?: boolean } = {}): string {
  if (hours === null || hours === undefined || Number.isNaN(hours)) return '—';
  if (hours < 1) return 'أقل من ساعة';
  const step = options.floor ? Math.floor : Math.round;
  const unit = (value: number, name: 'hour' | 'day', digits: number) =>
    new Intl.NumberFormat(ARABIC_LATN, { style: 'unit', unit: name, unitDisplay: 'long', maximumFractionDigits: digits }).format(value);
  if (hours < 48) return unit(step(hours), 'hour', 0);
  // Half-day steps for short waits ("2.5 يوم"); from ten days on whole days read better.
  const days = hours / 24;
  return days < 10 ? unit(step(days * 2) / 2, 'day', 1) : unit(step(days), 'day', 0);
}

/** Number of the calendar day (days since 1970-01-01) the instant falls on in the given time zone. */
function calendarDayNumber(date: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86_400_000);
}

/**
 * "قبل 3 ساعات", "أمس", "قبل 5 أيام"; falls back to the full date beyond 30 days.
 * Under 24 hours it counts minutes and hours. From 24 hours on it counts calendar days of the app time zone,
 * so "أمس" is always the previous calendar day and "أول أمس" the one before it, whatever the hour.
 */
export function formatRelativeTime(date: Date | string | null | undefined, now: Date = new Date()): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  const seconds = Math.round((d.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return 'الآن';
  const rtf = new Intl.RelativeTimeFormat(ARABIC_LATN, { numeric: 'auto' });
  // Truncate (not round) so 59.6 minutes never reads "60 minutes" and 23.6 hours never reads "24 hours".
  if (abs < 3600) return rtf.format(Math.trunc(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.trunc(seconds / 3600), 'hour');
  const timeZone = appTimeZone();
  const days = calendarDayNumber(d, timeZone) - calendarDayNumber(now, timeZone);
  return Math.abs(days) <= 30 ? rtf.format(days, 'day') : formatDateTime(d);
}

/** A calendar day given as 'YYYY-MM-DD' (already in the app time zone): "25 نوفمبر" or "الأربعاء 25 نوفمبر". */
export function formatDay(day: string, options: { weekday?: boolean; year?: boolean } = {}): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(options.weekday ? { weekday: 'long' as const } : {}),
    ...(options.year ? { year: 'numeric' as const } : {}),
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Day of week of a 'YYYY-MM-DD' day: 0 = Sunday … 5 = Friday, 6 = Saturday. */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
