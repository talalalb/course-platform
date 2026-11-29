/**
 * Data layer of the visual dashboards: turns the (student, assignment) pairs of `metrics.ts` and a few
 * time-based queries into the shapes of `insights-types.ts`.
 *
 * Privacy: everything here is staff-only. Every loader works on the same population as `loadPairs`:
 * current memberships of active students, published assignments only, and for a supervisor only the
 * groups they supervise. The text of notes is never selected.
 *
 * The SQL is written by hand with explicit table aliases (gs, u, g, c, a, s, sa, e), like `metrics.ts`.
 */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { hasWork, type PairRow, type Scope } from '@/lib/metrics';
import { appTimeZone } from '@/lib/time';
import type {
  ActivityItem,
  AssignmentBreakdown,
  Breakdown,
  Bucket,
  CourseBreakdown,
  DayActivity,
  GroupBreakdown,
  MapCell,
  PendingAging,
  ProgressMapData,
  ResponseStats,
  ResponseTimes,
  StatusCounts,
  StudentBreakdown,
  TrajectoryPoint,
  Trend,
  WorkStatus,
} from '@/lib/insights-types';

export type InsightFilters = { courseId?: string; groupId?: string };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Longest trajectory returned; older days are folded into the first point. */
const MAX_TRAJECTORY_DAYS = 120;

// ---------------------------------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------------------------------

/** State of one pair; null for the placeholder row of a student whose course has no assignment yet. */
export function workStatus(row: PairRow, now: Date = new Date()): WorkStatus | null {
  if (row.assignmentId === null) return null;
  if (row.isPassed) return 'passed';
  if (hasWork(row)) return row.status === 'submitted' ? 'pending' : 'reviewed';
  return row.dueAt !== null && row.dueAt.getTime() <= now.getTime() ? 'missing' : 'upcoming';
}

export function emptyCounts(): StatusCounts {
  return { passed: 0, reviewed: 0, pending: 0, missing: 0, upcoming: 0, total: 0 };
}

export function countStatuses(rows: PairRow[], now: Date = new Date()): StatusCounts {
  const counts = emptyCounts();
  for (const r of rows) {
    const status = workStatus(r, now);
    if (status === null) continue;
    counts[status] += 1;
    counts.total += 1;
  }
  return counts;
}

/** passed / (total - upcoming) as 0..100; null when nothing is due or started. */
export function passRateOf(counts: StatusCounts): number | null {
  const base = counts.total - counts.upcoming;
  return base > 0 ? (counts.passed / base) * 100 : null;
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  return map;
}

const byText = (a: string, b: string) => a.localeCompare(b, 'ar');

function breakdownOf(key: string, label: string, sublabel: string | undefined, list: PairRow[], now: Date): Breakdown {
  const counts = countStatuses(list, now);
  return {
    key,
    label,
    ...(sublabel === undefined ? {} : { sublabel }),
    counts,
    students: new Set(list.map((r) => r.studentId)).size,
    passRate: passRateOf(counts),
  };
}

export function breakdownByCourse(rows: PairRow[], now: Date = new Date()): CourseBreakdown[] {
  return [...groupBy(rows, (r) => r.courseId).values()]
    .map((list) => {
      const first = list[0];
      return {
        ...breakdownOf(first.courseId, first.courseTitle, undefined, list, now),
        courseId: first.courseId,
        groups: new Set(list.map((r) => r.groupId)).size,
        assignments: new Set(list.filter((r) => r.assignmentId !== null).map((r) => r.assignmentId)).size,
      };
    })
    .sort((a, b) => byText(a.label, b.label));
}

export function breakdownByGroup(rows: PairRow[], now: Date = new Date()): GroupBreakdown[] {
  return [...groupBy(rows, (r) => r.groupId).values()]
    .map((list) => {
      const first = list[0];
      return {
        ...breakdownOf(first.groupId, first.groupName, first.courseTitle, list, now),
        groupId: first.groupId,
        courseId: first.courseId,
        courseTitle: first.courseTitle,
      };
    })
    .sort((a, b) => byText(a.courseTitle, b.courseTitle) || byText(a.label, b.label));
}

/**
 * Attempts a passed thread needed: those uploaded up to the pass. Attempts that arrive later on a thread
 * staff reopened are revisions of passed work and are not counted.
 */
