import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { assignments, courses, groupStudents, groups, submissionAttempts, submissionEvents, submissions, users } from '@/lib/db/schema';
import { getStaffViewableCourse, getStaffViewableGroup } from '@/lib/authz';
import {
  attemptsToPass,
  breakdownByAssignment,
  breakdownByCourse,
  breakdownByGroup,
  breakdownByStudent,
  buildProgressMap,
  countStatuses,
  emptyCounts,
  gradeDistribution,
  loadActivity,
  loadActivityByCourse,
  loadAttemptTrend,
  loadRecentActivity,
  loadResponseTimes,
  loadTrajectory,
  mergeActivity,
  passRateOf,
  pendingAging,
  trendOf,
  workStatus,
} from '@/lib/insights';
import type { DayActivity } from '@/lib/insights-types';
import { computeStats, hasWork, loadPairs, pendingReviews, type PairRow, type Scope } from '@/lib/metrics';
import { buildWorld, makeUser } from './fixtures';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type World = Awaited<ReturnType<typeof buildWorld>>;
let w: World;
/** The instant every loader is asked about; all timestamps below are relative to it. */
let now: Date;
let dave: World['alice'];
let eve: World['alice'];
let zed: World['alice'];
let courseC: World['courseA'];
let c1: World['a1'];
/** UTC date of an attempt uploaded at 22:30 UTC, i.e. 01:30 of the NEXT day in Asia/Riyadh. */
let lateEveningUtcDay: string;

const admin: Scope = { kind: 'all' };
const sup = (u: { id: string }): Scope => ({ kind: 'supervisor', supervisorId: u.id });
const viewer = (u: { id: string; role: 'admin' | 'supervisor' | 'student' }) => ({ id: u.id, role: u.role });
const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const riyadhDay = (d: Date) => new Date(d.getTime() + 3 * HOUR).toISOString().slice(0, 10);
const sum = (days: DayActivity[], pick: 'attempts' | 'responses') => days.reduce((total, d) => total + d[pick], 0);

async function addAttempt(submissionId: string, number: number, submittedAt: Date) {
  const [row] = await db.insert(submissionAttempts).values({ submissionId, number, submittedAt, note: 'STUDENT-NOTE' }).returning();
  return row;
}

async function addEvent(
  submissionId: string,
  kind: 'feedback' | 'internal' | 'passed' | 'unpassed' | 'closed' | 'opened',
  authorId: string | null,
  createdAt: Date,
  attemptId: string | null = null,
) {
  const body = kind === 'feedback' || kind === 'internal' ? 'NOTE-TEXT' : '';
  await db.insert(submissionEvents).values({ submissionId, attemptId, authorId, kind, body, createdAt });
}

/**
 * The world of the fixtures plus (hours are "before now"):
 *
 * Course A / group A1 (Sup1 + Sup2)
 *   Alice · HW A   attempts at 72h, 48h, 24h; answers by Sup1 at 70h (and Sup2 at 67h), by Sup2 at 42h  → pending
 *   Bob   · HW A   attempts at 24h, 20h; answer by Sup1 at 18h; passed then unpassed by Sup1; grade 55  → reviewed
 *   Bob   · Open A attempt 40 days ago, answered by the admin 5h later                                  → reviewed
 *   Zed (deactivated) · HW A one answered attempt — must never be counted
 *   Bob   · Draft A (unpublished) one answered attempt — must never be counted
 * Course A / group A2 (Sup3)
 *   Carol · HW A   attempts at 72h, 48h; answers by Sup3 at 62h and by a deleted account at 47h; grade 40 → reviewed
 *   Carol · Open A attempt 150 days ago, never answered                                                 → pending
 *   Dave  · HW A   nothing uploaded, staff closed participation                                          → missing
 * Course B / group B1 (Sup3)
 *   Alice · HW B   attempt at 72h, passed by Sup3 at 24h; grade 95                                       → passed
 *   Eve   · HW B   attempt at 22:30 UTC five days ago, answered by Sup3 at 21:15 UTC the next day        → reviewed
 * Course C / group C1 (nobody supervises it): Carol, no assignments.
 *
 * None of the events above is attached to an attempt, so they are matched to attempts by time. The last
 * describe block of this file adds a course of its own for answers that are attached to an attempt.
 */
beforeAll(async () => {
  w = await buildWorld();
  now = new Date();

  dave = await makeUser('student', 'Dave');
  eve = await makeUser('student', 'Eve');
  zed = await makeUser('student', 'Zed');
  await db.update(users).set({ isActive: false }).where(eq(users.id, zed.id));
  [courseC] = await db.insert(courses).values({ title: 'Course C' }).returning();
  [c1] = await db.insert(groups).values({ courseId: courseC.id, name: 'C1' }).returning();
  await db.insert(groupStudents).values([
    { groupId: w.a2.id, courseId: w.courseA.id, studentId: dave.id },
    { groupId: w.b1.id, courseId: w.courseB.id, studentId: eve.id },
    { groupId: w.a1.id, courseId: w.courseA.id, studentId: zed.id },
    { groupId: c1.id, courseId: courseC.id, studentId: w.carol.id },
  ]);

  // Exact times for the attempts of the fixtures.
  for (const [attempt, hours] of [[w.aliceA1, 72], [w.bobA1, 24], [w.carolA1, 72], [w.aliceB1, 72]] as const) {
    await db.update(submissionAttempts).set({ submittedAt: ago(hours) }).where(eq(submissionAttempts.id, attempt.id));
  }
  await db.delete(submissionEvents).where(eq(submissionEvents.submissionId, w.carolA.id));

  // Alice · HW A
  await addEvent(w.aliceA.id, 'feedback', w.s1.id, ago(70));
  await addEvent(w.aliceA.id, 'feedback', w.s2.id, ago(67));
  await addAttempt(w.aliceA.id, 2, ago(48));
  await addEvent(w.aliceA.id, 'feedback', w.s2.id, ago(42));
  await addAttempt(w.aliceA.id, 3, ago(24));

  // Bob · HW A: the note at 18h follows attempt 2, so attempt 1 was never answered.
  await addAttempt(w.bobA.id, 2, ago(20));
  await addEvent(w.bobA.id, 'feedback', w.s1.id, ago(18));
  await addEvent(w.bobA.id, 'passed', w.s1.id, ago(10));
  await addEvent(w.bobA.id, 'unpassed', w.s1.id, ago(9));
  await db.update(submissions).set({ status: 'reviewed', grade: 55 }).where(eq(submissions.id, w.bobA.id));

  // Bob · Open A (40 days ago)
  const [bobOpen] = await db
    .insert(submissions)
    .values({ assignmentId: w.openA.id, studentId: w.bob.id, status: 'reviewed', submittedAt: ago(40 * 24) })
    .returning();
  await addAttempt(bobOpen.id, 1, ago(40 * 24));
  await addEvent(bobOpen.id, 'feedback', w.admin.id, ago(40 * 24 - 5));

  // Carol · HW A
  await addEvent(w.carolA.id, 'feedback', w.s3.id, ago(62));
  await addEvent(w.carolA.id, 'internal', w.s3.id, ago(61));
  await addAttempt(w.carolA.id, 2, ago(48));
  await addEvent(w.carolA.id, 'feedback', null, ago(47));

  // Carol · Open A (150 days ago, still waiting)
  const [carolOpen] = await db
    .insert(submissions)
    .values({ assignmentId: w.openA.id, studentId: w.carol.id, submittedAt: ago(150 * 24) })
    .returning();
  await addAttempt(carolOpen.id, 1, ago(150 * 24));

  // Dave · HW A: a thread without attempts, closed by staff.
  const [daveA] = await db
    .insert(submissions)
    .values({ assignmentId: w.hwA.id, studentId: dave.id, status: 'reviewed', participation: 'closed' })
    .returning();
  await addEvent(daveA.id, 'closed', w.s3.id, ago(30));

  // Alice · HW B: passed.
  await addEvent(w.aliceB.id, 'passed', w.s3.id, ago(24));
  await db
    .update(submissions)
    .set({ isPassed: true, passedAt: ago(24), passedBy: w.s3.id, status: 'reviewed', grade: 95 })
    .where(eq(submissions.id, w.aliceB.id));

  // Eve · HW B: late in the evening (UTC), already the next day in Riyadh.
  lateEveningUtcDay = ago(5 * 24).toISOString().slice(0, 10);
  const eveAttemptAt = new Date(`${lateEveningUtcDay}T22:30:00Z`);
  const [eveB] = await db
    .insert(submissions)
    .values({ assignmentId: w.hwB.id, studentId: eve.id, status: 'reviewed', submittedAt: eveAttemptAt })
    .returning();
  await addAttempt(eveB.id, 1, eveAttemptAt);
  await addEvent(eveB.id, 'feedback', w.s3.id, new Date(`${plusDays(lateEveningUtcDay, 1)}T21:15:00Z`));
  await addEvent(eveB.id, 'opened', w.admin.id, ago(1));

  // Never counted: a deactivated student and an unpublished assignment.
  const [zedA] = await db
    .insert(submissions)
    .values({ assignmentId: w.hwA.id, studentId: zed.id, status: 'reviewed', submittedAt: ago(48) })
    .returning();
  await addAttempt(zedA.id, 1, ago(48));
  await addEvent(zedA.id, 'feedback', w.s1.id, ago(45));
  const [bobDraft] = await db
    .insert(submissions)
    .values({ assignmentId: w.draftA.id, studentId: w.bob.id, status: 'reviewed', submittedAt: ago(24) })
    .returning();
  await addAttempt(bobDraft.id, 1, ago(24));
  await addEvent(bobDraft.id, 'feedback', w.s1.id, ago(23));
});

