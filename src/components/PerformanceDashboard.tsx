import Link from 'next/link';
import { and, eq, inArray } from 'drizzle-orm';
import { ChartTooltips } from '@/components/charts/ChartTooltips';
import { StatusLegend } from '@/components/charts/Legend';
import { Meter } from '@/components/charts/Meter';
import { INK, SERIES, STATUS_META } from '@/components/charts/palette';
import { StatusBarList, ThinSegmentedBar, partsFromCounts } from '@/components/charts/SegmentedBar';
import { Sparkline } from '@/components/charts/Sparkline';
import { InsightsSummary } from '@/components/insights/InsightsSummary';
import {
  ActivityPulseCard,
  DistributionCard,
  FeedCard,
  ProgressMapCard,
  ReviewQueueCard,
  TrajectoryCard,
} from '@/components/insights/sections';
import { Badge, Card, EmptyState, TableWrap } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth/current-user';
import { db } from '@/lib/db';
import { groupSupervisors, users } from '@/lib/db/schema';
import { formatDateTime, formatDuration, formatNumber, formatPercent } from '@/lib/format';
import type { TrajectoryPoint } from '@/lib/insights-types';
import {
  attemptsToPass,
  breakdownByAssignment,
  breakdownByCourse,
  breakdownByGroup,
  breakdownByStudent,
  buildProgressMap,
  countStatuses,
  loadActivityByCourse,
  loadAttemptTrend,
  loadRecentActivity,
  loadResponseTimes,
  loadTrajectory,
  mergeActivity,
  pendingAging,
} from '@/lib/insights';
import {
  computeStats,
  hasWork,
  loadPairs,
  needsAttention,
  pendingReviews,
  summarizeByAssignment,
  summarizeByGroup,
  summarizeByStudent,
  type Scope,
} from '@/lib/metrics';

/** Days of activity shown in the sparklines and the pulse chart. */
const ACTIVITY_DAYS = 30;
/** Window of the response-time numbers. */
const RESPONSE_WINDOW_DAYS = 30;
/** Longest "needs attention" list. */
const ATTENTION_LIMIT = 8;
/** Rows of the review queue and items of the latest-activity feed beside it. */
const QUEUE_LIMIT = 8;
/** Up to this many groups, each group's progress map is shown on the home page (more live on the group pages). */
const MAX_GROUP_MAPS = 3;
/** A group with more students than this gets a short card instead of its full map on the home page. */
const MAX_MAP_STUDENTS = 40;

const HEADING_CLASS = 'text-base font-semibold text-gray-900';

async function supervisorsByGroup(groupIds: string[]) {
  if (groupIds.length === 0) return new Map<string, { id: string; name: string }[]>();
  const rows = await db
    .select({
      groupId: groupSupervisors.groupId,
      id: users.id,
      name: users.name,
    })
    .from(groupSupervisors)
    .innerJoin(users, eq(users.id, groupSupervisors.supervisorId))
    .where(and(inArray(groupSupervisors.groupId, groupIds), eq(users.isActive, true)));
  const map = new Map<string, { id: string; name: string }[]>();
  for (const r of rows) map.set(r.groupId, [...(map.get(r.groupId) ?? []), { id: r.id, name: r.name }]);
  return map;
}

/**
 * "label: value" facts separated by a middle dot; the values are a little darker than the labels.
 * Each item carries its dot in its own leading padding and the row is pulled back by that padding, so the
 * dot of whatever item starts a line falls outside the clipped box: a wrapped line never starts with a dot.
 */
