import { beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { assignments, groupStudents, submissionAttempts, submissionEvents, submissionFiles, submissions } from '@/lib/db/schema';
import { addAttempt, addStaffNote, getOwnThread, getStaffThread, setGrade, setParticipation, setPassed } from '@/lib/submissions';
import type { ProcessedFile } from '@/lib/uploads';
import { buildWorld } from './fixtures';
import { TEST_STORAGE_DIR } from './env';

let w: Awaited<ReturnType<typeof buildWorld>>;

beforeEach(async () => {
  w = await buildWorld();
});

const file = (name = 'a.png'): ProcessedFile => ({
  data: Buffer.from('fake-but-already-validated-bytes'),
  mimeType: 'image/png',
  extension: 'png',
  originalName: name,
});
const as = (u: { id: string; role: 'admin' | 'supervisor' | 'student' }) => ({ id: u.id, role: u.role });
const stored = (key: string) => existsSync(path.join(TEST_STORAGE_DIR, key));
const thread = (id: string) => db.query.submissions.findFirst({ where: eq(submissions.id, id) });

describe('cumulative attempts', () => {
  it('keeps every attempt and its files; nothing is replaced', async () => {
    const first = await addAttempt({ student: as(w.carol), assignmentId: w.openA.id, files: [file('one.png')], note: 'v1' });
    const second = await addAttempt({ student: as(w.carol), assignmentId: w.openA.id, files: [file('two.png'), file('three.png')], note: 'v2' });
    expect(first.number).toBe(1);
    expect(second.number).toBe(2);
    expect(second.submissionId).toBe(first.submissionId);

    const attempts = await db.select().from(submissionAttempts).where(eq(submissionAttempts.submissionId, first.submissionId));
    expect(attempts.map((a) => a.note).sort()).toEqual(['v1', 'v2']);
    const files = await db.select().from(submissionFiles).where(eq(submissionFiles.submissionId, first.submissionId));
    expect(files.map((f) => f.originalName).sort()).toEqual(['one.png', 'three.png', 'two.png']);
    expect(files.every((f) => stored(f.storageKey))).toBe(true);
    expect((await thread(first.submissionId))?.status).toBe('submitted');
  });

  it('applies the deadline to the first attempt only; revisions are never late', async () => {
    // Bob's first attempt was late; a revision after the deadline is accepted even with late work off.
    await db.update(assignments).set({ allowLate: false }).where(eq(assignments.id, w.hwA.id));
    const revision = await addAttempt({ student: as(w.bob), assignmentId: w.hwA.id, files: [file()], note: '' });
    expect(revision.number).toBe(2);
    expect(revision.late).toBe(false);
    expect((await thread(w.bobA.id))?.isLate).toBe(true); // first attempt stays late

    // A first attempt after the deadline is refused when late work is off...
    await db.insert(groupStudents).values({ groupId: w.b1.id, courseId: w.courseB.id, studentId: w.carol.id });
    await db.update(assignments).set({ allowLate: false }).where(eq(assignments.id, w.hwB.id));
    await expect(addAttempt({ student: as(w.carol), assignmentId: w.hwB.id, files: [file()], note: '' })).rejects.toThrow(/انتهى/);
    // ...and accepted, marked late, when allowed.
    await db.update(assignments).set({ allowLate: true }).where(eq(assignments.id, w.hwB.id));
    const late = await addAttempt({ student: as(w.carol), assignmentId: w.hwB.id, files: [file()], note: '' });
    expect(late.late).toBe(true);
  });

  it('students cannot submit to unpublished assignments, other courses, or as staff', async () => {
    await expect(addAttempt({ student: as(w.alice), assignmentId: w.draftA.id, files: [file()], note: '' })).rejects.toThrow();
    await expect(addAttempt({ student: as(w.carol), assignmentId: w.hwB.id, files: [file()], note: '' })).rejects.toThrow();
    await expect(addAttempt({ student: as(w.s1), assignmentId: w.openA.id, files: [file()], note: '' })).rejects.toThrow();
  });
});

describe('participation', () => {
  it('staff can close and open participation for one student', async () => {
    await setParticipation(as(w.s1), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'closed' });
    await expect(addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' })).rejects.toThrow(/أُغلقت/);
    await setParticipation(as(w.s1), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'open' });
    const res = await addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' });
    expect(res.number).toBe(2);
    const kinds = (await db.select().from(submissionEvents).where(eq(submissionEvents.submissionId, w.aliceA.id))).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['closed', 'opened']));
  });

  it('opening works before any upload (e.g. after the deadline) and does not look like pending work', async () => {
    // Existing thread: returns it.
    expect(await setParticipation(as(w.s3), { assignmentId: w.hwB.id, studentId: w.alice.id, state: 'closed' })).toBe(w.aliceB.id);
    // No upload yet: a thread is created that is not "waiting for review".
    const created = await setParticipation(as(w.s3), { assignmentId: w.openA.id, studentId: w.carol.id, state: 'open' });
    const row = await thread(created);
    expect(row?.status).toBe('reviewed');
    expect(row?.participation).toBe('open');
    expect(await db.$count(submissionAttempts, eq(submissionAttempts.submissionId, created))).toBe(0);
  });

  it('only staff who supervise the student can change participation', async () => {
    await expect(setParticipation(as(w.s3), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'closed' })).rejects.toThrow();
    await expect(setParticipation(as(w.alice), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'open' })).rejects.toThrow();
    await expect(setParticipation(as(w.admin), { assignmentId: w.hwB.id, studentId: w.bob.id, state: 'open' })).rejects.toThrow(); // bob not in course B
  });
});