const pairBase: PairRow = {
  groupId: 'g',
  groupName: 'G',
  courseId: 'c',
  courseTitle: 'C',
  studentId: 's',
  studentName: 'S',
  studentEmail: 's@test.local',
  assignmentId: 'a',
  assignmentTitle: 'A',
  dueAt: new Date('2026-11-10T00:00:00Z'),
  maxScore: 100,
  submissionId: null,
  attempts: 0,
  passedAttempts: null,
  status: null,
  isLate: null,
  isPassed: false,
  participation: null,
  submittedAt: null,
  grade: null,
  reviewedBy: null,
};
const pair = (o: Partial<PairRow>): PairRow => ({ ...pairBase, ...o });
const fixedNow = new Date('2026-11-15T12:00:00Z');

describe('work status and counts (pure)', () => {
  it('knows the five states', () => {
    expect(workStatus(pair({ assignmentId: null, assignmentTitle: null, dueAt: null }), fixedNow)).toBeNull();
    expect(workStatus(pair({ submissionId: 't', attempts: 2, status: 'reviewed', isPassed: true }), fixedNow)).toBe('passed');
    expect(workStatus(pair({ submissionId: 't', attempts: 1, status: 'reviewed' }), fixedNow)).toBe('reviewed');
    expect(workStatus(pair({ submissionId: 't', attempts: 1, status: 'submitted' }), fixedNow)).toBe('pending');
    expect(workStatus(pair({}), fixedNow)).toBe('missing');
    expect(workStatus(pair({ dueAt: new Date('2026-11-20T00:00:00Z') }), fixedNow)).toBe('upcoming');
  });

  it('a thread without attempts is not work, and the deadline itself counts as passed', () => {
    expect(workStatus(pair({ submissionId: 't', attempts: 0, status: 'reviewed', participation: 'closed' }), fixedNow)).toBe('missing');
    expect(workStatus(pair({ submissionId: 't', attempts: 0, status: 'submitted', dueAt: new Date('2026-11-20T00:00:00Z') }), fixedNow)).toBe('upcoming');
    expect(workStatus(pair({ dueAt: fixedNow }), fixedNow)).toBe('missing');
  });

  it('counts the states and computes the pass rate over work that is due or started', () => {
    expect(emptyCounts()).toEqual({ passed: 0, reviewed: 0, pending: 0, missing: 0, upcoming: 0, total: 0 });
    const counts = countStatuses(
      [
        pair({ submissionId: 't', attempts: 1, status: 'reviewed', isPassed: true }),
        pair({ submissionId: 't', attempts: 1, status: 'reviewed' }),
        pair({ submissionId: 't', attempts: 1, status: 'submitted' }),
        pair({}),
        pair({ dueAt: new Date('2026-11-20T00:00:00Z') }),
        pair({ assignmentId: null, dueAt: null }),
      ],
      fixedNow,
    );
    expect(counts).toEqual({ passed: 1, reviewed: 1, pending: 1, missing: 1, upcoming: 1, total: 5 });
    expect(passRateOf(counts)).toBe(25);
    expect(passRateOf(emptyCounts())).toBeNull();
    expect(passRateOf({ ...emptyCounts(), upcoming: 3, total: 3 })).toBeNull();
    expect(passRateOf({ ...emptyCounts(), passed: 2, total: 2 })).toBe(100);
  });
});

describe('small distributions (pure)', () => {
  it('attempts to pass: always five buckets, only passed work', () => {
    const passed = (attempts: number) => pair({ submissionId: 't', attempts, passedAttempts: attempts, status: 'reviewed', isPassed: true });
    const buckets = attemptsToPass([passed(1), passed(1), passed(2), passed(4), passed(5), passed(9), pair({ submissionId: 't', attempts: 3, status: 'reviewed' })]);
    expect(buckets.map((b) => b.key)).toEqual(['1', '2', '3', '4', '5+']);
    expect(buckets.map((b) => b.label)).toEqual(['1', '2', '3', '4', '5+']);
    expect(buckets.map((b) => b.count)).toEqual([2, 1, 0, 1, 2]);
    expect(attemptsToPass([]).map((b) => b.count)).toEqual([0, 0, 0, 0, 0]);
  });

  it('attempts to pass stop at the pass: later attempts on a reopened thread are not counted', () => {
    // Passed on the second attempt, reopened by staff, two more attempts since.
    const reopened = pair({ submissionId: 't', attempts: 4, passedAttempts: 2, status: 'submitted', isPassed: true });
    expect(attemptsToPass([reopened]).map((b) => b.count)).toEqual([0, 1, 0, 0, 0]);
    // Seven attempts up to the pass stay in the last bucket whatever came later.
    expect(attemptsToPass([pair({ submissionId: 't', attempts: 9, passedAttempts: 7, status: 'reviewed', isPassed: true })]).map((b) => b.count)).toEqual([0, 0, 0, 0, 1]);
    // Without the time of the pass every attempt counts; a pass recorded before the first attempt counts as one.
    const unknown = pair({ submissionId: 't', attempts: 3, passedAttempts: null, status: 'reviewed', isPassed: true });
    expect(attemptsToPass([unknown]).map((b) => b.count)).toEqual([0, 0, 1, 0, 0]);
    const early = pair({ submissionId: 't', attempts: 2, passedAttempts: 0, status: 'reviewed', isPassed: true });
    expect(attemptsToPass([early]).map((b) => b.count)).toEqual([1, 0, 0, 0, 0]);
    // A thread that is not passed never counts, whatever the field holds.
    expect(attemptsToPass([pair({ submissionId: 't', attempts: 2, passedAttempts: 2, status: 'reviewed' })]).map((b) => b.count)).toEqual([0, 0, 0, 0, 0]);

    // The same number feeds the average per assignment: (2 + 1 + 3 + 1) / 4.
    const first = pair({ studentId: 's2', submissionId: 't2', attempts: 1, passedAttempts: 1, status: 'reviewed', isPassed: true });
    const [assignment] = breakdownByAssignment([reopened, first, { ...unknown, studentId: 's3' }, { ...early, studentId: 's4' }, pair({ studentId: 's5' })], fixedNow);
    expect(assignment.avgAttemptsToPass).toBe(1.75);
    expect(assignment.counts.passed).toBe(4);
  });

  it('grades: six buckets by percentage of the max score, empty without grades', () => {
    expect(gradeDistribution([pair({}), pair({ submissionId: 't', attempts: 1, status: 'submitted' })])).toEqual([]);
    const graded = (grade: number, maxScore = 100) => pair({ submissionId: 't', attempts: 1, status: 'reviewed', grade, maxScore });
    const buckets = gradeDistribution([graded(0), graded(49.9), graded(50), graded(59.99), graded(60), graded(79), graded(80), graded(90), graded(100), graded(9, 10), pair({})]);
    expect(buckets.map((b) => b.key)).toEqual(['lt50', '50', '60', '70', '80', '90']);
    // No percent sign in the labels: the chart names the unit once.
    expect(buckets.map((b) => b.label)).toEqual(['أقل من 50', '50–59', '60–69', '70–79', '80–89', '90–100']);
    for (const b of buckets) expect(b.label).not.toContain('%');
    expect(buckets.map((b) => b.count)).toEqual([2, 2, 1, 1, 1, 3]);
  });

  it('pending work is split by the age of the latest attempt', () => {
    const waiting = (hours: number) =>
      pair({ submissionId: 't', attempts: 1, status: 'submitted', submittedAt: new Date(fixedNow.getTime() - hours * HOUR) });
    const aging = pendingAging(
      [waiting(1), waiting(23.9), waiting(24), waiting(71), waiting(72), waiting(167), waiting(168), waiting(400),
        pair({ submissionId: 't', attempts: 1, status: 'reviewed', submittedAt: new Date(fixedNow.getTime() - 900 * HOUR) }), pair({})],
      fixedNow,
    );
    expect(aging.buckets.map((b) => b.key)).toEqual(['lt1', 'd1_2', 'd3_6', 'd7p']);
    expect(aging.buckets.map((b) => b.label)).toEqual(['أقل من يوم', '1–2 يوم', '3–6 أيام', '7 أيام فأكثر']);
    expect(aging.buckets.map((b) => b.count)).toEqual([2, 2, 2, 2]);
    expect(aging.total).toBe(8);
    expect(aging.oldestHours).toBe(400);
    // A passed thread that staff reopened and that has a new unanswered attempt is still in the queue;
    // a thread with no attempt is not, even when staff touched it first.
    const reopened = pendingAging(
      [
        pair({ submissionId: 't', attempts: 3, status: 'submitted', isPassed: true, submittedAt: new Date(fixedNow.getTime() - 30 * HOUR) }),
        pair({ submissionId: 't', attempts: 0, status: 'submitted' }),
      ],
      fixedNow,
    );
    expect(reopened.total).toBe(1);
    expect(reopened.buckets.map((b) => b.count)).toEqual([0, 1, 0, 0]);
    const none = pendingAging([pair({})], fixedNow);
    expect(none.total).toBe(0);
    expect(none.oldestHours).toBeNull();
    expect(none.buckets.map((b) => b.count)).toEqual([0, 0, 0, 0]);
  });

  it('trend compares the last span with the span before it', () => {
    const days: DayActivity[] = Array.from({ length: 20 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, attempts: i < 13 ? 1 : 2, responses: 0 }));
    expect(trendOf(days, 'attempts')).toEqual({ current: 14, previous: 7, changePct: 100 });
    expect(trendOf(days, 'attempts', 3)).toEqual({ current: 6, previous: 6, changePct: 0 });
    expect(trendOf(days, 'responses')).toEqual({ current: 0, previous: 0, changePct: null });
    expect(trendOf(days.slice(-7), 'attempts')).toEqual({ current: 14, previous: 0, changePct: null });
    expect(trendOf([], 'attempts')).toEqual({ current: 0, previous: 0, changePct: null });
  });
});

