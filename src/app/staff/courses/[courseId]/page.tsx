import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, eq, inArray } from 'drizzle-orm';
import { ChartTooltips } from '@/components/charts/ChartTooltips';
import { StatusLegend } from '@/components/charts/Legend';
import { MiniMap } from '@/components/charts/MiniMap';
import { ThinSegmentedBar, StatusBarList, partsFromCounts } from '@/components/charts/SegmentedBar';
import { InsightsSummary } from '@/components/insights/InsightsSummary';
import {
  ActivityPulseCard,
  DistributionCard,
  FeedCard,
  ReviewQueueCard,
  TrajectoryCard,
} from '@/components/insights/sections';
import { Card, EmptyState, LinkButton, PageHeader } from '@/components/ui';
import { requireRole } from '@/lib/auth/current-user';
import { getStaffViewableCourse } from '@/lib/authz';
import { db } from '@/lib/db';
import { groupSupervisors, users } from '@/lib/db/schema';
import { formatDateTime, formatDuration, formatNumber, formatPercent } from '@/lib/format';
import {
  attemptsToPass,
  breakdownByAssignment,
  breakdownByGroup,
  buildProgressMap,
  countStatuses,
  gradeDistribution,
  loadActivity,
  loadAttemptTrend,
  loadRecentActivity,
  loadResponseTimes,
  loadTrajectory,
  pendingAging,
} from '@/lib/insights';
import { computeStats, hasWork, loadPairs, pendingReviews, type Scope } from '@/lib/metrics';

export const metadata: Metadata = { title: 'متابعة الدورة' };

/** Names of the active supervisors of the given groups (only the groups that are in view). */
async function supervisorNamesByGroup(groupIds: string[]) {
  const map = new Map<string, string[]>();
  if (groupIds.length === 0) return map;
  const rows = await db
    .select({ groupId: groupSupervisors.groupId, name: users.name })
    .from(groupSupervisors)
    .innerJoin(users, eq(users.id, groupSupervisors.supervisorId))
    .where(and(inArray(groupSupervisors.groupId, groupIds), eq(users.isActive, true)));
  for (const r of rows) map.set(r.groupId, [...(map.get(r.groupId) ?? []), r.name]);
  for (const names of map.values()) names.sort((a, b) => a.localeCompare(b, 'ar'));
  return map;
}

