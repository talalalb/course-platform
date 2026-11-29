import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, eq } from 'drizzle-orm';
import { ChartTooltips } from '@/components/charts/ChartTooltips';
import { InsightsSummary } from '@/components/insights/InsightsSummary';
import {
  ActivityPulseCard,
  FeedCard,
  ProgressMapCard,
  ReviewQueueCard,
  TrajectoryCard,
} from '@/components/insights/sections';
import { EmptyState, LinkButton, PageHeader } from '@/components/ui';
import { requireRole } from '@/lib/auth/current-user';
import { getStaffViewableGroup } from '@/lib/authz';
import { db } from '@/lib/db';
import { groupSupervisors, users } from '@/lib/db/schema';
import { formatNumber, formatPercent } from '@/lib/format';
import {
  buildProgressMap,
  countStatuses,
  loadActivity,
  loadRecentActivity,
  loadResponseTimes,
  loadTrajectory,
  pendingAging,
  trendOf,
} from '@/lib/insights';
import { computeStats, loadPairs, pendingReviews, type Scope } from '@/lib/metrics';

export const metadata: Metadata = { title: 'متابعة المجموعة' };

export default async function GroupMonitorPage({ params }: { params: Promise<{ groupId: string }> }) {
  // Each page checks access itself: a layout's redirect does not stop the page from rendering.
  const user = await requireRole('admin', 'supervisor');
  const { groupId } = await params;
  const group = await getStaffViewableGroup(user, groupId);
  if (!group) notFound();

  // The scope always comes from the signed-in user, never from the URL.
  const scope: Scope = user.role === 'admin' ? { kind: 'all' } : { kind: 'supervisor', supervisorId: user.id };
  const now = new Date();
  const filters = { courseId: group.courseId, groupId: group.id };

  const [coursePairs, activity, trajectory, response, feed, supervisors] = await Promise.all([
    loadPairs(scope, { courseId: group.courseId }),
    loadActivity(scope, filters, 30, now),
    loadTrajectory(scope, filters, now),
    loadResponseTimes(scope, filters, 30, now),
    loadRecentActivity(scope, filters, 10),
    db
      .select({ id: users.id, name: users.name })
      .from(groupSupervisors)
      .innerJoin(users, eq(users.id, groupSupervisors.supervisorId))
      .where(and(eq(groupSupervisors.groupId, group.id), eq(users.isActive, true)))
      .orderBy(asc(users.name)),
  ]);
  const pairs = coursePairs.filter((r) => r.groupId === group.id);
  const studentCount = new Set(pairs.map((r) => r.studentId)).size;

  const counts = countStatuses(pairs, now);
  const queue = pendingAging(pairs, now);
  const stats = computeStats(pairs, now);
  const map = buildProgressMap(pairs, now);
  const reopened = queue.total - counts.pending;

  const backHref = user.role === 'admin' ? '/admin' : '/supervisor';
  const header = (
    <PageHeader
      title={group.name}
      subtitle={
        <>
          <Link className="link" href={'/staff/courses/' + group.courseId}>
            {group.courseTitle}
          </Link>
          {' · '}
          {supervisors.length > 0 ? supervisors.map((s) => s.name).join('، ') : 'بدون مشرف'}
          {' · '}
          {'الطلاب: ' + formatNumber(studentCount)}
        </>
      }
      actions={
        <>
          <LinkButton href={backHref}>→ لوحة المتابعة</LinkButton>
          {user.role === 'admin' ? <LinkButton href={'/admin/groups/' + group.id}>إدارة المجموعة</LinkButton> : null}
        </>
      }
    />
  );

  if (studentCount === 0) {
    return (
      <>
        {header}
        <EmptyState>لا يوجد طلاب في هذه المجموعة بعد</EmptyState>
      </>
    );
  }

  return (
    <ChartTooltips>
      {header}
      <div className="space-y-6">
        <InsightsSummary
          counts={counts}
          queue={queue}
          queueNote={reopened > 0 ? 'منها ' + formatNumber(reopened) + ' لحلول مجتازة أُعيد فتحها' : undefined}
          attempts={trendOf(activity, 'attempts', 7)}
          activity={activity}
          response={response}
          facts={[
            { label: 'نسبة التسليم', value: formatPercent(stats.submissionRate) },
            { label: 'متوسط الدرجات', value: formatPercent(stats.averageGrade) },
            { label: 'تسليمات متأخرة', value: formatNumber(stats.late) },
          ]}
        />

        <ProgressMapCard data={map} counts={counts} />

        <div className="grid gap-6 lg:grid-cols-2">
          <TrajectoryCard points={trajectory} />
          <ActivityPulseCard days={activity} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <ReviewQueueCard items={pendingReviews(pairs)} now={now} limit={8} showGroup={false} />
          </div>
          <div className="min-w-0">
            <FeedCard items={feed} now={now} />
          </div>
        </div>
      </div>
    </ChartTooltips>
  );
}