describe('breakdowns', () => {
  it('the whole platform: every state, the pass rate, inactive students and drafts left out', async () => {
    const rows = await loadPairs(admin);
    expect(rows.some((r) => r.studentId === zed.id)).toBe(false);
    expect(rows.some((r) => r.assignmentId === w.draftA.id)).toBe(false);
    const counts = countStatuses(rows, now);
    expect(counts).toEqual({ passed: 1, reviewed: 4, pending: 2, missing: 1, upcoming: 2, total: 10 });
    expect(passRateOf(counts)).toBe(12.5);
    const status = (studentId: string, assignmentId: string) =>
      workStatus(rows.find((r) => r.studentId === studentId && r.assignmentId === assignmentId) as PairRow, now);
    expect(status(w.alice.id, w.hwB.id)).toBe('passed');
    expect(status(w.bob.id, w.hwA.id)).toBe('reviewed');
    expect(status(w.alice.id, w.hwA.id)).toBe('pending');
    expect(status(dave.id, w.hwA.id)).toBe('missing');
    expect(status(dave.id, w.openA.id)).toBe('upcoming');
    // Attempts up to the pass: only for passed work.
    const passed = rows.filter((r) => r.isPassed);
    expect(passed.map((r) => [r.studentId, r.assignmentId, r.attempts, r.passedAttempts])).toEqual([[w.alice.id, w.hwB.id, 1, 1]]);
    expect(rows.filter((r) => !r.isPassed).every((r) => r.passedAttempts === null)).toBe(true);
  });

  it('by course', async () => {
    const list = breakdownByCourse(await loadPairs(admin), now);
    expect(list.map((c) => c.label)).toEqual(['Course A', 'Course B', 'Course C']);
    const [a, b, c] = list;
    expect(a).toMatchObject({ key: w.courseA.id, courseId: w.courseA.id, students: 4, groups: 2, assignments: 2, passRate: 0 });
    expect(a.counts).toEqual({ passed: 0, reviewed: 3, pending: 2, missing: 1, upcoming: 2, total: 8 });
    expect(b).toMatchObject({ courseId: w.courseB.id, students: 2, groups: 1, assignments: 1, passRate: 50 });
    expect(b.counts).toEqual({ passed: 1, reviewed: 1, pending: 0, missing: 0, upcoming: 0, total: 2 });
    expect(c).toMatchObject({ courseId: courseC.id, students: 1, groups: 1, assignments: 0, passRate: null });
    expect(c.counts.total).toBe(0);
  });

  it('by group, sorted by course then name', async () => {
    const list = breakdownByGroup(await loadPairs(admin), now);
    expect(list.map((g) => `${g.sublabel}/${g.label}`)).toEqual(['Course A/A1', 'Course A/A2', 'Course B/B1', 'Course C/C1']);
    expect(list[0]).toMatchObject({ key: w.a1.id, groupId: w.a1.id, courseId: w.courseA.id, courseTitle: 'Course A', students: 2, passRate: 0 });
    expect(list[0].counts).toEqual({ passed: 0, reviewed: 2, pending: 1, missing: 0, upcoming: 1, total: 4 });
    expect(list[1].counts).toEqual({ passed: 0, reviewed: 1, pending: 1, missing: 1, upcoming: 1, total: 4 });
    expect(list[2]).toMatchObject({ groupId: w.b1.id, students: 2, passRate: 50 });
  });

  it('by assignment, sorted by deadline then title', async () => {
    const list = breakdownByAssignment(await loadPairs(admin), now);
    expect(list.map((a) => a.label)).toEqual(['HW A', 'HW B', 'Open A']);
    expect(list.map((a) => a.isDue)).toEqual([true, true, false]);
    expect(list[0]).toMatchObject({ key: w.hwA.id, assignmentId: w.hwA.id, courseId: w.courseA.id, students: 4, avgAttemptsToPass: null, passRate: 0 });
    expect(list[0].dueAt.getTime()).toBe(w.hwA.dueAt.getTime());
    expect(list[0].counts).toEqual({ passed: 0, reviewed: 2, pending: 1, missing: 1, upcoming: 0, total: 4 });
    expect(list[1]).toMatchObject({ assignmentId: w.hwB.id, students: 2, avgAttemptsToPass: 1, passRate: 50 });
    expect(list[2].counts).toEqual({ passed: 0, reviewed: 1, pending: 1, missing: 0, upcoming: 2, total: 4 });
    expect(list[2].passRate).toBe(0);
  });

  it('by student: one entry per student and course, sorted by name', async () => {
    const list = breakdownByStudent(await loadPairs(admin), now);
    expect(list.map((s) => `${s.label}@${s.groupName}`)).toEqual(['Alice@A1', 'Alice@B1', 'Bob@A1', 'Carol@A2', 'Carol@C1', 'Dave@A2', 'Eve@B1']);
    expect(new Set(list.map((s) => s.key)).size).toBe(7);
    const aliceB = list[1];
    expect(aliceB).toMatchObject({ studentId: w.alice.id, courseId: w.courseB.id, groupId: w.b1.id, students: 1, passRate: 100 });
    const daveA = list[5];
    expect(daveA.counts).toEqual({ passed: 0, reviewed: 0, pending: 0, missing: 1, upcoming: 1, total: 2 });
    expect(daveA.passRate).toBe(0);
    expect(list[4].passRate).toBeNull();
  });

  it("a supervisor's breakdowns contain only their own groups and students", async () => {
    const rows = await loadPairs(sup(w.s1));
    expect(breakdownByGroup(rows, now).map((g) => g.groupId)).toEqual([w.a1.id]);
    expect(breakdownByCourse(rows, now).map((c) => c.courseId)).toEqual([w.courseA.id]);
    expect(breakdownByCourse(rows, now)[0]).toMatchObject({ students: 2, groups: 1 });
    expect(new Set(breakdownByStudent(rows, now).map((s) => s.studentId))).toEqual(new Set([w.alice.id, w.bob.id]));
    expect(breakdownByAssignment(rows, now).map((a) => a.students)).toEqual([2, 2]);
    const s3Groups = breakdownByGroup(await loadPairs(sup(w.s3)), now).map((g) => g.groupId);
    expect(new Set(s3Groups)).toEqual(new Set([w.a2.id, w.b1.id]));
  });

  it('distributions and waiting time from real rows', async () => {
    const rows = await loadPairs(admin);
    expect(attemptsToPass(rows).map((b) => b.count)).toEqual([1, 0, 0, 0, 0]);
    // Carol 40%, Bob 55%, Alice 95%.
    expect(gradeDistribution(rows).map((b) => b.count)).toEqual([1, 1, 0, 0, 0, 1]);
    const aging = pendingAging(rows, now);
    // Alice's third attempt is exactly 24 hours old; Carol's has waited 150 days.
    expect(aging.buckets.map((b) => b.count)).toEqual([0, 1, 0, 1]);
    expect(aging.total).toBe(2);
    expect(aging.oldestHours).toBeCloseTo(150 * 24, 6);
    expect(pendingAging(await loadPairs(sup(w.s1)), now).total).toBe(1);
  });
});