export default async function CourseMonitoringPage({ params }: { params: Promise<{ courseId: string }> }) {
  // Each page checks access itself: a layout's redirect does not stop the page from rendering.
  const user = await requireRole('admin', 'supervisor');
  const { courseId } = await params;
  const course = await getStaffViewableCourse(user, courseId);
  if (!course) notFound();

  // The scope comes from the signed-in user only, never from the URL.
  const isAdmin = user.role === 'admin';
  const scope: Scope = isAdmin ? { kind: 'all' } : { kind: 'supervisor', supervisorId: user.id };
  const now = new Date();
  const filters = { courseId: course.id };

  const pairsPromise = loadPairs(scope, filters);
  const [pairs, activity, attemptTrend, trajectory, response, feed, supervisorNames] = await Promise.all([
    pairsPromise,
    loadActivity(scope, filters, 30, now),
    loadAttemptTrend(scope, filters, now),
    loadTrajectory(scope, filters, now),
    loadResponseTimes(scope, filters, 30, now),
    loadRecentActivity(scope, filters, 8),
    pairsPromise.then((rows) => supervisorNamesByGroup([...new Set(rows.map((r) => r.groupId))])),
  ]);

  const studentCount = new Set(pairs.map((r) => r.studentId)).size;
  const groupCount = new Set(pairs.map((r) => r.groupId)).size;
  const assignmentCount = new Set(pairs.map((r) => r.assignmentId).filter((id) => id !== null)).size;

  // With no student in view the counts would read 0 even when the course has groups and assignments, so they are left out.
  const supervisorNote = isAdmin ? '' : 'تُعرض مجموعاتك فقط';
  const countsLine = `الطلاب: ${studentCount} · المجموعات: ${groupCount} · الواجبات المنشورة: ${assignmentCount}`;
  const header = (
    <PageHeader
      title={course.title}
      subtitle={
        studentCount === 0 ? supervisorNote || undefined : countsLine + (supervisorNote ? ` · ${supervisorNote}` : '')
      }
      actions={
        <>
          <LinkButton href={isAdmin ? '/admin' : '/supervisor'}>→ لوحة المتابعة</LinkButton>
          <a href={'/staff/export?course=' + course.id} className="btn btn-secondary">
            ⬇ تصدير إلى Excel
          </a>
          {isAdmin ? <LinkButton href={'/admin/courses/' + course.id}>إدارة الدورة</LinkButton> : null}
        </>
      }
    />
  );

  if (studentCount === 0) {
    return (
      <>
        {header}
        <EmptyState>لا يوجد طلاب في هذه الدورة ضمن نطاق عرضك.</EmptyState>
      </>
    );
  }

  const counts = countStatuses(pairs, now);
  const queue = pendingAging(pairs, now);
  const stats = computeStats(pairs, now);
  const queueNote =
    queue.total > counts.pending ? `منها ${queue.total - counts.pending} لحلول مجتازة أُعيد فتحها` : undefined;

  const assignmentRows = breakdownByAssignment(pairs, now).map((a) => ({
    isDue: a.isDue,
    row: {
      key: a.assignmentId,
      label: a.label,
      href: '/staff/assignments/' + a.assignmentId,
      sublabel:
        'آخر موعد: ' +
        formatDateTime(a.dueAt) +
        (a.avgAttemptsToPass !== null ? ' · المحاولات حتى الاجتياز: ' + formatNumber(a.avgAttemptsToPass, 1) : ''),
      counts: a.counts,
      // A pass rate of a deadline that has not come yet would read as a bold 0%.
      figure: a.isDue ? formatPercent(a.passRate) : '—',
      figureLabel: a.isDue ? 'نسبة الاجتياز' : 'لم يحن موعده',
    },
  }));
  // breakdownByAssignment already sorts by deadline, oldest first; keep that order in both lists.
  const dueRows = assignmentRows.filter((a) => a.isDue).map((a) => a.row);
  const upcomingRows = assignmentRows.filter((a) => !a.isDue).map((a) => a.row);

  const groups = breakdownByGroup(pairs, now);
  // One group: a single card of limited width; two: two columns; more: up to three columns.
  const groupsGridClass =
    groups.length <= 1 ? 'max-w-[28rem]' : groups.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3';
  const gradeBuckets = gradeDistribution(pairs);
  const hasGrades = gradeBuckets.some((b) => b.count > 0);

  // Share of passed solutions that passed on the first attempt (same buckets as the chart).
  const attemptBuckets = attemptsToPass(pairs);
  const passedTotal = attemptBuckets.reduce((sum, b) => sum + b.count, 0);
  const attemptsTakeaway =
    passedTotal > 0
      ? `من الحلول المجتازة، اجتاز ${Math.round(((attemptBuckets[0]?.count ?? 0) / passedTotal) * 100)}% من المحاولة الأولى.`
      : undefined;

  return (
    <ChartTooltips>
      {header}
      <div className="space-y-6">
        <InsightsSummary
          counts={counts}
          queue={queue}
          queueNote={queueNote}
          attempts={attemptTrend}
          activity={activity}
          response={response}
          facts={[
            { label: 'نسبة التسليم', value: formatPercent(stats.submissionRate) },
            { label: 'متوسط الدرجات', value: formatPercent(stats.averageGrade) },
            { label: 'تسليمات متأخرة', value: formatNumber(stats.late, 0) },
          ]}
        />

        <TrajectoryCard points={trajectory} />

        <Card title="تقدّم الواجبات">
          <StatusLegend className="mb-2" />
          {dueRows.length > 0 ? <StatusBarList rows={dueRows} /> : null}
          {dueRows.length > 0 && upcomingRows.length > 0 ? (
            <div className="my-2 flex items-center gap-3" role="separator">
              <span aria-hidden="true" className="h-px flex-1 bg-gray-200" />
              <span className="text-xs text-gray-600">اليوم — ما بعده لم يحن موعده</span>
              <span aria-hidden="true" className="h-px flex-1 bg-gray-200" />
            </div>
          ) : null}
          {upcomingRows.length > 0 ? <StatusBarList rows={upcomingRows} /> : null}
          {dueRows.length === 0 && upcomingRows.length === 0 ? <EmptyState>لا توجد واجبات منشورة بعد.</EmptyState> : null}
        </Card>

        <section aria-labelledby="course-groups-heading">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <h2 id="course-groups-heading" className="text-base font-semibold text-gray-900">
              المجموعات
            </h2>
            <StatusLegend />
          </div>
          <p className="mb-3 text-xs text-gray-500">
            كل مربع طالب في واجب: الصفوف طلاب والأعمدة واجبات مرتّبة حسب الموعد. افتح المجموعة لرؤية الخريطة كاملة.
          </p>
          <div className={'grid gap-4 ' + groupsGridClass}>
            {groups.map((g) => {
              const rows = pairs.filter((r) => r.groupId === g.groupId);
              const pendingCount = rows.filter((r) => hasWork(r) && r.status === 'submitted').length;
              const names = supervisorNames.get(g.groupId) ?? [];
              const facts: { label: string; value: string }[] = [
                { label: 'الإشراف', value: names.length > 0 ? names.join('، ') : 'بدون مشرف' },
                { label: 'الطلاب', value: String(g.students) },
                { label: 'بانتظار المراجعة', value: String(pendingCount) },
                { label: 'زمن الرد المعتاد', value: formatDuration(response.byGroup[g.groupId]?.medianHours) },
              ];
              return (
                <div key={g.groupId} className="card min-w-0 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <a href={'/staff/groups/' + g.groupId} className="link min-w-0 text-sm font-semibold">
                      {g.label}
                    </a>
                    <div className="shrink-0 text-end">
                      <div className="text-xl font-semibold leading-tight text-gray-900">{formatPercent(g.passRate)}</div>
                      <div className="text-[11px] leading-tight text-gray-600">نسبة الاجتياز</div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-start gap-4">
                    <div className="shrink-0">
                      <MiniMap
                        data={buildProgressMap(rows, now)}
                        cell={14}
                        gap={3}
                        ariaLabel={'خريطة تقدّم طلاب ' + g.label + ' في الواجبات'}
                      />
                    </div>
                    <dl className="min-w-0 flex-1 space-y-1 text-xs text-gray-600">
                      {facts.map((f) => (
                        <div key={f.label}>
                          <dt className="inline">{f.label}: </dt>
                          <dd className="inline font-semibold text-gray-900">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div className="mt-3">
                    <ThinSegmentedBar parts={partsFromCounts(g.counts)} title={g.label} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-3">
          <div className="min-w-0 space-y-6 lg:col-span-2">
            <ActivityPulseCard days={activity} />
            <div className={'grid gap-6 ' + (hasGrades ? 'sm:grid-cols-2' : '')}>
              <DistributionCard
                title="عدد المحاولات حتى الاجتياز"
                subtitle="كم محاولة احتاجها كل حل مجتاز"
                buckets={attemptBuckets}
                unit="الحلول المجتازة"
                ariaLabel="توزيع الحلول المجتازة حسب عدد المحاولات"
                takeaway={attemptsTakeaway}
                emptyText="لا توجد حلول مجتازة بعد"
              />
              {hasGrades ? (
                <DistributionCard
                  title="توزيع الدرجات"
                  subtitle="النسبة المئوية للدرجة — للمشرفين والإدارة فقط: الطلاب لا يرون الدرجات"
                  buckets={gradeBuckets}
                  unit="الحلول"
                  ariaLabel="توزيع الدرجات"
                  emptyText="لا توجد درجات بعد"
                />
              ) : null}
            </div>
          </div>
          <div className="min-w-0">
            <FeedCard items={feed} now={now} />
          </div>
        </div>

        <ReviewQueueCard items={pendingReviews(pairs)} now={now} limit={8} />
      </div>
    </ChartTooltips>
  );
}