function FactLine({ facts, tail, className = '' }: { facts: { label: string; value: string }[]; tail?: string; className?: string }) {
  const dot = (
    <span aria-hidden="true" className="absolute start-0 top-0 w-4 text-center text-gray-500">
      ·
    </span>
  );
  const itemClass = 'relative whitespace-nowrap ps-4';
  return (
    <div className={`min-w-0 overflow-hidden ${className}`}>
      <ul className="-ms-4 flex list-none flex-wrap gap-y-0.5 p-0">
        {facts.map((fact) => (
          <li key={fact.label} className={itemClass}>
            {dot}
            {fact.label}:{' '}
            <span className="font-medium tabular-nums text-gray-900">
              <bdi dir="ltr">{fact.value}</bdi>
            </span>
          </li>
        ))}
        {tail ? (
          <li className={itemClass}>
            {dot}
            {tail}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export async function PerformanceDashboard({ scope }: { scope: Scope }) {
  // Second line of defence: the scope must match the person viewing the page.
  const viewer = await getCurrentUser();
  if (!viewer || (scope.kind === 'all' ? viewer.role !== 'admin' : viewer.role !== 'supervisor' || viewer.id !== scope.supervisorId)) {
    return null;
  }
  const isAdmin = scope.kind === 'all';
  const now = new Date();

  // The pairs come first: they tell which groups are in view. The rest is loaded in parallel with one "now".
  // The trajectory is shown only for a single group, and the overall activity is the sum of the per-course series.
  const pairs = await loadPairs(scope);
  const groupIdsInView = [...new Set(pairs.map((r) => r.groupId))];
  const [activityByCourse, attemptTrend, responseTimes, feed, trajectory, supMap] = await Promise.all([
    loadActivityByCourse(scope, ACTIVITY_DAYS, now),
    loadAttemptTrend(scope, {}, now),
    loadResponseTimes(scope, {}, RESPONSE_WINDOW_DAYS, now),
    loadRecentActivity(scope, {}, QUEUE_LIMIT),
    groupIdsInView.length === 1 ? loadTrajectory(scope, {}, now) : Promise.resolve([] as TrajectoryPoint[]),
    supervisorsByGroup(groupIdsInView),
  ]);
  const activity = mergeActivity(Object.values(activityByCourse));

  // Every number below is derived from the same pairs, so the sections agree with each other.
  const counts = countStatuses(pairs, now);
  const queue = pendingAging(pairs, now);
  const overall = computeStats(pairs, now);
  const pending = pendingReviews(pairs);
  const reopened = queue.total - counts.pending;

  const courseRows = breakdownByCourse(pairs, now);
  const groupRows = breakdownByGroup(pairs, now);
  const groupSummaries = summarizeByGroup(pairs, now);
  const studentBreakdowns = breakdownByStudent(pairs, now);
  const studentSummaries = summarizeByStudent(pairs, now);
  const assignmentSummaries = new Map(summarizeByAssignment(pairs, now).map((a) => [a.assignmentId, a]));
  // Newest deadline first.
  const assignmentRows = breakdownByAssignment(pairs, now).sort((a, b) => b.dueAt.getTime() - a.dueAt.getTime());

  const studentKey = (studentId: string, courseId: string) => `${studentId}:${courseId}`;
  const summaryByStudent = new Map(studentSummaries.map((s) => [studentKey(s.studentId, s.courseId), s]));
  const breakdownOfStudent = new Map(studentBreakdowns.map((s) => [s.key, s]));
  const attention = needsAttention(studentSummaries);
  const studentHref = (studentId: string, courseId: string) => `/staff/students/${studentId}?course=${courseId}`;

  // Work waiting for review per course (the same rule as the review queue).
  const queueByCourse = new Map<string, number>();
  for (const row of pairs) {
    if (hasWork(row) && row.status === 'submitted') queueByCourse.set(row.courseId, (queueByCourse.get(row.courseId) ?? 0) + 1);
  }

  // How much the viewer supervises decides the layout: C courses and G groups in view.
  const courseCount = courseRows.length;
  const groupCount = groupRows.length;

  // Supervisor workload (admin view). "Pending" is shared by a group's supervisors (a shared group counts for
  // each of them); "answered" is the number of attempts the supervisor answered in the response window.
  // Groups without any active supervisor are collected apart so their waiting work does not vanish.
  const supervisorRows = new Map<
    string,
    {
      name: string;
      groups: string[];
      studentIds: Set<string>;
      pending: number;
    }
  >();
  let unsupervised: { groups: string[]; students: number; pending: number } | null = null;
  if (isAdmin) {
    const groupLabel = (g: { groupName: string; courseTitle: string }) => (courseCount >= 2 ? `${g.groupName} (${g.courseTitle})` : g.groupName);
    const studentsOfGroup = new Map<string, Set<string>>();
    for (const r of pairs) studentsOfGroup.set(r.groupId, (studentsOfGroup.get(r.groupId) ?? new Set<string>()).add(r.studentId));
    const orphanGroups: typeof groupSummaries = [];
    for (const g of groupSummaries) {
      const supervisors = supMap.get(g.groupId) ?? [];
      if (supervisors.length === 0 && g.pending > 0) orphanGroups.push(g);
      for (const s of supervisors) {
        const row = supervisorRows.get(s.id) ?? { name: s.name, groups: [], studentIds: new Set<string>(), pending: 0 };
        row.groups.push(groupLabel(g));
        for (const id of studentsOfGroup.get(g.groupId) ?? []) row.studentIds.add(id);
        row.pending += g.pending;
        supervisorRows.set(s.id, row);
      }
    }
    if (orphanGroups.length > 0) {
      unsupervised = {
        groups: orphanGroups.map(groupLabel),
        students: new Set(orphanGroups.flatMap((g) => [...(studentsOfGroup.get(g.groupId) ?? [])])).size,
        pending: orphanGroups.reduce((sum, g) => sum + g.pending, 0),
      };
    }
  }
  const maxSupervisorPending = Math.max(0, unsupervised?.pending ?? 0, ...[...supervisorRows.values()].map((s) => s.pending));

  const studentCount = new Set(pairs.map((r) => r.studentId)).size;
  const scopeFacts = isAdmin
    ? [
        { label: 'الطلاب', value: formatNumber(studentCount, 0) },
        { label: 'المجموعات', value: formatNumber(groupRows.length, 0) },
        { label: 'المشرفون', value: formatNumber(supervisorRows.size, 0) },
        { label: 'الدورات', value: formatNumber(courseRows.length, 0) },
      ]
    : [
        { label: 'طلابي', value: formatNumber(studentCount, 0) },
        { label: 'مجموعاتي', value: formatNumber(groupRows.length, 0) },
      ];

  // Supervisor view: how many attempts passed work needed.
  const attemptBuckets = attemptsToPass(pairs);
  const passedWithAttempts = attemptBuckets.reduce((sum, b) => sum + b.count, 0);
  const firstTryShare = passedWithAttempts > 0 ? (attemptBuckets[0].count / passedWithAttempts) * 100 : null;

  // Waiting work with its small meter: yellow like every "pending" mark, on a grey track.
  const pendingCell = (count: number, who: string) => (
    <div className="flex items-center gap-2">
      <span className="w-5 shrink-0 tabular-nums text-gray-900">{formatNumber(count, 0)}</span>
      <div className="w-12 shrink-0">
        <Meter
          value={maxSupervisorPending > 0 ? (count / maxSupervisorPending) * 100 : 0}
          color={STATUS_META.pending.color}
          track={INK.grid}
          label={`بانتظار المراجعة لدى ${who}: ${formatNumber(count, 0)}`}
        />
      </div>
    </div>
  );

  // One group per line, so a long "group (course)" label wraps as a whole instead of word by word.
  const groupsCell = (labels: string[]) => (
    <div className="min-w-[7rem] space-y-1">
      {labels.map((label) => (
        <div key={label}>{label}</div>
      ))}
    </div>
  );

  const toolsRow = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <FactLine facts={scopeFacts} className="text-sm text-gray-600" />
      <a href="/staff/export" className="btn btn-secondary btn-sm">
        ⬇ تصدير إلى Excel
      </a>
    </div>
  );

  // No students at all: the tools row and one message instead of the sections.
  if (pairs.length === 0) {
    return (
      <div className="space-y-6">
        {toolsRow}
        <EmptyState>{isAdmin ? 'لا يوجد طلاب بعد' : 'لا يوجد طلاب في مجموعاتك بعد'}</EmptyState>
      </div>
    );
  }

  const distributionCard = (
    <DistributionCard
      title="عدد المحاولات حتى الاجتياز"
      subtitle="كل عمود هو عدد المحاولات التي احتاجها الحل حتى اجتاز"
      buckets={attemptBuckets}
      unit="الحلول المجتازة"
      ariaLabel="توزيع الحلول المجتازة حسب عدد المحاولات التي احتاجتها حتى الاجتياز"
      takeaway={firstTryShare === null ? undefined : `${formatPercent(firstTryShare)} من الحلول المجتازة اجتازت من المحاولة الأولى.`}
      emptyText="لا توجد حلول مجتازة بعد."
    />
  );

  return (
    <ChartTooltips>
      <div className="space-y-6">
        {/* 0) Tools row */}
        {toolsRow}

        {/* 1) Summary band */}
        <InsightsSummary
          counts={counts}
          queue={queue}
          queueNote={reopened > 0 ? `منها ${formatNumber(reopened, 0)} لحلول مجتازة أُعيد فتحها` : undefined}
          attempts={attemptTrend}
          activity={activity}
          response={responseTimes}
          facts={[
            {
              label: 'نسبة التسليم',
              value: formatPercent(overall.submissionRate),
            },
            {
              label: 'متوسط الدرجات',
              value: formatPercent(overall.averageGrade),
            },
            { label: 'تسليمات متأخرة', value: formatNumber(overall.late, 0) },
          ]}
        />

        {/* 1b) Progress maps: one per group while the viewer has only a few groups */}
        {groupCount <= MAX_GROUP_MAPS ? (
          <div className="space-y-6">
            {groupRows.map((g) =>
              g.students > MAX_MAP_STUDENTS ? (
                <div key={g.groupId} className="card p-4">
                  <Link className="link" href={'/staff/groups/' + g.groupId}>
                    {g.label}
                  </Link>
                  <p className="mt-1 text-sm text-gray-600">مجموعة كبيرة — افتح صفحة المجموعة لرؤية خريطة التقدّم كاملة.</p>
                </div>
              ) : (
                <ProgressMapCard
                  key={g.groupId}
                  title={
                    <>
                      <Link className="link" href={'/staff/groups/' + g.groupId}>
                        {'خريطة التقدّم — ' + g.label}
                      </Link>
                      {courseCount >= 2 ? <span className="font-normal text-gray-600">{' · ' + g.courseTitle}</span> : null}
                    </>
                  }
                  data={buildProgressMap(
                    pairs.filter((r) => r.groupId === g.groupId),
                    now,
                  )}
                  counts={g.counts}
                  courseId={g.courseId}
                />
              ),
            )}
          </div>
        ) : null}

        {/* 2) Courses (only when there is something to compare) */}
        {courseCount >= 2 ? (
          <section aria-labelledby="dashboard-courses">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 id="dashboard-courses" className={HEADING_CLASS}>
                الدورات
              </h2>
              <StatusLegend />
            </div>
            <div className={courseCount === 2 ? 'grid gap-4 md:grid-cols-2' : 'grid gap-4 md:grid-cols-2 xl:grid-cols-3'}>
              {courseRows.map((course) => {
                const attempts = (activityByCourse[course.courseId] ?? []).map((d) => d.attempts);
                const attemptsTotal = attempts.reduce((sum, n) => sum + n, 0);
                const facts = [
                  { label: 'الطلاب', value: formatNumber(course.students, 0) },
                  { label: 'المجموعات', value: formatNumber(course.groups, 0) },
                  {
                    label: 'الواجبات',
                    value: formatNumber(course.assignments, 0),
                  },
                ];
                return (
                  <article key={course.courseId} className="card p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h3 className="text-sm leading-6">
                          <Link className="link" href={'/staff/courses/' + course.courseId}>
                            {course.label}
                          </Link>
                        </h3>
                        <FactLine facts={facts} tail={isAdmin ? undefined : 'مجموعاتك فقط'} className="mt-1 text-xs text-gray-600" />
                      </div>
                      <div className="shrink-0 text-end">
                        <div className="text-2xl font-semibold leading-7 tabular-nums text-gray-900">{formatPercent(course.passRate)}</div>
                        <div className="text-[11px] text-gray-600">نسبة الاجتياز</div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <ThinSegmentedBar parts={partsFromCounts(course.counts)} title={course.label} />
                    </div>

                    <div className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 text-xs text-gray-600">
                      <div className="flex items-center gap-2">
                        <Sparkline
                          values={attempts.length > 0 ? attempts : new Array<number>(ACTIVITY_DAYS).fill(0)}
                          width={96}
                          height={28}
                          accent={SERIES.attempts}
                          ariaLabel={`المحاولات اليومية في ${course.label} خلال آخر 30 يومًا، والأيام السبعة الأخيرة مميّزة`}
                        />
                        <span>
                          محاولات آخر 30 يومًا:{' '}
                          <span className="font-medium tabular-nums text-gray-900">{formatNumber(attemptsTotal, 0)}</span>
                        </span>
                      </div>
                      <div className="whitespace-nowrap">
                        بانتظار المراجعة:{' '}
                        <span className="font-medium tabular-nums text-gray-900">
                          {formatNumber(queueByCourse.get(course.courseId) ?? 0, 0)}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* 3) Groups compared (or, with a single group, its trajectory) + activity pulse */}
        <div className="grid gap-6 lg:grid-cols-2">
          {groupCount >= 2 ? (
            <Card title="مقارنة المجموعات">
              <StatusBarList
                emptyText="لا توجد مجموعات بها طلاب."
                rows={groupRows.map((g) => {
                  const names = (supMap.get(g.groupId) ?? []).map((s) => s.name).join('، ');
                  return {
                    key: g.groupId,
                    label: g.label,
                    sublabel: `${g.courseTitle} · ${names || 'بدون مشرف'}`,
                    href: '/staff/groups/' + g.groupId,
                    counts: g.counts,
                    figure: formatPercent(g.passRate),
                    figureLabel: 'نسبة الاجتياز',
                  };
                })}
              />
            </Card>
          ) : (
            <TrajectoryCard points={trajectory} />
          )}
          <ActivityPulseCard days={activity} />
        </div>

        {/* 4) Review queue + latest activity */}
        <div className="grid gap-6 lg:grid-cols-3">
          {/* The inner grid stretches the card to the height of its neighbour. */}
          <div className="grid lg:col-span-2">
            <ReviewQueueCard items={pending} now={now} limit={QUEUE_LIMIT} showCourse={courseCount >= 2} />
          </div>
          <FeedCard items={feed} now={now} showCourse={courseCount >= 2} />
        </div>

        {/* 5) Students who need attention + supervisors (admin) or attempts to pass (supervisor) */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="طلاب يحتاجون متابعة">
            {attention.length === 0 ? (
              <EmptyState>
                لا يوجد طلاب متأخرون أو بمتوسط أقل من <bdi dir="ltr">60%</bdi>.
              </EmptyState>
            ) : (
              <>
                <StatusBarList
                  rows={attention.slice(0, ATTENTION_LIMIT).map((s) => {
                    const key = studentKey(s.studentId, s.courseId);
                    const breakdown = breakdownOfStudent.get(key);
                    const reason =
                      s.missing > 0 ? `لم يُسلَّم: ${formatNumber(s.missing, 0)}` : `متوسط الدرجات: \u2066${formatPercent(s.averageGrade)}\u2069`;
                    return {
                      key,
                      label: s.studentName,
                      sublabel: courseCount >= 2 ? `${s.groupName} · ${s.courseTitle} · ${reason}` : `${s.groupName} · ${reason}`,
                      href: studentHref(s.studentId, s.courseId),
                      counts: breakdown?.counts ?? countStatuses([], now),
                      figure: formatPercent(breakdown?.passRate ?? null),
                      figureLabel: 'نسبة الاجتياز',
                    };
                  })}
                />
                {attention.length > ATTENTION_LIMIT ? (
                  <p className="mt-2 text-xs text-gray-500">
                    {'يُعرض ' + ATTENTION_LIMIT + ' من ' + attention.length + '، الأكثر تأخراً أولاً.'}
                  </p>
                ) : null}
              </>
            )}
          </Card>

          {isAdmin ? (
            <div className="space-y-6">
              <Card title="المشرفون">
                {supervisorRows.size === 0 && !unsupervised ? (
                  <EmptyState>لم يُربط أي مشرف بمجموعة بعد.</EmptyState>
                ) : (
                  <>
                    <TableWrap>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>المشرف</th>
                            <th>المجموعات</th>
                            <th>الطلاب</th>
                            <th className="whitespace-normal!">بانتظار المراجعة</th>
                            <th className="whitespace-normal!">{`ردّ عليها (${RESPONSE_WINDOW_DAYS} يومًا)`}</th>
                            <th className="whitespace-normal!">زمن الرد المعتاد</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...supervisorRows.entries()].map(([id, s]) => (
                            <tr key={id}>
                              <td className="whitespace-nowrap font-medium text-gray-900">{s.name}</td>
                              <td className="text-xs">{groupsCell(s.groups)}</td>
                              <td className="tabular-nums">{formatNumber(s.studentIds.size, 0)}</td>
                              <td>{pendingCell(s.pending, s.name)}</td>
                              <td className="tabular-nums">{formatNumber(responseTimes.byResponder[id]?.answered ?? 0, 0)}</td>
                              <td className="whitespace-nowrap">{formatDuration(responseTimes.byResponder[id]?.medianHours)}</td>
                            </tr>
                          ))}
                          {unsupervised ? (
                            <tr>
                              <td className="whitespace-nowrap font-medium text-gray-900">بدون مشرف</td>
                              <td className="text-xs">{groupsCell(unsupervised.groups)}</td>
                              <td className="tabular-nums">{formatNumber(unsupervised.students, 0)}</td>
                              <td>{pendingCell(unsupervised.pending, 'مجموعات بلا مشرف')}</td>
                              <td>—</td>
                              <td>—</td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </TableWrap>
                    <p className="mt-3 text-xs text-gray-500">
                      زمن الرد: الوسيط بين رفع المحاولة وأول ردّ خلال آخر {RESPONSE_WINDOW_DAYS} يومًا
                    </p>
                    <p className="mt-1 text-xs text-gray-500">ما ينتظر في مجموعة يشرف عليها أكثر من مشرف يُحسب لكل منهم.</p>
                  </>
                )}
              </Card>
              {distributionCard}
            </div>
          ) : (
            distributionCard
          )}
        </div>

        {/* 6) Detailed tables */}
        <Card title="الواجبات">
          {assignmentRows.length === 0 ? (
            <EmptyState>لا توجد واجبات منشورة.</EmptyState>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>الواجب</th>
                    <th>آخر موعد</th>
                    <th>التقدّم</th>
                    <th>مجتاز</th>
                    <th>المحاولات حتى الاجتياز</th>
                    <th>المتوسط</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {assignmentRows.map((a) => (
                    <tr key={a.assignmentId}>
                      {/* A floor for the title so a phone does not break it into one word per line. */}
                      <td className="min-w-[11rem]">
                        <div className="font-medium text-gray-900">{a.label}</div>
                        <div className="text-xs text-gray-500">{a.sublabel}</div>
                      </td>
                      <td className="whitespace-nowrap text-xs">
                        {formatDateTime(a.dueAt)}
                        {a.dueAt > now ? (
                          <div>
                            <Badge tone="gray">مفتوح</Badge>
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div className="min-w-[9rem]">
                          <ThinSegmentedBar parts={partsFromCounts(a.counts)} title={a.label} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap tabular-nums">
                        {formatNumber(a.counts.passed, 0)} من {formatNumber(a.counts.total - a.counts.upcoming, 0)}
                      </td>
                      <td className="tabular-nums">{a.avgAttemptsToPass === null ? '—' : a.avgAttemptsToPass.toFixed(1)}</td>
                      <td className="tabular-nums">{formatPercent(assignmentSummaries.get(a.assignmentId)?.averageGrade)}</td>
                      <td>
                        <Link className="link text-xs" href={`/staff/assignments/${a.assignmentId}`}>
                          الحلول
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        <Card title={isAdmin ? 'أداء الطلاب' : 'أداء طلابي'}>
          {studentBreakdowns.length === 0 ? (
            <EmptyState>لا يوجد طلاب بعد.</EmptyState>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>الطالب</th>
                    <th>المجموعة</th>
                    <th>التقدّم</th>
                    <th>مجتاز</th>
                    <th>لم يُسلَّم</th>
                    <th>متأخر</th>
                    <th>المتوسط</th>
                  </tr>
                </thead>
                <tbody>
                  {studentBreakdowns.map((s) => {
                    const summary = summaryByStudent.get(s.key);
                    const missing = summary?.missing ?? s.counts.missing;
                    return (
                      <tr key={s.key}>
                        <td className="whitespace-nowrap">
                          <Link className="link" href={studentHref(s.studentId, s.courseId)}>
                            {s.label}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap text-xs">
                          {s.groupName}
                          <div className="text-gray-500">{s.sublabel}</div>
                        </td>
                        <td>
                          <div className="min-w-[9rem]">
                            <ThinSegmentedBar parts={partsFromCounts(s.counts)} title={s.label} />
                          </div>
                        </td>
                        <td className="whitespace-nowrap tabular-nums">
                          {formatNumber(s.counts.passed, 0)} من {formatNumber(s.counts.total - s.counts.upcoming, 0)}
                        </td>
                        <td className="tabular-nums">{missing > 0 ? <Badge tone="red">{formatNumber(missing, 0)}</Badge> : 0}</td>
                        <td className="tabular-nums">{formatNumber(summary?.late ?? 0, 0)}</td>
                        <td className="tabular-nums">{formatPercent(summary?.averageGrade)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>
    </ChartTooltips>
  );
}