describe('progress map', () => {
  it('lays out students × assignments of one group', async () => {
    const rows = (await loadPairs(admin, { courseId: w.courseA.id })).filter((r) => r.groupId === w.a2.id);
    const map = buildProgressMap(rows, now);
    expect(map.assignments.map((a) => a.title)).toEqual(['HW A', 'Open A']);
    expect(map.assignments.map((a) => a.isDue)).toEqual([true, false]);
    expect(map.assignments[0].id).toBe(w.hwA.id);
    expect(map.rows.map((r) => r.studentName)).toEqual(['Carol', 'Dave']);
    const [carol, daveRow] = map.rows;
    expect(carol.cells).toHaveLength(2);
    expect(carol.cells[0]).toEqual({ status: 'reviewed', attempts: 2, isLate: false, closed: false, submissionId: w.carolA.id });
    expect(carol.cells[1]).toMatchObject({ status: 'pending', attempts: 1, closed: false });
    expect(carol.cells[1].submissionId).not.toBeNull();
    expect(carol.counts).toEqual({ passed: 0, reviewed: 1, pending: 1, missing: 0, upcoming: 0, total: 2 });
    expect(carol.passRate).toBe(0);
    // Dave's thread exists (staff closed it) but has no attempt: nothing to link to.
    expect(daveRow.cells[0]).toEqual({ status: 'missing', attempts: 0, isLate: false, closed: true, submissionId: null });
    expect(daveRow.cells[1]).toEqual({ status: 'upcoming', attempts: 0, isLate: false, closed: false, submissionId: null });
    expect(daveRow.counts).toMatchObject({ missing: 1, upcoming: 1, total: 2 });
  });

  it('marks late first attempts, and a closed thread that is passed is not shown as closed', async () => {
    const rows = (await loadPairs(sup(w.s1))).filter((r) => r.groupId === w.a1.id);
    const map = buildProgressMap(rows, now);
    expect(map.rows.map((r) => r.studentName)).toEqual(['Alice', 'Bob']);
    expect(map.rows[1].cells[0]).toMatchObject({ status: 'reviewed', attempts: 2, isLate: true, submissionId: w.bobA.id });
    expect(map.rows[0].cells[0]).toMatchObject({ status: 'pending', attempts: 3, isLate: false });

    const passedClosed = buildProgressMap([pair({ submissionId: 't', attempts: 1, status: 'reviewed', isPassed: true, participation: 'closed' })], fixedNow);
    expect(passedClosed.rows[0].cells[0]).toMatchObject({ status: 'passed', closed: false, submissionId: 't' });
    const noAssignments = buildProgressMap([pair({ assignmentId: null, assignmentTitle: null, dueAt: null })], fixedNow);
    expect(noAssignments.assignments).toEqual([]);
    expect(noAssignments.rows).toHaveLength(1);
    expect(noAssignments.rows[0].cells).toEqual([]);
    expect(noAssignments.rows[0].passRate).toBeNull();
  });
});

describe('activity per day', () => {
  it('is zero-filled, ends today (app time zone) and counts attempts and staff answers', async () => {
    const days = await loadActivity(admin, {}, 30, now);
    expect(days).toHaveLength(30);
    expect(days[29].day).toBe(riyadhDay(now));
    days.forEach((d, i) => expect(d.day).toBe(plusDays(days[0].day, i)));
    // Alice 3 + Bob 2 + Carol 2 + Alice (B) 1 + Eve 1; the attempts of 40 and 150 days ago are outside.
    expect(sum(days, 'attempts')).toBe(9);
    // Notes to the student and passes; internal notes, "unpassed", "closed" and "opened" are not answers.
    expect(sum(days, 'responses')).toBe(9);
    expect(days.filter((d) => d.attempts === 0 && d.responses === 0).length).toBeGreaterThan(20);
    expect((await loadActivity(admin, {}, 7, now)).length).toBe(7);
  });

  it('buckets by the app time zone: 22:30 UTC belongs to the next day in Riyadh', async () => {
    const days = await loadActivity(admin, {}, 30, now);
    const on = (day: string) => days.find((d) => d.day === day) as DayActivity;
    expect(on(lateEveningUtcDay).attempts).toBe(0);
    expect(on(plusDays(lateEveningUtcDay, 1)).attempts).toBe(1);
    // The answer at 21:15 UTC of the following day is one more day later in Riyadh.
    expect(on(plusDays(lateEveningUtcDay, 1)).responses).toBe(0);
    expect(on(plusDays(lateEveningUtcDay, 2)).responses).toBeGreaterThanOrEqual(1);
  });

  it('a supervisor sees only the activity of their own groups', async () => {
    const s1 = await loadActivity(sup(w.s1), {}, 30, now);
    expect(sum(s1, 'attempts')).toBe(5);
    expect(sum(s1, 'responses')).toBe(5);
    expect(s1.find((d) => d.day === plusDays(lateEveningUtcDay, 1))?.attempts).toBe(0);
    const s3 = await loadActivity(sup(w.s3), {}, 30, now);
    expect(sum(s3, 'attempts')).toBe(4);
    expect(sum(s3, 'responses')).toBe(4);
    // A filter never widens the scope.
    expect(sum(await loadActivity(sup(w.s1), { groupId: w.a2.id }, 30, now), 'attempts')).toBe(0);
    expect(sum(await loadActivity(sup(w.s1), { courseId: w.courseB.id }, 30, now), 'attempts')).toBe(0);
  });

  it('filters by course and by group', async () => {
    const courseB = await loadActivity(admin, { courseId: w.courseB.id }, 30, now);
    expect([sum(courseB, 'attempts'), sum(courseB, 'responses')]).toEqual([2, 2]);
    const groupA2 = await loadActivity(admin, { groupId: w.a2.id }, 30, now);
    expect([sum(groupA2, 'attempts'), sum(groupA2, 'responses')]).toEqual([2, 2]);
    // A longer window reaches Bob's old attempt and its answer.
    const long = await loadActivity(admin, { groupId: w.a1.id }, 60, now);
    expect(long).toHaveLength(60);
    expect([sum(long, 'attempts'), sum(long, 'responses')]).toEqual([6, 6]);
  });

  it('per course: every course with students in scope, zero-filled', async () => {
    const all = await loadActivityByCourse(admin, 30, now);
    expect(new Set(Object.keys(all))).toEqual(new Set([w.courseA.id, w.courseB.id, courseC.id]));
    for (const series of Object.values(all)) {
      expect(series).toHaveLength(30);
      expect(series[29].day).toBe(riyadhDay(now));
    }
    expect([sum(all[w.courseA.id], 'attempts'), sum(all[w.courseA.id], 'responses')]).toEqual([7, 7]);
    expect([sum(all[w.courseB.id], 'attempts'), sum(all[w.courseB.id], 'responses')]).toEqual([2, 2]);
    expect([sum(all[courseC.id], 'attempts'), sum(all[courseC.id], 'responses')]).toEqual([0, 0]);
    expect(all[w.courseB.id].find((d) => d.day === plusDays(lateEveningUtcDay, 1))?.attempts).toBe(1);

    const s1 = await loadActivityByCourse(sup(w.s1), 30, now);
    expect(Object.keys(s1)).toEqual([w.courseA.id]);
    expect(sum(s1[w.courseA.id], 'attempts')).toBe(5);
    const s3 = await loadActivityByCourse(sup(w.s3), 30, now);
    expect(new Set(Object.keys(s3))).toEqual(new Set([w.courseA.id, w.courseB.id]));
    expect(sum(s3[w.courseA.id], 'attempts')).toBe(2);
  });
});

