import { BLUE_RAMP, SERIES } from '@/components/charts/palette';
import { StatusLegend } from '@/components/charts/Legend';
import { TallSegmentedBar, ThinSegmentedBar, partsFromCounts } from '@/components/charts/SegmentedBar';
import type { Part } from '@/components/charts/SegmentedBar';
import { Sparkline } from '@/components/charts/Sparkline';
import { StatTile } from '@/components/charts/StatTile';
import { formatDuration, formatNumber } from '@/lib/format';
import type { DayActivity, PendingAging, ResponseStats, StatusCounts, Trend } from '@/lib/insights-types';

export type SummaryFact = { label: string; value: string };

/** From this wait (7 days) the review queue tile is flagged as critical. */
const CRITICAL_WAIT_HOURS = 168;

/** Length of the sparkline window, used when there is no activity yet. */
const ACTIVITY_DAYS = 30;

function directionOf(delta: number): 'up' | 'down' | 'flat' {
  return delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
}

/**
 * The summary band at the top of every dashboard page: one headline card (the pass rate and the
 * status split) and three tiles (review queue, attempts, response time). Everything arrives through props.
 */
export function InsightsSummary({
  counts,
  queue,
  queueNote,
  attempts,
  activity,
  response,
  facts,
}: {
  counts: StatusCounts;
  queue: PendingAging;
  queueNote?: string;
  attempts: Trend;
  activity: DayActivity[];
  response: { windowDays: number; current: ResponseStats; previous: ResponseStats };
  facts?: SummaryFact[];
}) {
  // Headline: passed / (total - upcoming), as a whole percent.
  const base = counts.total - counts.upcoming;
  const passRate = base > 0 ? Math.round((counts.passed / base) * 100) : null;

  // Review queue tile.
  const oldestHours = queue.oldestHours;
  const queueParts: Part[] = queue.buckets.map((bucket, index) => ({
    key: bucket.key,
    label: bucket.label,
    value: bucket.count,
    color: BLUE_RAMP[Math.min(index, BLUE_RAMP.length - 1)],
  }));

  // Attempts tile.
  const attemptsDelta =
    attempts.changePct === null
      ? undefined
      : (() => {
          const rounded = Math.round(attempts.changePct);
          return {
            text: `${Math.abs(rounded)}%`,
            direction: directionOf(rounded),
            good: null,
            period: 'عن الأيام السبعة السابقة',
          } as const;
        })();

  // Response time tile.
  const { current, previous } = response;
  const responseDelta = (() => {
    if (current.medianHours === null || previous.medianHours === null) return undefined;
    const diff = current.medianHours - previous.medianHours;
    const period = `عن الـ ${response.windowDays} يوماً السابقة`;
    if (Math.abs(diff) < 1) return { text: 'بلا تغيّر', direction: 'flat', good: null, period } as const;
    if (diff < 0) return { text: formatDuration(Math.abs(diff)), direction: 'down', good: true, period } as const;
    return { text: formatDuration(diff), direction: 'up', good: false, period } as const;
  })();

  const attemptValues = activity.length > 0 ? activity.map((d) => d.attempts) : new Array<number>(ACTIVITY_DAYS).fill(0);
  const responseValues = activity.length > 0 ? activity.map((d) => d.responses) : new Array<number>(ACTIVITY_DAYS).fill(0);

  return (
    <section aria-label="ملخص المتابعة" className="grid gap-4 lg:grid-cols-12">
      {/* 1) Headline card */}
      <div className="card p-5 lg:col-span-5">
        <div className="text-sm font-medium text-gray-600">نسبة الاجتياز</div>

        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-5xl font-semibold text-gray-900">{passRate === null ? '—' : `${passRate}%`}</span>
          {base > 0 && (
            <span className="text-sm text-gray-600">
              {formatNumber(counts.passed, 0)} من {formatNumber(base, 0)}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-gray-500">
          {base > 0 ? 'حلول مجتازة من الواجبات المستحقة أو التي سُلِّم لها حل' : 'لا توجد واجبات مستحقة بعد'}
        </p>

        <div className="mt-6">
          <TallSegmentedBar parts={partsFromCounts(counts)} title="توزيع الحلول حسب الحالة" />
        </div>
        <StatusLegend counts={counts} className="mt-3" />

        {facts && facts.length > 0 && (
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-t border-gray-100 pt-4 text-xs">
            {facts.map((fact, index) => (
              <span key={`${index}-${fact.label}`}>
                <span className="text-gray-600">{fact.label}</span> <span className="font-semibold text-gray-900">{fact.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3 lg:col-span-7">
        {/* 2) Review queue */}
        <StatTile
          label="بانتظار المراجعة"
          value={formatNumber(queue.total, 0)}
          tone={oldestHours !== null && oldestHours >= CRITICAL_WAIT_HOURS ? 'critical' : 'default'}
          hint={queue.total > 0 ? `أقدمها ينتظر منذ ${formatDuration(oldestHours)}` : 'لا توجد محاولات تنتظر'}
        >
          {queue.total > 0 && (
            <div className="space-y-2.5">
              <ThinSegmentedBar parts={queueParts} title="مدة الانتظار" />
              <ul className="space-y-1">
                {queueParts.map((part) => (
                  <li key={part.key} className="flex items-center gap-1.5 text-xs">
                    <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: part.color }} />
                    <span className="text-gray-600">{part.label}</span>
                    <span className="ms-auto font-semibold tabular-nums text-gray-900">{formatNumber(part.value, 0)}</span>
                  </li>
                ))}
              </ul>
              {queueNote && <p className="text-xs text-gray-500">{queueNote}</p>}
            </div>
          )}
          {queue.total === 0 && queueNote && <p className="text-xs text-gray-500">{queueNote}</p>}
        </StatTile>

        {/* 3) Attempts in the last 7 days */}
        <StatTile label="محاولات آخر 7 أيام" value={formatNumber(attempts.current, 0)} delta={attemptsDelta}>
          <Sparkline
            values={attemptValues}
            accent={SERIES.attempts}
            accentLast={7}
            width={200}
            height={48}
            ariaLabel="عدد المحاولات اليومية خلال آخر 30 يوماً، والأيام السبعة الأخيرة مميّزة"
          />
          <div className="mt-1 text-[11px] text-gray-500">آخر 30 يوماً</div>
        </StatTile>

        {/* 4) Typical response time */}
        <StatTile
          label="زمن الرد المعتاد"
          value={formatDuration(current.medianHours)}
          delta={responseDelta}
          hint={`الوسيط حتى أول ردّ · الردود: ${formatNumber(current.answered, 0)}`}
        >
          <Sparkline
            values={responseValues}
            accent={SERIES.responses}
            accentLast={7}
            width={200}
            height={48}
            ariaLabel="عدد ردود المشرفين اليومية خلال آخر 30 يوماً، والأيام السبعة الأخيرة مميّزة"
          />
          <div className="mt-1 text-[11px] text-gray-500">ردود المشرفين — آخر 30 يوماً</div>
        </StatTile>
      </div>
    </section>
  );
}
