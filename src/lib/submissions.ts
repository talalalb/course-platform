/**
 * Submissions are cumulative: for each (assignment, student) there is one thread, and every upload adds a numbered
 * attempt to it. Nothing is replaced or deleted. Staff write notes on the thread (visible to the student, or internal),
 * mark it as passed, give an optional grade (staff only), and can open or close participation for that student.
 */
import { and, asc, desc, eq, inArray, max, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  assignments,
  groupStudents,
  submissionAttempts,
  submissionEvents,
  submissionFiles,
  submissions,
  users,
} from '@/lib/db/schema';
import { canStaffSeeStudentInCourse, getViewableAssignment, getViewableSubmission } from '@/lib/authz';
import { newStorageKey, removeQuietly, storage } from '@/lib/storage';
import type { ProcessedFile } from '@/lib/uploads';
import type { SessionUser } from '@/lib/auth/sessions';

export class SubmissionError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

type Actor = Pick<SessionUser, 'id' | 'role'>;
export type Participation = 'default' | 'open' | 'closed';
export type EventKind = 'feedback' | 'internal' | 'passed' | 'unpassed' | 'closed' | 'opened';

function assertStaff(actor: Actor) {
  if (actor.role !== 'admin' && actor.role !== 'supervisor') throw new SubmissionError('غير مصرح', 403);
}

// ---------------------------------------------------------------- rules

export type ThreadState = { participation: Participation; isPassed: boolean; attemptCount: number };

/** Upper bound on attempts per student and assignment (storage safety); staff can still open participation. */
export const MAX_ATTEMPTS = 10;

/**
 * May the student add an attempt now?
 * - Staff decisions win: closed = never, open = always.
 * - A passed assignment is finished unless staff open it again.
 * - The deadline applies to the first attempt only; later attempts are revisions and are always allowed.
 */
export function canAddAttempt(
  assignment: { dueAt: Date; allowLate: boolean },
  thread: ThreadState | null,
  now = new Date(),
): { ok: true; late: boolean } | { ok: false; reason: string } {
  const firstAttempt = !thread || thread.attemptCount === 0;
  const pastDue = now.getTime() > assignment.dueAt.getTime();
  if (thread?.participation === 'closed') return { ok: false, reason: 'أُغلقت المشاركة في هذا الواجب' };
  if (thread?.participation === 'open') return { ok: true, late: firstAttempt && pastDue };
  if (thread?.isPassed) return { ok: false, reason: 'تم اجتياز هذا الواجب' };
  if (thread && thread.attemptCount >= MAX_ATTEMPTS) {
    return { ok: false, reason: `وصلت للحد الأقصى (${MAX_ATTEMPTS} محاولات)؛ تواصل مع المشرف ليفتح لك المشاركة` };
  }
  if (!firstAttempt) return { ok: true, late: false };
  if (pastDue && !assignment.allowLate) return { ok: false, reason: 'انتهى موعد التسليم' };
  return { ok: true, late: pastDue };
}

// ---------------------------------------------------------------- reading

export type AttemptView = {
  id: string;
  number: number;
  note: string;
  isLate: boolean;
  submittedAt: Date;
  files: { id: string; originalName: string; mimeType: string; sizeBytes: number }[];
};

export type EventView = {
  id: string;
  kind: EventKind;
  body: string;
  createdAt: Date;
  attemptId: string | null;
  authorName: string | null;
};

async function loadAttempts(submissionId: string): Promise<AttemptView[]> {
  const attempts = await db
    .select()
    .from(submissionAttempts)
    .where(eq(submissionAttempts.submissionId, submissionId))
    .orderBy(asc(submissionAttempts.number));
  if (attempts.length === 0) return [];
  const files = await db
    .select({
      id: submissionFiles.id,
      attemptId: submissionFiles.attemptId,
      originalName: submissionFiles.originalName,
      mimeType: submissionFiles.mimeType,
      sizeBytes: submissionFiles.sizeBytes,
    })
    .from(submissionFiles)
    .where(
      inArray(
        submissionFiles.attemptId,
        attempts.map((a) => a.id),
      ),
    )
    .orderBy(asc(submissionFiles.createdAt));
  return attempts.map((a) => ({
    id: a.id,
    number: a.number,
    note: a.note,
    isLate: a.isLate,
    submittedAt: a.submittedAt,
    files: files.filter((f) => f.attemptId === a.id).map(({ attemptId: _a, ...f }) => f),
  }));
}