describe('attempt trend', () => {
  it('compares the last seven days with the seven days before, hour for hour', async () => {
    // Alice 3 + Bob 2 + Carol 2 + Alice (B) 1 + Eve 1; nothing in the week before.
    expect(await loadAttemptTrend(admin, {}, now)).toEqual({ current: 9, previous: 0, changePct: null });
    expect(await loadAttemptTrend(admin, {}, now, 7)).toEqual({ current: 9, previous: 0, changePct: null });
    // Thirty days: Bob's attempt of 40 days ago is in the window before; Carol's of 150 days ago in neither.
    expect(await loadAttemptTrend(admin, {}, now, 30)).toEqual({ current: 9, previous: 1, changePct: 800 });
    // A year back and more: both old attempts are in the current window.
    expect(await loadAttemptTrend(admin, {}, now, 365)).toEqual({ current: 11, previous: 0, changePct: null });
  });

  it('each window excludes its start and includes its end', async () => {
    // One day: (24h ago, now] holds Bob's attempt of 20h ago only. The two attempts of exactly 24h ago
    // (Alice, Bob) end the window before, and the two of exactly 48h ago (Alice, Carol) are outside it.
    expect(await loadAttemptTrend(admin, {}, now, 1)).toEqual({ current: 1, previous: 2, changePct: -50 });
    // Asked as of 20h ago: Bob's attempt of that very instant is included, with the two of 24h ago.
    expect(await loadAttemptTrend(admin, {}, ago(20), 1)).toEqual({ current: 3, previous: 2, changePct: 50 });
    // One millisecond earlier it has not been uploaded yet.
    expect(await loadAttemptTrend(admin, {}, new Date(ago(20).getTime() - 1), 1)).toEqual({ current: 2, previous: 2, changePct: 0 });
    // Asked one millisecond before now, the attempts of exactly 24h and 48h ago each move one window up.
    expect(await loadAttemptTrend(admin, {}, new Date(now.getTime() - 1), 1)).toEqual({ current: 3, previous: 2, changePct: 50 });
    // Two days: (48h, now] = 3 attempts; (96h, 48h] = the two of 48h ago and the three of 72h ago.
    expect(await loadAttemptTrend(admin, {}, now, 2)).toEqual({ current: 3, previous: 5, changePct: -40 });
    // Nothing after "now" is counted: ten days ago the recent attempts did not exist yet.
    expect(await loadAttemptTrend(admin, {}, ago(240), 1)).toEqual({ current: 0, previous: 0, changePct: null });
    expect(await loadAttemptTrend(admin, {}, ago(240), 365)).toEqual({ current: 2, previous: 0, changePct: null });
  });

  it('a supervisor gets only the attempts of their own groups; filters never widen the scope', async () => {
    expect(await loadAttemptTrend(sup(w.s1), {}, now)).toEqual({ current: 5, previous: 0, changePct: null });
    expect(await loadAttemptTrend(sup(w.s1), {}, now, 30)).toEqual({ current: 5, previous: 1, changePct: 400 });
    expect(await loadAttemptTrend(sup(w.s1), {}, now, 1)).toEqual({ current: 1, previous: 2, changePct: -50 });
    // Sup3: Carol 2 + Alice (B) 1 + Eve 1; Bob's old attempt belongs to a group of other supervisors.
    expect(await loadAttemptTrend(sup(w.s3), {}, now)).toEqual({ current: 4, previous: 0, changePct: null });
    expect(await loadAttemptTrend(sup(w.s3), {}, now, 30)).toEqual({ current: 4, previous: 0, changePct: null });
    expect(await loadAttemptTrend(sup(w.s1), { groupId: w.a2.id }, now, 30)).toEqual({ current: 0, previous: 0, changePct: null });
    expect(await loadAttemptTrend(sup(w.s1), { courseId: w.courseB.id }, now, 30)).toEqual({ current: 0, previous: 0, changePct: null });
  });

  it('filters by course and by group, and agrees with the daily series over whole days', async () => {
    expect(await loadAttemptTrend(admin, { courseId: w.courseB.id }, now)).toEqual({ current: 2, previous: 0, changePct: null });
    expect(await loadAttemptTrend(admin, { groupId: w.a2.id }, now)).toEqual({ current: 2, previous: 0, changePct: null });
    expect(await loadAttemptTrend(admin, { groupId: w.a1.id }, now, 30)).toEqual({ current: 5, previous: 1, changePct: 400 });
    expect(await loadAttemptTrend(admin, { courseId: courseC.id }, now, 30)).toEqual({ current: 0, previous: 0, changePct: null });
    // Deactivated students and unpublished assignments are left out, as in the daily series.
    expect((await loadAttemptTrend(admin, {}, now, 30)).current).toBe(sum(await loadActivity(admin, {}, 30, now), 'attempts'));
  });
});

describe('trajectory', () => {
  const expectMonotonic = (points: { day: string; due: number; submitted: number; passed: number }[]) => {
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i].day).toBe(plusDays(points[i - 1].day, 1));
      expect(points[i].due).toBeGreaterThanOrEqual(points[i - 1].due);
      expect(points[i].submitted).toBeGreaterThanOrEqual(points[i - 1].submitted);
      expect(points[i].passed).toBeGreaterThanOrEqual(points[i - 1].passed);
    }
  };

  it('never decreases, ends today and its last point matches the current numbers', async () => {
    const points = await loadTrajectory(admin, {}, now);
    expectMonotonic(points);
    const last = points[points.length - 1];
    expect(last.day).toBe(riyadhDay(now));
    const rows = (await loadPairs(admin)).filter((r) => r.assignmentId !== null);
    expect(last).toMatchObject({
      due: rows.filter((r) => (r.dueAt as Date).getTime() <= now.getTime()).length,
      submitted: rows.filter(hasWork).length,
      passed: countStatuses(rows, now).passed,
    });
    expect(last).toMatchObject({ due: 6, submitted: 7, passed: 1 });
  });

  it('keeps the last 120 days and stays cumulative from the very beginning', async () => {
    const points = await loadTrajectory(admin, {}, now);
    // Carol's first attempt is 150 days old: it is before the first day shown but still counted.
    expect(points).toHaveLength(120);
    expect(points[0]).toMatchObject({ due: 0, submitted: 1, passed: 0 });
    const beforeBob = points.find((p) => p.day === riyadhDay(ago(41 * 24)));
    const withBob = points.find((p) => p.day === riyadhDay(ago(40 * 24)));
    expect(beforeBob?.submitted).toBe(1);
    expect(withBob?.submitted).toBe(2);
    // Alice's work in course B was passed 24 hours ago.
    expect(points.find((p) => p.day === riyadhDay(ago(48)))?.passed).toBe(0);
    expect(points.find((p) => p.day === riyadhDay(ago(24)))?.passed).toBe(1);
  });

  it('a supervisor gets the trajectory of their own students only', async () => {
    const points = await loadTrajectory(sup(w.s1), {}, now);
    expectMonotonic(points);
    // Starts on the day of the earliest first attempt (Bob, 40 days ago).
    expect(points[0].day).toBe(riyadhDay(ago(40 * 24)));
    expect(points[0]).toMatchObject({ due: 0, submitted: 1, passed: 0 });
    expect(points[points.length - 1]).toMatchObject({ day: riyadhDay(now), due: 2, submitted: 3, passed: 0 });
    const s3 = await loadTrajectory(sup(w.s3), {}, now);
    expect(s3[s3.length - 1]).toMatchObject({ due: 4, submitted: 4, passed: 1 });
  });

  it('filters, starts a week before the first deadline, and is empty without assignments', async () => {
    const courseB = await loadTrajectory(admin, { courseId: w.courseB.id }, now);
    expectMonotonic(courseB);
    // Deadline 2 days ago minus 7 days is earlier than the first attempt (5 days ago).
    expect(courseB[0].day).toBe(plusDays(riyadhDay(w.hwB.dueAt), -7));
    expect(courseB[0]).toMatchObject({ due: 0, submitted: 0, passed: 0 });
    expect(courseB[courseB.length - 1]).toMatchObject({ due: 2, submitted: 2, passed: 1 });
    const groupA2 = await loadTrajectory(admin, { groupId: w.a2.id }, now);
    expect(groupA2[groupA2.length - 1]).toMatchObject({ due: 2, submitted: 2, passed: 0 });
    expect(await loadTrajectory(admin, { courseId: courseC.id }, now)).toEqual([]);
    expect(await loadTrajectory(sup(w.s1), { courseId: w.courseB.id }, now)).toEqual([]);
  });
});