describe('staff notes, pass and grade', () => {
  it('a note to the student marks the latest attempt reviewed; an internal note does not', async () => {
    await addStaffNote(as(w.s1), { submissionId: w.aliceA.id, body: 'internal only', internal: true });
    expect((await thread(w.aliceA.id))?.status).toBe('submitted');
    await addStaffNote(as(w.s2), { submissionId: w.aliceA.id, body: 'fix the loop', internal: false });
    expect((await thread(w.aliceA.id))?.status).toBe('reviewed');
    await expect(addStaffNote(as(w.s1), { submissionId: w.aliceA.id, body: '   ', internal: false })).rejects.toThrow();
  });

  it('a note written on an older attempt does not hide a newer one from the queue', async () => {
    await addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: 'v2' });
    await addStaffNote(as(w.s1), { submissionId: w.aliceA.id, body: 'about v1', internal: false, seenAttemptId: w.aliceA1.id });
    expect((await thread(w.aliceA.id))?.status).toBe('submitted');
    const events = await db.select().from(submissionEvents).where(eq(submissionEvents.submissionId, w.aliceA.id));
    expect(events.at(-1)?.attemptId).toBe(w.aliceA1.id);
  });

  it('a forged attempt id from another thread is ignored', async () => {
    await addStaffNote(as(w.s1), { submissionId: w.aliceA.id, body: 'x', internal: false, seenAttemptId: w.bobA1.id });
    const [event] = await db.select().from(submissionEvents).where(eq(submissionEvents.submissionId, w.aliceA.id));
    expect(event.attemptId).toBe(w.aliceA1.id);
  });

  it('pass closes participation; it is refused if a newer attempt was not seen; it can be undone', async () => {
    await addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: 'v2' });
    await expect(setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: true, seenAttemptId: w.aliceA1.id })).rejects.toThrow(/محاولة جديدة/);
    await setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: true });
    const passed = await thread(w.aliceA.id);
    expect(passed?.isPassed).toBe(true);
    expect(passed?.status).toBe('reviewed');
    await expect(addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' })).rejects.toThrow(/اجتياز/);
    await setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: false });
    expect((await thread(w.aliceA.id))?.isPassed).toBe(false);
    const res = await addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' });
    expect(res.number).toBe(3);
  });

  it('passing and un-passing keeps an explicit "closed" decision', async () => {
    await setParticipation(as(w.s1), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'closed' });
    await setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: true });
    await setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: false });
    expect((await thread(w.aliceA.id))?.participation).toBe('closed');
    await expect(addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' })).rejects.toThrow(/أُغلقت/);
  });

  it('passing resets an "open" override so the pass blocks new attempts', async () => {
    await setParticipation(as(w.s1), { assignmentId: w.hwA.id, studentId: w.alice.id, state: 'open' });
    await setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: true });
    expect((await thread(w.aliceA.id))?.participation).toBe('default');
    await expect(addAttempt({ student: as(w.alice), assignmentId: w.hwA.id, files: [file()], note: '' })).rejects.toThrow(/اجتياز/);
  });

  it('passing twice records a single pass event', async () => {
    await Promise.all([
      setPassed(as(w.s1), { submissionId: w.aliceA.id, passed: true }),
      setPassed(as(w.s2), { submissionId: w.aliceA.id, passed: true }),
    ]);
    const passes = (await db.select().from(submissionEvents).where(eq(submissionEvents.submissionId, w.aliceA.id))).filter((e) => e.kind === 'passed');
    expect(passes).toHaveLength(1);
  });

  it('grades are optional, bounded and staff-only', async () => {
    await setGrade(as(w.s2), { submissionId: w.bobA.id, grade: 88.555 });
    expect((await thread(w.bobA.id))?.grade).toBe(88.56);
    await setGrade(as(w.s2), { submissionId: w.bobA.id, grade: null });
    expect((await thread(w.bobA.id))?.grade).toBeNull();
    await expect(setGrade(as(w.s1), { submissionId: w.bobA.id, grade: 101 })).rejects.toThrow();
    await expect(setGrade(as(w.s1), { submissionId: w.bobA.id, grade: -1 })).rejects.toThrow();
    await expect(setGrade(as(w.s3), { submissionId: w.bobA.id, grade: 10 })).rejects.toThrow(); // other group
    await expect(setGrade(as(w.bob), { submissionId: w.bobA.id, grade: 100 })).rejects.toThrow();
  });
});

describe('what the student sees', () => {
  it("the student's own thread has attempts and notes, but never the grade or internal notes", async () => {
    const own = await getOwnThread(w.carol.id, w.hwA.id);
    expect(own?.attempts).toHaveLength(1);
    expect(own?.events.map((e) => e.body)).toEqual(['Needs work']);
    expect(own).not.toHaveProperty('grade');
    expect(JSON.stringify(own)).not.toContain('SECRET-NOTE');
    expect(JSON.stringify(own)).not.toContain('"grade"');

    const staff = await getStaffThread(w.carolA.id);
    expect(staff.events.map((e) => e.kind).sort()).toEqual(['feedback', 'internal']);
  });
});