async function loadEvents(submissionId: string, includeInternal: boolean): Promise<EventView[]> {
  const conditions = [eq(submissionEvents.submissionId, submissionId)];
  if (!includeInternal) conditions.push(ne(submissionEvents.kind, 'internal'));
  return db
    .select({
      id: submissionEvents.id,
      kind: submissionEvents.kind,
      body: submissionEvents.body,
      createdAt: submissionEvents.createdAt,
      attemptId: submissionEvents.attemptId,
      authorName: users.name,
    })
    .from(submissionEvents)
    .leftJoin(users, eq(users.id, submissionEvents.authorId))
    .where(and(...conditions))
    .orderBy(asc(submissionEvents.createdAt));
}

/** The student's own thread. Never contains the grade or internal notes. */
export async function getOwnThread(studentId: string, assignmentId: string) {
  const [thread] = await db
    .select({
      id: submissions.id,
      status: submissions.status,
      isLate: submissions.isLate,
      isPassed: submissions.isPassed,
      passedAt: submissions.passedAt,
      participation: submissions.participation,
    })
    .from(submissions)
    .where(and(eq(submissions.assignmentId, assignmentId), eq(submissions.studentId, studentId)))
    .limit(1);
  if (!thread) return null;
  const [attempts, events] = await Promise.all([loadAttempts(thread.id), loadEvents(thread.id, false)]);
  return { ...thread, attempts, events };
}

/** Full thread for staff (call only after an access check). Includes internal notes. */
export async function getStaffThread(submissionId: string) {
  const [attempts, events] = await Promise.all([loadAttempts(submissionId), loadEvents(submissionId, true)]);
  return { attempts, events };
}

// ---------------------------------------------------------------- student: add an attempt

/**
 * Adds a new attempt with its files. Earlier attempts are kept.
 * Files are written to storage first and cleaned up if the database step fails.
 */
export async function addAttempt(input: {
  student: Actor;
  assignmentId: string;
  files: ProcessedFile[];
  note: string;
}): Promise<{ submissionId: string; number: number; late: boolean }> {
  if (input.student.role !== 'student') throw new SubmissionError('غير مصرح', 403);
  const assignment = await getViewableAssignment(input.student, input.assignmentId);
  if (!assignment) throw new SubmissionError('الواجب غير موجود', 404);
  if (input.files.length === 0) throw new SubmissionError('اختر ملفاً واحداً على الأقل');

  const stored: { key: string; file: ProcessedFile }[] = [];
  try {
    for (const file of input.files) {
      const key = newStorageKey('submissions', file.extension);
      await storage.put(key, file.data);
      stored.push({ key, file });
    }
  } catch (err) {
    await removeQuietly(stored.map((s) => s.key));
    throw err;
  }

  try {
    return await db.transaction(async (tx) => {
      // One thread per (assignment, student); the row lock serialises concurrent uploads.
      await tx
        .insert(submissions)
        .values({ assignmentId: assignment.id, studentId: input.student.id, status: 'reviewed' })
        .onConflictDoNothing();
      const [thread] = await tx
        .select()
        .from(submissions)
        .where(and(eq(submissions.assignmentId, assignment.id), eq(submissions.studentId, input.student.id)))
        .for('update');
      const [{ value: lastNumber }] = await tx
        .select({ value: max(submissionAttempts.number) })
        .from(submissionAttempts)
        .where(eq(submissionAttempts.submissionId, thread.id));
      const attemptCount = lastNumber ?? 0;
      const check = canAddAttempt(assignment, { participation: thread.participation, isPassed: thread.isPassed, attemptCount });
      if (!check.ok) throw new SubmissionError(check.reason, 409);

      const now = new Date();
      const number = attemptCount + 1;
      const [attempt] = await tx
        .insert(submissionAttempts)
        .values({ submissionId: thread.id, number, note: input.note, isLate: check.late, submittedAt: now })
        .returning({ id: submissionAttempts.id });
      await tx.insert(submissionFiles).values(
        stored.map(({ key, file }) => ({
          submissionId: thread.id,
          attemptId: attempt.id,
          storageKey: key,
          originalName: file.originalName,
          mimeType: file.mimeType,
          sizeBytes: file.data.length,
        })),
      );
      await tx
        .update(submissions)
        .set({ status: 'submitted', submittedAt: now, ...(number === 1 ? { isLate: check.late } : {}) })
        .where(eq(submissions.id, thread.id));
      return { submissionId: thread.id, number, late: check.late };
    });
  } catch (err) {
    await removeQuietly(stored.map((s) => s.key));
    throw err;
  }
}