describe('response times', () => {
  it('an attempt is answered by the first note or pass before the next attempt; the median is over answered attempts', async () => {
    const times = await loadResponseTimes(admin, {}, 30, now);
    expect(times.windowDays).toBe(30);
    // Hours: Carol 1, Alice 2, Bob 2, Alice 6, Carol 10, Eve 22.75, Alice (B) 48.
    // Not answered: Alice's third attempt and Bob's first one (the note came after his second attempt).
    expect(times.current.answered).toBe(7);
    expect(times.current.medianHours).toBeCloseTo(6, 6);
    // Bob's attempt of 40 days ago, answered after 5 hours, belongs to the window before.
    expect(times.previous.answered).toBe(1);
    expect(times.previous.medianHours).toBeCloseTo(5, 6);
  });

  it('splits by the current group and by the staff member who answered', async () => {
    const times = await loadResponseTimes(admin, {}, 30, now);
    expect(new Set(Object.keys(times.byGroup))).toEqual(new Set([w.a1.id, w.a2.id, w.b1.id]));
    expect(times.byGroup[w.a1.id].answered).toBe(3);
    expect(times.byGroup[w.a1.id].medianHours).toBeCloseTo(2, 6);
    expect(times.byGroup[w.a2.id].answered).toBe(2);
    expect(times.byGroup[w.a2.id].medianHours).toBeCloseTo(5.5, 6);
    expect(times.byGroup[w.b1.id].answered).toBe(2);
    expect(times.byGroup[w.b1.id].medianHours).toBeCloseTo((22.75 + 48) / 2, 6);
    // The answer of a deleted account counts for the group but has no responder; the admin answered in the previous window only.
    expect(new Set(Object.keys(times.byResponder))).toEqual(new Set([w.s1.id, w.s2.id, w.s3.id]));
    expect(times.byResponder[w.s1.id]).toMatchObject({ name: 'Sup1', answered: 2 });
    expect(times.byResponder[w.s1.id].medianHours).toBeCloseTo(2, 6);
    expect(times.byResponder[w.s2.id]).toMatchObject({ name: 'Sup2', answered: 1 });
    expect(times.byResponder[w.s2.id].medianHours).toBeCloseTo(6, 6);
    expect(times.byResponder[w.s3.id]).toMatchObject({ name: 'Sup3', answered: 3 });
    expect(times.byResponder[w.s3.id].medianHours).toBeCloseTo(22.75, 6);
  });

  it('a supervisor gets only the answers given to their own students', async () => {
    const s1 = await loadResponseTimes(sup(w.s1), {}, 30, now);
    expect(s1.current.answered).toBe(3);
    expect(s1.current.medianHours).toBeCloseTo(2, 6);
    expect(s1.previous.answered).toBe(1);
    expect(Object.keys(s1.byGroup)).toEqual([w.a1.id]);
    expect(new Set(Object.keys(s1.byResponder))).toEqual(new Set([w.s1.id, w.s2.id]));
    const s3 = await loadResponseTimes(sup(w.s3), {}, 30, now);
    expect(s3.current.answered).toBe(4);
    expect(s3.current.medianHours).toBeCloseTo((10 + 22.75) / 2, 6);
    expect(s3.previous).toEqual({ answered: 0, medianHours: null });
    expect(new Set(Object.keys(s3.byGroup))).toEqual(new Set([w.a2.id, w.b1.id]));
  });

  it('filters and windows', async () => {
    const groupA2 = await loadResponseTimes(admin, { groupId: w.a2.id }, 30, now);
    expect(groupA2.current.answered).toBe(2);
    expect(Object.keys(groupA2.byGroup)).toEqual([w.a2.id]);
    const courseB = await loadResponseTimes(admin, { courseId: w.courseB.id }, 30, now);
    expect(courseB.current.answered).toBe(2);
    // One-day windows: the last 24 hours hold Bob's second attempt (answered after 2h); the 24 hours before
    // start exactly at Alice's second attempt (48h ago, answered after 6h) and the start is inclusive.
    const short = await loadResponseTimes(admin, { groupId: w.a1.id }, 1, now);
    expect(short.windowDays).toBe(1);
    expect(short.current.answered).toBe(1);
    expect(short.current.medianHours).toBeCloseTo(2, 6);
    expect(short.previous.answered).toBe(1);
    expect(short.previous.medianHours).toBeCloseTo(6, 6);
    expect(Object.keys(short.byResponder)).toEqual([w.s1.id]);
    const empty = await loadResponseTimes(admin, { courseId: courseC.id }, 30, now);
    expect(empty).toEqual({ windowDays: 30, current: { answered: 0, medianHours: null }, previous: { answered: 0, medianHours: null }, byGroup: {}, byResponder: {} });
  });
});

describe('latest activity feed', () => {
  it('is newest first, mixes attempts and staff actions, and has unique ids', async () => {
    const items = await loadRecentActivity(admin, {}, 100);
    // 11 attempts + 14 staff events.
    expect(items).toHaveLength(25);
    expect(new Set(items.map((i) => i.id)).size).toBe(25);
    for (let i = 1; i < items.length; i += 1) expect(items[i].at.getTime()).toBeLessThanOrEqual(items[i - 1].at.getTime());
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(['attempt', 'feedback', 'internal', 'passed', 'unpassed', 'closed', 'opened']));
    for (const item of items.filter((i) => i.kind === 'attempt')) {
      expect(item.actorName).toBeNull();
      expect(item.attemptNumber).toBeGreaterThanOrEqual(1);
    }
    for (const item of items.filter((i) => i.kind !== 'attempt')) expect(item.attemptNumber).toBeNull();

    expect(items[0]).toMatchObject({ kind: 'opened', studentId: eve.id, studentName: 'Eve', actorName: 'Admin', assignmentTitle: 'HW B', groupName: 'B1', courseTitle: 'Course B' });
    const aliceThird = items.find((i) => i.kind === 'attempt' && i.submissionId === w.aliceA.id && i.attemptNumber === 3);
    expect(aliceThird).toMatchObject({ studentId: w.alice.id, studentName: 'Alice', assignmentTitle: 'HW A', groupName: 'A1', courseTitle: 'Course A' });
    // Every line names the course of its group.
    expect(new Set(items.map((i) => `${i.courseTitle}/${i.groupName}`))).toEqual(new Set(['Course A/A1', 'Course A/A2', 'Course B/B1']));
    expect(aliceThird?.at.getTime()).toBe(ago(24).getTime());
    // The author of one note was deleted.
    expect(items.filter((i) => i.kind === 'feedback' && i.actorName === null)).toHaveLength(1);
    expect(items.find((i) => i.kind === 'passed' && i.submissionId === w.aliceB.id)?.actorName).toBe('Sup3');
  });

  it('never carries the text of a note, deactivated students or unpublished assignments', async () => {
    const items = await loadRecentActivity(admin, {}, 100);
    const dump = JSON.stringify(items);
    expect(dump).not.toContain('NOTE-TEXT');
    expect(dump).not.toContain('STUDENT-NOTE');
    expect(dump).not.toContain('SECRET-NOTE');
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(
        ['actorName', 'assignmentTitle', 'at', 'attemptNumber', 'courseTitle', 'groupName', 'id', 'kind', 'studentId', 'studentName', 'submissionId'],
      );
    }
    expect(items.some((i) => i.studentId === zed.id)).toBe(false);
    expect(items.some((i) => i.assignmentTitle === 'Draft A')).toBe(false);
  });

  it('a supervisor sees only their own groups; limits and filters apply', async () => {
    const s1 = await loadRecentActivity(sup(w.s1), {}, 100);
    // Alice: 3 attempts + 3 notes; Bob: 2 + 3 on HW A and 1 + 1 on Open A.
    expect(s1).toHaveLength(13);
    expect(new Set(s1.map((i) => i.studentId))).toEqual(new Set([w.alice.id, w.bob.id]));
    expect(new Set(s1.map((i) => i.groupName))).toEqual(new Set(['A1']));
    expect(new Set(s1.map((i) => i.courseTitle))).toEqual(new Set(['Course A']));
    expect(s1.some((i) => i.assignmentTitle === 'HW B' || i.assignmentTitle === 'Draft A')).toBe(false);
    const s3 = await loadRecentActivity(sup(w.s3), {}, 100);
    expect(new Set(s3.map((i) => i.studentId))).toEqual(new Set([w.alice.id, w.carol.id, dave.id, eve.id]));
    expect(s3.filter((i) => i.studentId === w.alice.id).every((i) => i.groupName === 'B1' && i.courseTitle === 'Course B')).toBe(true);

    expect(await loadRecentActivity(admin)).toHaveLength(12);
    const top3 = await loadRecentActivity(admin, {}, 3);
    expect(top3.map((i) => i.id)).toEqual((await loadRecentActivity(admin, {}, 100)).slice(0, 3).map((i) => i.id));
    expect(await loadRecentActivity(admin, {}, 0)).toEqual([]);
    const groupA2 = await loadRecentActivity(admin, { groupId: w.a2.id }, 100);
    expect(new Set(groupA2.map((i) => i.studentId))).toEqual(new Set([w.carol.id, dave.id]));
    expect(await loadRecentActivity(sup(w.s1), { groupId: w.a2.id }, 100)).toEqual([]);
    expect(await loadRecentActivity(admin, { courseId: courseC.id }, 100)).toEqual([]);
  });
});

