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

/** A duration given in hours, in Arabic words with correct plurals: "أقل من ساعة", "9 ساعات", "2.5 يوم", "27 يومًا". */
export function formatDuration(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || Number.isNaN(hours)) return '—';
  if (hours < 1) return 'أقل من ساعة';
  const unit = (value: number, name: 'hour' | 'day', digits: number) =>
    new Intl.NumberFormat(ARABIC_LATN, { style: 'unit', unit: name, unitDisplay: 'long', maximumFractionDigits: digits }).format(value);
  if (hours < 48) return unit(Math.round(hours), 'hour', 0);
  // Half-day steps for short waits ("2.5 يوم"); from ten days on whole days read better.
  const days = hours / 24;
  return days < 10 ? unit(Math.round(days * 2) / 2, 'day', 1) : unit(Math.round(days), 'day', 0);
}

/** "قبل 3 ساعات", "أمس", "قبل 5 أيام"; falls back to the full date after 30 days. */
export function formatRelativeTime(date: Date | string | null | undefined, now: Date = new Date()): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  const seconds = Math.round((d.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return 'الآن';
  const rtf = new Intl.RelativeTimeFormat(ARABIC_LATN, { numeric: 'auto' });
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 30 * 86400) return rtf.format(Math.round(seconds / 86400), 'day');
  return formatDateTime(d);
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