// ---------------------------------------------------------------- staff actions

async function viewableThreadOrFail(staff: Actor, submissionId: string) {
  assertStaff(staff);
  const row = await getViewableSubmission(staff, submissionId);
  if (!row) throw new SubmissionError('الحل غير موجود', 404);
  return row;
}

/**
 * Adds a note on the attempt the reviewer was looking at. A note to the student marks the thread as reviewed,
 * unless a newer attempt arrived meanwhile (that one still waits for review).
 */
export async function addStaffNote(
  staff: Actor,
  input: { submissionId: string; body: string; internal: boolean; seenAttemptId?: string | null },
): Promise<void> {
  const row = await viewableThreadOrFail(staff, input.submissionId);
  const body = input.body.trim();
  if (!body) throw new SubmissionError('اكتب الملاحظة أولاً');
  await db.transaction(async (tx) => {
    // Same row lock as addAttempt, so a note cannot race with a new upload.
    await tx.select({ id: submissions.id }).from(submissions).where(eq(submissions.id, row.submission.id)).for('update');
    const [latestRow] = await tx
      .select({ id: submissionAttempts.id })
      .from(submissionAttempts)
      .where(eq(submissionAttempts.submissionId, row.submission.id))
      .orderBy(desc(submissionAttempts.number))
      .limit(1);
    const latest = latestRow?.id ?? null;
    let attemptId = latest;
    if (input.seenAttemptId && input.seenAttemptId !== latest) {
      // Only accept an attempt of this same thread (the form field can be forged).
      const [seen] = await tx
        .select({ id: submissionAttempts.id })
        .from(submissionAttempts)
        .where(and(eq(submissionAttempts.id, input.seenAttemptId), eq(submissionAttempts.submissionId, row.submission.id)))
        .limit(1);
      if (seen) attemptId = seen.id;
    }
    await tx.insert(submissionEvents).values({
      submissionId: row.submission.id,
      attemptId,
      authorId: staff.id,
      kind: input.internal ? 'internal' : 'feedback',
      body,
    });
    if (!input.internal && latest && attemptId === latest) {
      await tx.update(submissions).set({ status: 'reviewed' }).where(eq(submissions.id, row.submission.id));
    }
  });
}

/**
 * Marks the assignment as passed (or takes the pass back). A pass blocks new attempts unless staff open
 * participation again; an earlier explicit "closed" decision is kept.
 */
