import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActivityChart } from '@/components/charts/ActivityChart';
import { ActivityFeed } from '@/components/charts/ActivityFeed';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { ColumnChart } from '@/components/charts/ColumnChart';
import { SeriesLegend, StatusLegend } from '@/components/charts/Legend';
import { PENDING_RAMP, SERIES } from '@/components/charts/palette';
import { ProgressMap } from '@/components/charts/ProgressMap';
import { TrajectoryChart } from '@/components/charts/TrajectoryChart';
import { Badge, Card, EmptyState, TableWrap } from '@/components/ui';
import { formatDateTime, formatDay, formatDuration, formatNumber } from '@/lib/format';
import type { ActivityItem, Bucket, DayActivity, ProgressMapData, StatusCounts, TrajectoryPoint } from '@/lib/insights-types';
import type { PendingItem } from '@/lib/metrics';

/** Waiting-time step 0..3: under 24h, under 72h, under 168h, 168h or more (same steps as the summary band). */
function waitStep(hours: number): 0 | 1 | 2 | 3 {
  if (hours < 24) return 0;
  if (hours < 72) return 1;
  if (hours < 168) return 2;
  return 3;
}

/** The review queue (oldest first) as a table with a "review" button per row. */
export function ReviewQueueCard({
  items,
  now,
  limit = 10,
  showGroup = true,
  showCourse = false,
  title = 'بانتظار المراجعة',
}: {
  items: PendingItem[];
  now: Date;
  limit?: number;
  showGroup?: boolean;
  /** Show the course title under the group name (only with `showGroup`). */
  showCourse?: boolean;
  title?: string;
}) {
  return (
    <Card title={`${title} (${items.length})`}>
      {items.length === 0 ? (
        <EmptyState>لا توجد محاولات بانتظار المراجعة 🎉</EmptyState>
      ) : (
        <>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>الطالب</th>
                  {showGroup ? <th>المجموعة</th> : null}
                  <th>الواجب</th>
                  <th>المحاولة</th>
                  <th>ينتظر منذ</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.slice(0, limit).map((p) => {
                  const hours = p.submittedAt ? Math.max(0, (now.getTime() - p.submittedAt.getTime()) / 3_600_000) : null;
                  return (
                    <tr key={p.submissionId}>
                      <td>
                        <Link
                          className="link whitespace-nowrap"
                          href={'/staff/students/' + p.studentId + '?course=' + p.courseId}
                        >
                          {p.studentName}
                        </Link>
                      </td>
                      {showGroup ? (
                        <td className="text-xs whitespace-nowrap">
                          <div>{p.groupName}</div>
                          {showCourse ? <div className="text-xs text-gray-500">{p.courseTitle}</div> : null}
                        </td>
                      ) : null}
                      <td className="min-w-[11rem]">
                        <Link className="link" href={'/staff/submissions/' + p.submissionId}>
                          {p.assignmentTitle}
                        </Link>
                      </td>
                      <td>{formatNumber(p.attempts)}</td>
                      <td>
                        <div className="flex items-start gap-2">
                          {hours !== null ? (
                            <span
                              aria-hidden="true"
                              className="mt-1.5 size-2.5 shrink-0 rounded-[3px]"
                              style={{ backgroundColor: PENDING_RAMP[waitStep(hours)] }}
                            />
                          ) : null}
                          <div>
                            <div className="whitespace-nowrap text-gray-900">{formatDuration(hours, { floor: true })}</div>
                            <div className="whitespace-nowrap text-xs text-gray-500">{formatDateTime(p.submittedAt)}</div>
                            {p.isLate ? (
                              <div className="mt-1">
                                <Badge tone="gray">سُلِّم بعد الموعد</Badge>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td>
                        <Link className="btn btn-primary btn-sm" href={'/staff/submissions/' + p.submissionId}>
                          مراجعة
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          {items.length > limit ? (
            <p className="mt-2 text-xs text-gray-500">{'يُعرض أقدم ' + limit + ' من ' + items.length + '.'}</p>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** Mirrored daily columns: student attempts above the line, staff responses below it. */
export function ActivityPulseCard({
  days,
  title = 'نبض النشاط',
  subtitle,
}: {
  days: DayActivity[];
  title?: string;
  subtitle?: string;
}) {
  const totalAttempts = days.reduce((sum, d) => sum + d.attempts, 0);
  const totalResponses = days.reduce((sum, d) => sum + d.responses, 0);
  return (
    <Card title={title}>
      <ChartFrame
        subtitle={subtitle ?? 'آخر 30 يومًا: محاولات الطلاب فوق الخط وردود المشرفين تحته، وعطلة نهاية الأسبوع مظللة'}
        legend={
          <SeriesLegend
            items={[
              { label: 'محاولات الطلاب', color: SERIES.attempts, shape: 'box', value: formatNumber(totalAttempts) },
              { label: 'ردود المشرفين', color: SERIES.responses, shape: 'box', value: formatNumber(totalResponses) },
            ]}
          />
        }
        table={{
          caption: 'النشاط اليومي',
          head: ['اليوم', 'محاولات الطلاب', 'ردود المشرفين'],
          rows: [...days].reverse().map((d) => [formatDay(d.day, { weekday: true }), d.attempts, d.responses]),
        }}
      >
        <ActivityChart days={days} />
      </ChartFrame>
    </Card>
  );
}

/** Cumulative due / submitted / passed lines over time. */
export function TrajectoryCard({
  points,
  title = 'مسار التقدّم',
  subtitle,
}: {
  points: TrajectoryPoint[];
  title?: string;
  subtitle?: string;
}) {
  // Every 7th day counting back from the last point (included), newest first.
  const rows: (string | number)[][] = [];
  for (let i = points.length - 1; i >= 0; i -= 7) {
    const p = points[i];
    rows.push([formatDay(p.day, { weekday: true }), p.due, p.submitted, p.passed]);
  }
  return (
    <Card title={title}>
      <ChartFrame
        subtitle={
          subtitle ??
          'تراكمي عبر الزمن — «المستحق»: ما انتهى موعده · «المسلَّم»: ما رُفع له حل · «المجتاز»: ما اعتمده المشرف'
        }
        table={points.length > 0 ? { caption: 'مسار التقدّم', head: ['اليوم', 'المستحق', 'المسلَّم', 'المجتاز'], rows } : undefined}
      >
        <TrajectoryChart points={points} />
      </ChartFrame>
    </Card>
  );
}

/** A small histogram with an optional one-sentence takeaway above it. */
export function DistributionCard({
  title,
  subtitle,
  buckets,
  unit,
  ariaLabel,
  takeaway,
  emptyText = 'لا توجد بيانات بعد',
}: {
  title: string;
  subtitle?: string;
  buckets: Bucket[];
  unit?: string;
  ariaLabel: string;
  takeaway?: string;
  emptyText?: string;
}) {
  const hasData = buckets.some((b) => b.count > 0);
  return (
    <Card title={title}>
      {!hasData ? (
        <EmptyState>{emptyText}</EmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {takeaway ? <p className="text-sm text-gray-900">{takeaway}</p> : null}
          <ChartFrame
            subtitle={subtitle}
            table={{
              caption: title,
              head: ['الفئة', unit ?? 'العدد'],
              rows: buckets.map((b) => [b.label, b.count]),
            }}
          >
            <ColumnChart buckets={buckets} ariaLabel={ariaLabel} unit={unit} />
          </ChartFrame>
        </div>
      )}
    </Card>
  );
}

/** The latest activity feed inside a card. */
export function FeedCard({
  items,
  now,
  title = 'آخر النشاط',
  showCourse = false,
}: {
  items: ActivityItem[];
  now: Date;
  title?: string;
  /** Name the course next to the group of every item. */
  showCourse?: boolean;
}) {
  return (
    <Card title={title}>
      <ActivityFeed items={items} now={now} showCourse={showCourse} />
    </Card>
  );
}

/**
 * The students x assignments map of one group with its key beside it (under it on a phone).
 * `counts` is the status split of the same pairs, shown in the key.
 */
export function ProgressMapCard({
  data,
  counts,
  title = 'خريطة التقدّم',
  actions,
  courseId,
}: {
  data: ProgressMapData;
  counts: StatusCounts;
  title?: ReactNode;
  actions?: ReactNode;
  courseId?: string;
}) {
  return (
    <Card title={title} actions={actions}>
      <div className="flex flex-wrap gap-6">
        <div className="min-w-0 max-w-full">
          <ProgressMap data={data} courseId={courseId} />
        </div>
        <aside className="min-w-[15rem] flex-1 space-y-3">
          <h3 className="text-sm font-semibold text-gray-900">مفتاح الخريطة</h3>
          <StatusLegend counts={counts} className="flex-col" />
          <div className="space-y-1 text-xs text-gray-600">
            <p>كل صف طالب، وكل عمود واجب مرتّب حسب آخر موعد للتسليم.</p>
            <p>لون الخانة هو حالة عمل الطالب في ذلك الواجب.</p>
            <p>اضغط على خانة لفتح حل الطالب، واضغط على الاسم لفتح صفحة الطالب.</p>
          </div>
        </aside>
      </div>
    </Card>
  );
}