function attemptsUntilPass(row: PairRow): number {
  return Math.max(1, row.passedAttempts ?? row.attempts);
}

export function breakdownByAssignment(rows: PairRow[], now: Date = new Date()): AssignmentBreakdown[] {
  const withAssignment = rows.filter((r) => r.assignmentId !== null && r.dueAt !== null);
  return [...groupBy(withAssignment, (r) => r.assignmentId as string).values()]
    .map((list) => {
      const first = list[0];
      const dueAt = first.dueAt as Date;
      const passedAttempts = list.filter((r) => r.isPassed && r.attempts > 0).map(attemptsUntilPass);
      return {
        ...breakdownOf(first.assignmentId as string, first.assignmentTitle ?? '', first.courseTitle, list, now),
        assignmentId: first.assignmentId as string,
        courseId: first.courseId,
        dueAt,
        isDue: dueAt.getTime() <= now.getTime(),
        avgAttemptsToPass:
          passedAttempts.length > 0 ? passedAttempts.reduce((sum, n) => sum + n, 0) / passedAttempts.length : null,
      };
    })
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || byText(a.label, b.label));
}

/** One entry per (student, course): a student who follows two courses appears twice. */
export function breakdownByStudent(rows: PairRow[], now: Date = new Date()): StudentBreakdown[] {
  return [...groupBy(rows, (r) => `${r.studentId}:${r.courseId}`).values()]
    .map((list) => {
      const first = list[0];
      return {
        ...breakdownOf(`${first.studentId}:${first.courseId}`, first.studentName, first.courseTitle, list, now),
        studentId: first.studentId,
        courseId: first.courseId,
        groupId: first.groupId,
        groupName: first.groupName,
      };
    })
    .sort((a, b) => byText(a.label, b.label) || byText(a.sublabel ?? '', b.sublabel ?? ''));
}

/** Students × assignments grid. Give it the rows of ONE course (typically one group). */
export function buildProgressMap(rows: PairRow[], now: Date = new Date()): ProgressMapData {
  const assignmentRows = new Map<string, PairRow>();
  for (const r of rows) {
    if (r.assignmentId !== null && r.dueAt !== null && !assignmentRows.has(r.assignmentId)) assignmentRows.set(r.assignmentId, r);
  }
  const assignments = [...assignmentRows.values()]
    .map((r) => {
      const dueAt = r.dueAt as Date;
      return { id: r.assignmentId as string, title: r.assignmentTitle ?? '', dueAt, isDue: dueAt.getTime() <= now.getTime() };
    })
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || byText(a.title, b.title));

  const mapRows = [...groupBy(rows, (r) => r.studentId).values()]
    .map((list) => {
      const first = list[0];
      const byAssignment = new Map<string, PairRow>();
      for (const r of list) if (r.assignmentId !== null) byAssignment.set(r.assignmentId, r);
      const cells = assignments.map((a): MapCell => {
        const r = byAssignment.get(a.id);
        const status = r ? workStatus(r, now) : null;
        if (!r || status === null) {
          // Only possible when the rows mix several courses; keeps the grid rectangular.
          return { status: a.isDue ? 'missing' : 'upcoming', attempts: 0, isLate: false, closed: false, submissionId: null };
        }
        const worked = hasWork(r);
        return {
          status,
          attempts: r.attempts,
          isLate: worked && Boolean(r.isLate),
          closed: r.participation === 'closed' && status !== 'passed',
          submissionId: worked ? r.submissionId : null,
        };
      });
      const counts = countStatuses(list, now);
      return { studentId: first.studentId, studentName: first.studentName, cells, counts, passRate: passRateOf(counts) };
    })
    .sort((a, b) => byText(a.studentName, b.studentName));

  return { assignments, rows: mapRows };
}

/** Passed work by the number of attempts it took. Always five buckets: 1, 2, 3, 4, 5+. */
export function attemptsToPass(rows: PairRow[]): Bucket[] {
  const buckets: Bucket[] = ['1', '2', '3', '4', '5+'].map((key) => ({ key, label: key, count: 0 }));
  for (const r of rows) {
    if (r.assignmentId === null || !r.isPassed || r.attempts < 1) continue;
    buckets[Math.min(attemptsUntilPass(r), 5) - 1].count += 1;
  }
  return buckets;
}