export async function setPassed(
  staff: Actor,
  input: { submissionId: string; passed: boolean; seenAttemptId?: string | null },
): Promise<void> {
  const row = await viewableThreadOrFail(staff, input.submissionId);
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(submissions).where(eq(submissions.id, row.submission.id)).for('update');
    const [latestRow] = await tx
      .select({ id: submissionAttempts.id })
      .from(submissionAttempts)
      .where(eq(submissionAttempts.submissionId, row.submission.id))
      .orderBy(desc(submissionAttempts.number))
      .limit(1);
    const latest = latestRow?.id ?? null;
    if (input.passed) {
      if (!latest) throw new SubmissionError('لا توجد محاولة لاعتمادها');
      if (input.seenAttemptId && input.seenAttemptId !== latest) {
        throw new SubmissionError('وصلت محاولة جديدة من الطالب؛ حدّث الصفحة وراجعها قبل الاجتياز', 409);
      }
    }
    if (current.isPassed === input.passed) return;
    await tx
      .update(submissions)
      .set(
        input.passed
          ? {
              isPassed: true,
              passedAt: new Date(),
              passedBy: staff.id,
              status: 'reviewed',
              // An "open" override would defeat the pass; a "closed" decision stays as it was.
              ...(current.participation === 'open' ? { participation: 'default' as const } : {}),
            }
          : { isPassed: false, passedAt: null, passedBy: null },
      )
      .where(eq(submissions.id, row.submission.id));
    await tx.insert(submissionEvents).values({
      submissionId: row.submission.id,
      attemptId: latest,
      authorId: staff.id,
      kind: input.passed ? 'passed' : 'unpassed',
    });
  });
}

/** Optional grade, visible to staff only. Pass null to clear it. */
export async function setGrade(staff: Actor, input: { submissionId: string; grade: number | null }): Promise<void> {
  const row = await viewableThreadOrFail(staff, input.submissionId);
  if (input.grade === null) {
    await db
      .update(submissions)
      .set({ grade: null, gradedBy: null, gradedAt: null })
      .where(eq(submissions.id, row.submission.id));
    return;
  }
  if (!Number.isFinite(input.grade) || input.grade < 0 || input.grade > row.assignment.maxScore) {
    throw new SubmissionError(`الدرجة يجب أن تكون بين 0 و ${row.assignment.maxScore}`);
  }
  const grade = Math.round(input.grade * 100) / 100;
  await db
    .update(submissions)
    .set({ grade, gradedBy: staff.id, gradedAt: new Date() })
    .where(eq(submissions.id, row.submission.id));
}

/**
 * Opens or closes participation for one student on one assignment. Works even before the student's first
 * upload (for example to let a student submit after the deadline). Returns the thread id.
 */
export async function setParticipation(
  staff: Actor,
  input: { assignmentId: string; studentId: string; state: Participation },
): Promise<string> {
  assertStaff(staff);
  const assignment = await db.query.assignments.findFirst({ where: eq(assignments.id, input.assignmentId) });
  if (!assignment) throw new SubmissionError('الواجب غير موجود', 404);
  const member = await db.query.groupStudents.findFirst({
    where: and(eq(groupStudents.courseId, assignment.courseId), eq(groupStudents.studentId, input.studentId)),
  });
  if (!member || !(await canStaffSeeStudentInCourse(staff, input.studentId, assignment.courseId))) {
    throw new SubmissionError('الطالب غير موجود', 404);
  }
  return db.transaction(async (tx) => {
    // A thread created here has no attempts yet, so it must not look like work waiting for review.
    await tx
      .insert(submissions)
      .values({ assignmentId: assignment.id, studentId: input.studentId, status: 'reviewed' })
      .onConflictDoNothing();
    const [thread] = await tx
      .select()
      .from(submissions)
      .where(and(eq(submissions.assignmentId, assignment.id), eq(submissions.studentId, input.studentId)))
      .for('update');
    if (thread.participation !== input.state) {
      await tx.update(submissions).set({ participation: input.state }).where(eq(submissions.id, thread.id));
      if (input.state !== 'default') {
        await tx.insert(submissionEvents).values({
          submissionId: thread.id,
          authorId: staff.id,
          kind: input.state === 'closed' ? 'closed' : 'opened',
        });
      }
    }
    return thread.id;
  });
}

export async function getAssignment(assignmentId: string) {
  return db.query.assignments.findFirst({ where: eq(assignments.id, assignmentId) });
}