describe('staff access to a course or a group page', () => {
  const missing = '00000000-0000-4000-8000-000000000000';

  it('course: admin any, supervisor only where they supervise a group, student never', async () => {
    expect(await getStaffViewableCourse(viewer(w.admin), w.courseA.id)).toEqual({ id: w.courseA.id, title: 'Course A', description: '' });
    expect(await getStaffViewableCourse(viewer(w.admin), courseC.id)).toMatchObject({ id: courseC.id, title: 'Course C' });
    expect(await getStaffViewableCourse(viewer(w.s1), w.courseA.id)).toEqual({ id: w.courseA.id, title: 'Course A', description: '' });
    expect(await getStaffViewableCourse(viewer(w.s1), w.courseB.id)).toBeNull();
    expect(await getStaffViewableCourse(viewer(w.s3), w.courseA.id)).not.toBeNull();
    expect(await getStaffViewableCourse(viewer(w.s3), w.courseB.id)).not.toBeNull();
    expect(await getStaffViewableCourse(viewer(w.s3), courseC.id)).toBeNull();
    expect(await getStaffViewableCourse(viewer(w.alice), w.courseA.id)).toBeNull();
    expect(await getStaffViewableCourse(viewer(w.admin), missing)).toBeNull();
    expect(await getStaffViewableCourse(viewer(w.admin), 'not-an-id')).toBeNull();
  });

  it('group: admin any, supervisor only their own group, student never', async () => {
    const expected = { id: w.a1.id, name: 'A1', courseId: w.courseA.id, courseTitle: 'Course A' };
    expect(await getStaffViewableGroup(viewer(w.admin), w.a1.id)).toEqual(expected);
    expect(await getStaffViewableGroup(viewer(w.admin), c1.id)).toEqual({ id: c1.id, name: 'C1', courseId: courseC.id, courseTitle: 'Course C' });
    expect(await getStaffViewableGroup(viewer(w.s1), w.a1.id)).toEqual(expected);
    expect(await getStaffViewableGroup(viewer(w.s2), w.a1.id)).toEqual(expected);
    // Another supervisor of the same course does not see the group.
    expect(await getStaffViewableGroup(viewer(w.s3), w.a1.id)).toBeNull();
    expect(await getStaffViewableGroup(viewer(w.s1), w.a2.id)).toBeNull();
    expect(await getStaffViewableGroup(viewer(w.s3), w.b1.id)).toMatchObject({ id: w.b1.id, courseTitle: 'Course B' });
    expect(await getStaffViewableGroup(viewer(w.alice), w.a1.id)).toBeNull();
    expect(await getStaffViewableGroup(viewer(w.admin), missing)).toBeNull();
    expect(await getStaffViewableGroup(viewer(w.admin), 'not-an-id')).toBeNull();
  });
});

describe('merging daily series (pure)', () => {
  const day = (d: string, attempts: number, responses: number): DayActivity => ({ day: d, attempts, responses });

  it('sums the series day by day, ordered by day, without touching the inputs', () => {
    const one = [day('2026-11-01', 1, 0), day('2026-11-02', 2, 1), day('2026-11-03', 0, 0)];
    const two = [day('2026-11-01', 3, 2), day('2026-11-02', 0, 0), day('2026-11-03', 4, 5)];
    const merged = mergeActivity([one, two]);
    expect(merged).toEqual([day('2026-11-01', 4, 2), day('2026-11-02', 2, 1), day('2026-11-03', 4, 5)]);
    expect(one[0]).toEqual(day('2026-11-01', 1, 0));
    expect(two[2]).toEqual(day('2026-11-03', 4, 5));
    // Order comes from the days, not from the order of the input.
    expect(mergeActivity([[day('2026-11-03', 1, 1), day('2026-11-01', 1, 1)]]).map((d) => d.day)).toEqual(['2026-11-01', '2026-11-03']);
  });

  it('one series is returned as it is, and an empty list gives an empty series', () => {
    const one = [day('2026-11-01', 1, 2), day('2026-11-02', 3, 4)];
    expect(mergeActivity([one])).toEqual(one);
    expect(mergeActivity([])).toEqual([]);
    expect(mergeActivity([[], []])).toEqual([]);
  });

  it('equals the overall activity when merging the per-course series', async () => {
    const [overall, byCourse] = await Promise.all([loadActivity(admin, {}, 30, now), loadActivityByCourse(admin, 30, now)]);
    expect(mergeActivity(Object.values(byCourse))).toEqual(overall);
  });
});

describe('loadPairs by group', () => {
  it('returns only the rows of that group', async () => {
    const rows = await loadPairs(admin, { courseId: w.courseA.id, groupId: w.a1.id });
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.groupId))).toEqual(new Set([w.a1.id]));
    expect(new Set(rows.map((r) => r.studentId))).toEqual(new Set([w.alice.id, w.bob.id]));
    // The group alone is enough, and it is the same as filtering the whole course by hand.
    const alone = await loadPairs(admin, { groupId: w.a1.id });
    expect(alone).toEqual(rows);
    const byHand = (await loadPairs(admin, { courseId: w.courseA.id })).filter((r) => r.groupId === w.a1.id);
    expect(rows).toEqual(byHand);
  });

  it('a supervisor asking for a group they do not supervise gets nothing', async () => {
    expect(await loadPairs(sup(w.s1), { groupId: w.a2.id })).toEqual([]);
    expect(await loadPairs(sup(w.s1), { courseId: w.courseA.id, groupId: w.a2.id })).toEqual([]);
    expect(await loadPairs(sup(w.s3), { groupId: w.a1.id })).toEqual([]);
    expect((await loadPairs(sup(w.s1), { groupId: w.a1.id })).length).toBeGreaterThan(0);
  });
});

describe('edge cases (pure)', () => {
  const due = new Date('2026-11-10T00:00:00Z');
  const worked = { submissionId: 't', attempts: 1, status: 'reviewed' as const };

  it('the progress map stays rectangular when the rows of two courses are mixed', () => {
    const rows = [
      pair({ studentId: 'x', studentName: 'X', courseId: 'c1', assignmentId: 'a1', assignmentTitle: 'One', dueAt: due, ...worked }),
      pair({ studentId: 'x', studentName: 'X', courseId: 'c1', assignmentId: 'a2', assignmentTitle: 'Two', dueAt: new Date('2026-11-12T00:00:00Z') }),
      pair({ studentId: 'y', studentName: 'Y', courseId: 'c2', assignmentId: 'a3', assignmentTitle: 'Three', dueAt: new Date('2026-11-11T00:00:00Z'), ...worked }),
      pair({ studentId: 'y', studentName: 'Y', courseId: 'c2', assignmentId: 'a4', assignmentTitle: 'Four', dueAt: new Date('2026-11-20T00:00:00Z') }),
    ];
    const map = buildProgressMap(rows, fixedNow);
    expect(map.assignments.map((a) => a.id)).toEqual(['a1', 'a3', 'a2', 'a4']);
    expect(map.rows.map((r) => r.studentId)).toEqual(['x', 'y']);
    for (const row of map.rows) expect(row.cells).toHaveLength(map.assignments.length);
    // X has no row for the other course: filled with a neutral cell by deadline, not linked to anything.
    const x = map.rows[0];
    expect(x.cells[1]).toEqual({ status: 'missing', attempts: 0, isLate: false, closed: false, submissionId: null });
    expect(x.cells[3]).toEqual({ status: 'upcoming', attempts: 0, isLate: false, closed: false, submissionId: null });
    expect(x.cells[0]).toMatchObject({ status: 'reviewed', submissionId: 't' });
    // The counts of a student only cover that student's own rows.
    expect(x.counts.total).toBe(2);
  });

  it('rows without a deadline are ignored by the assignment breakdown and the progress map', () => {
    const rows = [
      pair({ assignmentId: 'a1', assignmentTitle: 'One', dueAt: due }),
      pair({ assignmentId: 'a2', assignmentTitle: 'No deadline', dueAt: null }),
    ];
    expect(breakdownByAssignment(rows, fixedNow).map((a) => a.key)).toEqual(['a1']);
    const map = buildProgressMap(rows, fixedNow);
    expect(map.assignments.map((a) => a.id)).toEqual(['a1']);
    expect(map.rows[0].cells).toHaveLength(1);
  });

  it('a waiting attempt without a time counts in the youngest bucket and does not make anything old', () => {
    const aging = pendingAging([pair({ submissionId: 't', attempts: 1, status: 'submitted', submittedAt: null })], fixedNow);
    expect(aging.total).toBe(1);
    expect(aging.buckets.map((b) => b.count)).toEqual([1, 0, 0, 0]);
    expect(aging.oldestHours).toBe(0);
  });
});

describe('the two sets of definitions agree', () => {
  it('computeStats (metrics) and countStatuses / pendingAging (insights) count the same pairs', async () => {
    const rows = await loadPairs(admin);
    const stats = computeStats(rows, now);
    const counts = countStatuses(rows, now);
    expect(stats.passed).toBe(counts.passed);
    expect(stats.missing).toBe(counts.missing);
    expect(counts.passed).toBeGreaterThan(0);
    expect(counts.missing).toBeGreaterThan(0);
    const aging = pendingAging(rows, now);
    expect(aging.total).toBe(pendingReviews(rows).length);
    expect(aging.total).toBeGreaterThan(0);
  });
});

describe('fixture sanity', () => {
  it('the published assignments used above are the ones of the fixtures', async () => {
    const published = await db.select({ id: assignments.id }).from(assignments).where(eq(assignments.isPublished, true));
    expect(new Set(published.map((a) => a.id))).toEqual(new Set([w.hwA.id, w.hwB.id, w.openA.id]));
  });
});