const GRADE_BUCKETS: { key: string; label: string; from: number }[] = [
  { key: 'lt50', label: 'أقل من 50', from: -Infinity },
  { key: '50', label: '50–59', from: 50 },
  { key: '60', label: '60–69', from: 60 },
  { key: '70', label: '70–79', from: 70 },
  { key: '80', label: '80–89', from: 80 },
  { key: '90', label: '90–100', from: 90 },
];

/**
 * Graded work by grade / max score in percent. Empty when nothing is graded. The labels carry no percent
 * sign (a sign next to a range flips its direction in right-to-left text); the chart names the unit.
 */
export function gradeDistribution(rows: PairRow[]): Bucket[] {
  const buckets: Bucket[] = GRADE_BUCKETS.map(({ key, label }) => ({ key, label, count: 0 }));
  let graded = 0;
  for (const r of rows) {
    if (r.assignmentId === null || r.grade === null || !r.maxScore) continue;
    const pct = (r.grade / r.maxScore) * 100;
    let index = 0;
    for (let i = 1; i < GRADE_BUCKETS.length; i += 1) if (pct >= GRADE_BUCKETS[i].from) index = i;
    buckets[index].count += 1;
    graded += 1;
  }
  return graded > 0 ? buckets : [];
}

/**
 * The review queue by the age of its latest attempt. Same queue as `pendingReviews` in metrics.ts: every
 * thread whose latest attempt waits for staff, including a passed thread that staff reopened (such a pair
 * counts as 'passed' in the status split, so the queue can be larger than the 'pending' count).
 */
export function pendingAging(rows: PairRow[], now: Date = new Date()): PendingAging {
  const buckets: Bucket[] = [
    { key: 'lt1', label: 'أقل من يوم', count: 0 },
    { key: 'd1_2', label: '1–2 يوم', count: 0 },
    { key: 'd3_6', label: '3–6 أيام', count: 0 },
    { key: 'd7p', label: '7 أيام فأكثر', count: 0 },
  ];
  let total = 0;
  let oldestHours: number | null = null;
  for (const r of rows) {
    if (r.assignmentId === null || !hasWork(r) || r.status !== 'submitted') continue;
    const hours = r.submittedAt ? Math.max(0, (now.getTime() - r.submittedAt.getTime()) / HOUR_MS) : 0;
    const index = hours < 24 ? 0 : hours < 72 ? 1 : hours < 168 ? 2 : 3;
    buckets[index].count += 1;
    total += 1;
    if (oldestHours === null || hours > oldestHours) oldestHours = hours;
  }
  return { buckets, total, oldestHours };
}

/** Sum of the last `span` days against the `span` days before them. */
export function trendOf(days: DayActivity[], pick: 'attempts' | 'responses', span = 7): Trend {
  const size = Math.max(1, Math.floor(span));
  const sum = (list: DayActivity[]) => list.reduce((total, d) => total + d[pick], 0);
  const current = sum(days.slice(-size));
  const previous = sum(days.slice(-2 * size, -size));
  return { current, previous, changePct: previous === 0 ? null : ((current - previous) / previous) * 100 };
}

/** Sums several daily series day by day (they cover the same days); ordered by day ascending, [] for no series. */
export function mergeActivity(series: DayActivity[][]): DayActivity[] {
  const byDay = new Map<string, DayActivity>();
  for (const list of series) {
    for (const d of list) {
      const entry = byDay.get(d.day);
      if (entry) {
        entry.attempts += d.attempts;
        entry.responses += d.responses;
      } else {
        byDay.set(d.day, { day: d.day, attempts: d.attempts, responses: d.responses });
      }
    }
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------------
// Calendar days in the app time zone
// ---------------------------------------------------------------------------------------------------

/** 'YYYY-MM-DD' of the instant in the given time zone. */
function dayInZone(date: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dayToUtcMs(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function addDays(day: string, delta: number): string {
  return new Date(dayToUtcMs(day) + delta * DAY_MS).toISOString().slice(0, 10);
}

/** Every day from `first` to `last`, both included. */
function dayRange(first: string, last: string): string[] {
  const count = Math.round((dayToUtcMs(last) - dayToUtcMs(first)) / DAY_MS) + 1;
  return Array.from({ length: Math.max(0, count) }, (_, i) => addDays(first, i));
}

// ---------------------------------------------------------------------------------------------------
// Shared SQL: the population every loader works on
// ---------------------------------------------------------------------------------------------------

/** Current memberships (gs) of students (u). Always combined with `memberWhere`. */
const MEMBERS = sql`group_students gs JOIN users u ON u.id = gs.student_id`;

/** Threads (s) of those members on published assignments (a) of the membership's own course. */
const THREADS = sql`
  JOIN assignments a ON a.course_id = gs.course_id AND a.is_published
  JOIN submissions s ON s.assignment_id = a.id AND s.student_id = gs.student_id`;

/** Who is in scope: active students, the supervisor's own groups, and the optional filters. */
function memberWhere(scope: Scope, filters: InsightFilters = {}): SQL {
  const conditions: SQL[] = [sql`u.is_active`];
  if (scope.kind === 'supervisor') {
    conditions.push(sql`gs.group_id IN (SELECT gsup.group_id FROM group_supervisors gsup WHERE gsup.supervisor_id = ${scope.supervisorId})`);
  }
  if (filters.courseId) conditions.push(sql`gs.course_id = ${filters.courseId}`);
  if (filters.groupId) conditions.push(sql`gs.group_id = ${filters.groupId}`);
  return sql.join(conditions, sql` AND `);
}

const toDate = (v: Date | string) => (v instanceof Date ? v : new Date(v));

// ---------------------------------------------------------------------------------------------------
// Activity per day
// ---------------------------------------------------------------------------------------------------

type ActivityRow = { course_id: string; day: string; attempts: number; responses: number };

/** Attempts and staff answers per (course, calendar day) between two days of the app time zone. */
async function activityRows(scope: Scope, filters: InsightFilters, firstDay: string, lastDay: string): Promise<ActivityRow[]> {
  const tz = appTimeZone();
  const where = memberWhere(scope, filters);
  // Local midnight of the first day and of the day after the last one, as instants.
  const from = sql`(${firstDay}::date::timestamp AT TIME ZONE ${tz}::text)`;
  const until = sql`((${lastDay}::date + 1)::timestamp AT TIME ZONE ${tz}::text)`;
  const result = await db.execute<ActivityRow>(sql`
    SELECT x.course_id, x.day, sum(x.attempts)::int AS attempts, sum(x.responses)::int AS responses
    FROM (
      SELECT gs.course_id, to_char(sa.submitted_at AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') AS day, 1 AS attempts, 0 AS responses
      FROM ${MEMBERS}${THREADS}
      JOIN submission_attempts sa ON sa.submission_id = s.id
      WHERE ${where} AND sa.submitted_at >= ${from} AND sa.submitted_at < ${until}
      UNION ALL
      SELECT gs.course_id, to_char(e.created_at AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') AS day, 0 AS attempts, 1 AS responses
      FROM ${MEMBERS}${THREADS}
      JOIN submission_events e ON e.submission_id = s.id AND e.kind IN ('feedback', 'passed')
      WHERE ${where} AND e.created_at >= ${from} AND e.created_at < ${until}
    ) x
    GROUP BY x.course_id, x.day
  `);
  return result.rows.map((r) => ({ course_id: r.course_id, day: r.day, attempts: Number(r.attempts), responses: Number(r.responses) }));
}

function lastDays(days: number, now: Date): string[] {
  const count = Math.max(1, Math.floor(days));
  const today = dayInZone(now, appTimeZone());
  return dayRange(addDays(today, -(count - 1)), today);
}

function zeroSeries(days: string[]): Map<string, DayActivity> {
  return new Map(days.map((day) => [day, { day, attempts: 0, responses: 0 }]));
}

/** The last `days` calendar days ending today, oldest first, zero-filled. */
export async function loadActivity(
  scope: Scope,
  filters: InsightFilters = {},
  days = 30,
  now: Date = new Date(),
): Promise<DayActivity[]> {
  const range = lastDays(days, now);
  const series = zeroSeries(range);
  for (const r of await activityRows(scope, filters, range[0], range[range.length - 1])) {
    const entry = series.get(r.day);
    if (!entry) continue;
    entry.attempts += r.attempts;
    entry.responses += r.responses;
  }
  return [...series.values()];
}

/** The same series for every course that has students in scope, keyed by course id. */
export async function loadActivityByCourse(scope: Scope, days = 30, now: Date = new Date()): Promise<Record<string, DayActivity[]>> {
  const range = lastDays(days, now);
  const [courses, rows] = await Promise.all([
    db.execute<{ course_id: string }>(sql`SELECT DISTINCT gs.course_id FROM ${MEMBERS} WHERE ${memberWhere(scope)}`),
    activityRows(scope, {}, range[0], range[range.length - 1]),
  ]);
  const byCourse = new Map<string, Map<string, DayActivity>>();
  for (const c of courses.rows) byCourse.set(c.course_id, zeroSeries(range));
  for (const r of rows) {
    const entry = byCourse.get(r.course_id)?.get(r.day);
    if (!entry) continue;
    entry.attempts += r.attempts;
    entry.responses += r.responses;
  }
  const out: Record<string, DayActivity[]> = {};
  for (const [courseId, series] of byCourse) out[courseId] = [...series.values()];
  return out;
}

/**
 * Attempts of the last `spanDays` × 24 hours against the same length of time just before: current counts
 * the attempts uploaded in (now - span, now], previous those in (now - 2 × span, now - span]. Both windows
 * have the same length whatever the hour, unlike a sum of calendar days whose last day is still running.
 */
export async function loadAttemptTrend(
  scope: Scope,
  filters: InsightFilters = {},
  now: Date = new Date(),
  spanDays = 7,
): Promise<Trend> {
  const spanMs = spanDays * DAY_MS;
  const nowTs = sql`${now.toISOString()}::timestamptz`;
  const middleTs = sql`${new Date(now.getTime() - spanMs).toISOString()}::timestamptz`;
  const fromTs = sql`${new Date(now.getTime() - 2 * spanMs).toISOString()}::timestamptz`;
  const result = await db.execute<{ current: number; previous: number }>(sql`
    SELECT (count(*) FILTER (WHERE sa.submitted_at > ${middleTs}))::int AS current,
           (count(*) FILTER (WHERE sa.submitted_at <= ${middleTs}))::int AS previous
    FROM ${MEMBERS}${THREADS}
    JOIN submission_attempts sa ON sa.submission_id = s.id
    WHERE ${memberWhere(scope, filters)} AND sa.submitted_at > ${fromTs} AND sa.submitted_at <= ${nowTs}
  `);
  const current = Number(result.rows[0]?.current ?? 0);
  const previous = Number(result.rows[0]?.previous ?? 0);
  return { current, previous, changePct: previous === 0 ? null : ((current - previous) / previous) * 100 };
}

// ---------------------------------------------------------------------------------------------------
// Cumulative trajectory
// ---------------------------------------------------------------------------------------------------

/**
 * Cumulative due / submitted / passed per day over every student × published-assignment pair in scope.
 * Nothing after `now` is counted, so the last point equals the current numbers (a deadline later today
 * is not due yet).
 */
export async function loadTrajectory(scope: Scope, filters: InsightFilters = {}, now: Date = new Date()): Promise<TrajectoryPoint[]> {
  const tz = appTimeZone();
  const nowTs = sql`${now.toISOString()}::timestamptz`;
  const result = await db.execute<{ kind: 'due' | 'submitted' | 'passed'; day: string; n: number }>(sql`
    WITH pairs AS (
      SELECT to_char(a.due_at AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') AS due_day,
             a.due_at <= ${nowTs} AS due_now,
             CASE WHEN fa.first_at <= ${nowTs}
                  THEN to_char(fa.first_at AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') END AS first_day,
             CASE WHEN s.is_passed AND COALESCE(s.passed_at, s.submitted_at) <= ${nowTs}
                  THEN to_char(COALESCE(s.passed_at, s.submitted_at) AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') END AS passed_day
      FROM ${MEMBERS}
      JOIN assignments a ON a.course_id = gs.course_id AND a.is_published
      LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = gs.student_id
      LEFT JOIN LATERAL (
        SELECT min(sa.submitted_at) AS first_at FROM submission_attempts sa WHERE sa.submission_id = s.id
      ) fa ON true
      WHERE ${memberWhere(scope, filters)}
    )
    SELECT 'due' AS kind, p.due_day AS day, (count(*) FILTER (WHERE p.due_now))::int AS n FROM pairs p GROUP BY p.due_day
    UNION ALL
    SELECT 'submitted' AS kind, p.first_day AS day, count(*)::int AS n FROM pairs p WHERE p.first_day IS NOT NULL GROUP BY p.first_day
    UNION ALL
    SELECT 'passed' AS kind, p.passed_day AS day, count(*)::int AS n FROM pairs p WHERE p.passed_day IS NOT NULL GROUP BY p.passed_day
  `);

  const perDay = { due: new Map<string, number>(), submitted: new Map<string, number>(), passed: new Map<string, number>() };
  for (const r of result.rows) perDay[r.kind].set(r.day, (perDay[r.kind].get(r.day) ?? 0) + Number(r.n));
  // Every pair has a deadline, so no 'due' row means the population has no assignments.
  if (perDay.due.size === 0) return [];

  const earliest = (days: Iterable<string>) => [...days].sort()[0] as string | undefined;
  const today = dayInZone(now, tz);
  let first = addDays(earliest(perDay.due.keys()) as string, -7);
  const firstAttempt = earliest(perDay.submitted.keys());
  if (firstAttempt !== undefined && firstAttempt < first) first = firstAttempt;
  if (first > today) first = today;
  const days = dayRange(first, today).slice(-MAX_TRAJECTORY_DAYS);

  // Values stay cumulative from the very beginning even when the series is cut to its last days.
  const totals = { due: 0, submitted: 0, passed: 0 };
  for (const kind of ['due', 'submitted', 'passed'] as const) {
    for (const [day, n] of perDay[kind]) if (day < days[0]) totals[kind] += n;
  }
  return days.map((day) => {
    totals.due += perDay.due.get(day) ?? 0;
    totals.submitted += perDay.submitted.get(day) ?? 0;
    totals.passed += perDay.passed.get(day) ?? 0;
    return { day, due: totals.due, submitted: totals.submitted, passed: totals.passed };
  });
}

// ---------------------------------------------------------------------------------------------------
// Response times
// ---------------------------------------------------------------------------------------------------

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const statsOf = (hours: number[]): ResponseStats => ({ answered: hours.length, medianHours: median(hours) });

/**
 * Time from each attempt to its answer: the first note to the student or pass that belongs to the attempt.
 * Notes and passes store the attempt they were given on (`attempt_id`), so a note written about attempt 1
 * after attempt 2 arrived answers attempt 1 and leaves attempt 2 waiting. Only an event without an attempt
 * is matched by time: at or after the attempt and before the thread's next attempt.
 * Unanswered attempts are left out.
 */
export async function loadResponseTimes(
  scope: Scope,
  filters: InsightFilters = {},
  windowDays = 30,
  now: Date = new Date(),
): Promise<ResponseTimes> {
  const windowMs = windowDays * DAY_MS;
  const nowMs = now.getTime();
  const currentFrom = nowMs - windowMs;
  const previousFrom = nowMs - 2 * windowMs;
  const nowTs = sql`${now.toISOString()}::timestamptz`;
  const fromTs = sql`${new Date(previousFrom).toISOString()}::timestamptz`;

  const result = await db.execute<{
    group_id: string;
    submitted_at: Date | string;
    answered_at: Date | string;
    author_id: string | null;
    author_name: string | null;
  }>(sql`
    WITH att AS (
      SELECT sa.id AS attempt_id, sa.submission_id, sa.submitted_at, gs.group_id,
             lead(sa.submitted_at) OVER (PARTITION BY sa.submission_id ORDER BY sa.number) AS next_at
      FROM ${MEMBERS}${THREADS}
      JOIN submission_attempts sa ON sa.submission_id = s.id
      WHERE ${memberWhere(scope, filters)}
    )
    SELECT att.group_id, att.submitted_at, ans.created_at AS answered_at, ans.author_id, au.name AS author_name
    FROM att
    JOIN LATERAL (
      SELECT e.created_at, e.author_id
      FROM submission_events e
      WHERE e.submission_id = att.submission_id
        AND e.kind IN ('feedback', 'passed')
        AND (
          e.attempt_id = att.attempt_id
          OR (e.attempt_id IS NULL
              AND e.created_at >= att.submitted_at
              AND (att.next_at IS NULL OR e.created_at < att.next_at))
        )
        AND e.created_at <= ${nowTs}
      ORDER BY e.created_at, e.id
      LIMIT 1
    ) ans ON true
    LEFT JOIN users au ON au.id = ans.author_id
    WHERE att.submitted_at >= ${fromTs} AND att.submitted_at <= ${nowTs}
  `);

  const current: number[] = [];
  const previous: number[] = [];
  const groupHours = new Map<string, number[]>();
  const responderHours = new Map<string, { name: string; hours: number[] }>();
  const push = <K>(map: Map<K, number[]>, key: K, value: number) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const r of result.rows) {
    const submittedMs = toDate(r.submitted_at).getTime();
    const hours = (toDate(r.answered_at).getTime() - submittedMs) / HOUR_MS;
    if (submittedMs < currentFrom) {
      previous.push(hours);
      continue;
    }
    current.push(hours);
    push(groupHours, r.group_id, hours);
    // The author is null when the staff account was deleted.
    if (r.author_id !== null) {
      const entry = responderHours.get(r.author_id);
      if (entry) entry.hours.push(hours);
      else responderHours.set(r.author_id, { name: r.author_name ?? '', hours: [hours] });
    }
  }

  const byGroup: ResponseTimes['byGroup'] = {};
  for (const [groupId, hours] of groupHours) byGroup[groupId] = statsOf(hours);
  const byResponder: ResponseTimes['byResponder'] = {};
  for (const [authorId, entry] of responderHours) byResponder[authorId] = { ...statsOf(entry.hours), name: entry.name };

  return { windowDays, current: statsOf(current), previous: statsOf(previous), byGroup, byResponder };
}

// ---------------------------------------------------------------------------------------------------
// Latest activity feed
// ---------------------------------------------------------------------------------------------------

/** Newest attempts and staff actions. Carries who did what on which thread, never the text of a note. */
export async function loadRecentActivity(scope: Scope, filters: InsightFilters = {}, limit = 12): Promise<ActivityItem[]> {
  const max = Math.max(0, Math.floor(limit));
  if (max === 0) return [];
  const where = memberWhere(scope, filters);
  const result = await db.execute<{
    id: string;
    at: Date | string;
    kind: ActivityItem['kind'];
    student_id: string;
    student_name: string;
    actor_name: string | null;
    assignment_title: string;
    group_name: string;
    course_title: string;
    submission_id: string;
    attempt_number: number | null;
  }>(sql`
    SELECT x.id, x.at, x.kind, x.student_id, x.student_name, x.actor_name, x.assignment_title, x.group_name,
           x.course_title, x.submission_id, x.attempt_number
    FROM (
      SELECT 'attempt:' || sa.id::text AS id, sa.submitted_at AS at, 'attempt' AS kind,
             u.id AS student_id, u.name AS student_name, NULL::text AS actor_name,
             a.title AS assignment_title, g.name AS group_name, c.title AS course_title,
             s.id AS submission_id, sa.number AS attempt_number
      FROM ${MEMBERS}
      JOIN groups g ON g.id = gs.group_id
      JOIN courses c ON c.id = gs.course_id${THREADS}
      JOIN submission_attempts sa ON sa.submission_id = s.id
      WHERE ${where}
      UNION ALL
      SELECT 'event:' || e.id::text AS id, e.created_at AS at, e.kind::text AS kind,
             u.id AS student_id, u.name AS student_name, au.name AS actor_name,
             a.title AS assignment_title, g.name AS group_name, c.title AS course_title,
             s.id AS submission_id, NULL::int AS attempt_number
      FROM ${MEMBERS}
      JOIN groups g ON g.id = gs.group_id
      JOIN courses c ON c.id = gs.course_id${THREADS}
      JOIN submission_events e ON e.submission_id = s.id
      LEFT JOIN users au ON au.id = e.author_id
      WHERE ${where}
    ) x
    ORDER BY x.at DESC, x.id
    LIMIT ${max}
  `);

  return result.rows.map((r) => ({
    id: r.id,
    at: toDate(r.at),
    kind: r.kind,
    studentId: r.student_id,
    studentName: r.student_name,
    actorName: r.actor_name,
    assignmentTitle: r.assignment_title,
    groupName: r.group_name,
    courseTitle: r.course_title,
    submissionId: r.submission_id,
    attemptNumber: r.attempt_number === null ? null : Number(r.attempt_number),
  }));
}