/**
 * Kept last: this block adds a course of its own, which the counts of the tests above do not expect.
 *
 * Course D / group "A1" (the same name as the group of course A; nobody supervises it), HW D due 2 days ago
 *   Frank · attempts at 50h and 30h; notes attached to attempt 1, written AFTER attempt 2: Sup2 at 28h, Admin at 26h → pending
 *   Gina  · attempts at 60h and 50h; an old note without an attempt by Sup3 at 55h; passed by Sup1 at 40h on attempt 2;
 *           reopened by staff; attempt 3 at 10h                                                               → passed, in the queue
 *   Hana  · one attempt at 30h, passed at that same instant                                                   → passed
 *   Ivy   · two attempts, passed, but the time of the pass was never recorded                                 → passed
 */
describe('answers attached to an attempt, and attempts uploaded after a pass', () => {
  let d1: World['a1'];
  let hwD: World['hwA'];
  let frank: World['alice'];
  let gina: World['alice'];
  let hana: World['alice'];
  let ivy: World['alice'];
  let frankD: World['aliceA'];
  let ginaD: World['aliceA'];

  beforeAll(async () => {
    const [courseD] = await db.insert(courses).values({ title: 'Course D' }).returning();
    [d1] = await db.insert(groups).values({ courseId: courseD.id, name: 'A1' }).returning();
    [hwD] = await db.insert(assignments).values({ courseId: courseD.id, title: 'HW D', dueAt: ago(48) }).returning();
    frank = await makeUser('student', 'Frank');
    gina = await makeUser('student', 'Gina');
    hana = await makeUser('student', 'Hana');
    ivy = await makeUser('student', 'Ivy');
    await db.insert(groupStudents).values([frank, gina, hana, ivy].map((u) => ({ groupId: d1.id, courseId: courseD.id, studentId: u.id })));

    [frankD] = await db.insert(submissions).values({ assignmentId: hwD.id, studentId: frank.id, submittedAt: ago(30) }).returning();
    const frankFirst = await addAttempt(frankD.id, 1, ago(50));
    await addAttempt(frankD.id, 2, ago(30));
    await addEvent(frankD.id, 'feedback', w.s2.id, ago(28), frankFirst.id);
    await addEvent(frankD.id, 'feedback', w.admin.id, ago(26), frankFirst.id);

    [ginaD] = await db
      .insert(submissions)
      .values({ assignmentId: hwD.id, studentId: gina.id, submittedAt: ago(10), isPassed: true, passedAt: ago(40), passedBy: w.s1.id, participation: 'open' })
      .returning();
    await addAttempt(ginaD.id, 1, ago(60));
    await addEvent(ginaD.id, 'feedback', w.s3.id, ago(55));
    const ginaSecond = await addAttempt(ginaD.id, 2, ago(50));
    await addEvent(ginaD.id, 'passed', w.s1.id, ago(40), ginaSecond.id);
    await addEvent(ginaD.id, 'opened', w.s1.id, ago(12));
    await addAttempt(ginaD.id, 3, ago(10));

    const [hanaD] = await db
      .insert(submissions)
      .values({ assignmentId: hwD.id, studentId: hana.id, status: 'reviewed', submittedAt: ago(30), isPassed: true, passedAt: ago(30) })
      .returning();
    await addAttempt(hanaD.id, 1, ago(30));
    const [ivyD] = await db
      .insert(submissions)
      .values({ assignmentId: hwD.id, studentId: ivy.id, status: 'reviewed', submittedAt: ago(30), isPassed: true })
      .returning();
    await addAttempt(ivyD.id, 1, ago(35));
    await addAttempt(ivyD.id, 2, ago(30));
  });

  it('a note attached to attempt 1 but written after attempt 2 answers attempt 1; attempt 2 stays unanswered', async () => {
    const times = await loadResponseTimes(admin, { groupId: d1.id }, 30, now);
    // Frank's first attempt: 50h → 28h = 22 hours (by time alone the note would answer attempt 2 after 2 hours).
    // Gina: the old note without an attempt answers attempt 1 by time (5 hours), the pass answers attempt 2 (10 hours).
    // Unanswered: Frank's second attempt, Gina's third, and the attempts of Hana and Ivy.
    expect(times.current.answered).toBe(3);
    expect(times.current.medianHours).toBeCloseTo(10, 6);
    expect(times.byGroup[d1.id].answered).toBe(3);
    // Only the first answer of an attempt counts: the admin's later note on attempt 1 is not a second answer.
    expect(new Set(Object.keys(times.byResponder))).toEqual(new Set([w.s1.id, w.s2.id, w.s3.id]));
    expect(times.byResponder[w.s2.id]).toMatchObject({ name: 'Sup2', answered: 1 });
    expect(times.byResponder[w.s2.id].medianHours).toBeCloseTo(22, 6);
    expect(times.byResponder[w.s1.id]).toMatchObject({ name: 'Sup1', answered: 1 });
    expect(times.byResponder[w.s1.id].medianHours).toBeCloseTo(10, 6);
    expect(times.byResponder[w.s3.id]).toMatchObject({ name: 'Sup3', answered: 1 });
    expect(times.byResponder[w.s3.id].medianHours).toBeCloseTo(5, 6);
  });

  it('an attached answer written after "now" is still ignored', async () => {
    // As of 29 hours ago Frank's note (28h) did not exist yet: only Gina's two answers remain.
    const earlier = await loadResponseTimes(admin, { groupId: d1.id }, 30, ago(29));
    expect(earlier.current.answered).toBe(2);
    expect(new Set(Object.keys(earlier.byResponder))).toEqual(new Set([w.s1.id, w.s3.id]));
    // As of 27 hours ago the note of Sup2 is the answer; the admin's note comes an hour later.
    const between = await loadResponseTimes(admin, { groupId: d1.id }, 30, ago(27));
    expect(between.current.answered).toBe(3);
    expect(between.byResponder[w.s2.id].medianHours).toBeCloseTo(22, 6);
  });

  it('attempts until pass stop at the pass, also from real rows', async () => {
    const rows = await loadPairs(admin, { groupId: d1.id });
    const of = (u: { id: string }) => rows.find((r) => r.studentId === u.id) as PairRow;
    expect(rows).toHaveLength(4);
    // Gina passed on her second attempt; the third one came after staff reopened the thread.
    expect(of(gina)).toMatchObject({ attempts: 3, passedAttempts: 2, isPassed: true, status: 'submitted' });
    expect(of(frank)).toMatchObject({ attempts: 2, passedAttempts: null, isPassed: false });
    // An attempt uploaded at the very instant of the pass counts.
    expect(of(hana)).toMatchObject({ attempts: 1, passedAttempts: 1, isPassed: true });
    // Without the time of the pass the number is unknown and every attempt counts.
    expect(of(ivy)).toMatchObject({ attempts: 2, passedAttempts: null, isPassed: true });
    expect(attemptsToPass(rows).map((b) => b.count)).toEqual([1, 2, 0, 0, 0]);
    const [assignment] = breakdownByAssignment(rows, now);
    expect(assignment.assignmentId).toBe(hwD.id);
    expect(assignment.avgAttemptsToPass).toBeCloseTo(5 / 3, 6);
    expect(assignment.counts).toEqual({ passed: 3, reviewed: 0, pending: 1, missing: 0, upcoming: 0, total: 4 });
    // The map still shows every attempt of the thread, and the reopened thread is in the review queue.
    const map = buildProgressMap(rows, now);
    expect(map.rows.find((r) => r.studentId === gina.id)?.cells[0]).toMatchObject({ status: 'passed', attempts: 3, submissionId: ginaD.id });
    expect(pendingAging(rows, now).total).toBe(2);
    expect(workStatus(of(frank), now)).toBe('pending');
  });

  it('the feed names the course when two groups share a name', async () => {
    const items = await loadRecentActivity(admin, {}, 200);
    const namedA1 = items.filter((i) => i.groupName === 'A1');
    expect(new Set(namedA1.map((i) => i.courseTitle))).toEqual(new Set(['Course A', 'Course D']));
    const own = await loadRecentActivity(admin, { groupId: d1.id }, 200);
    // Attempts: Frank 2, Gina 3, Hana 1, Ivy 2; staff events: Frank 2, Gina 3.
    expect(own).toHaveLength(13);
    expect(own.every((i) => i.groupName === 'A1' && i.courseTitle === 'Course D' && i.assignmentTitle === 'HW D')).toBe(true);
    expect(new Set(own.map((i) => i.studentId))).toEqual(new Set([frank.id, gina.id, hana.id, ivy.id]));
    // Nobody supervises the group of course D: supervisors of the other "A1" never see it.
    const s1 = await loadRecentActivity(sup(w.s1), {}, 200);
    expect(s1.some((i) => i.courseTitle === 'Course D')).toBe(false);
    expect(await loadAttemptTrend(sup(w.s1), { groupId: d1.id }, now, 30)).toEqual({ current: 0, previous: 0, changePct: null });
    expect(await loadAttemptTrend(admin, { groupId: d1.id }, now, 30)).toEqual({ current: 8, previous: 0, changePct: null });
  });
});
