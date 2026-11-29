import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { toCsv } from '@/lib/csv';
import { computeStats, needsAttention, summarizeByStudent, type PairRow } from '@/lib/metrics';
import { utcToZonedInput, zonedLocalToUtc } from '@/lib/time';
import { canAddAttempt } from '@/lib/submissions';

describe('passwords', () => {
  it('verifies the right password only', async () => {
    const hash = await hashPassword('correct horse');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('wrong horse', hash)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', null)).toBe(false);
  });
});

describe('time zone conversion', () => {
  it('treats deadlines as Riyadh time', () => {
    expect(zonedLocalToUtc('2026-11-05T23:59', 'Asia/Riyadh')?.toISOString()).toBe('2026-11-05T20:59:00.000Z');
    expect(utcToZonedInput(new Date('2026-11-05T20:59:00Z'), 'Asia/Riyadh')).toBe('2026-11-05T23:59');
    expect(zonedLocalToUtc('not a date', 'Asia/Riyadh')).toBeNull();
  });

  it('handles daylight-saving zones', () => {
    expect(zonedLocalToUtc('2026-07-01T12:00', 'Europe/London')?.toISOString()).toBe('2026-07-01T11:00:00.000Z');
    expect(zonedLocalToUtc('2026-01-01T12:00', 'Europe/London')?.toISOString()).toBe('2026-01-01T12:00:00.000Z');
  });
});

describe('CSV export', () => {
  it('opens in Excel with Arabic and cannot run formulas', () => {
    const csv = toCsv([
      ['الاسم', 'قيمة'],
      ['=HYPERLINK("http://x")', 'a,b'],
    ]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain('"a,b"');
  });
});

describe('who may add an attempt', () => {
  const now = new Date('2026-11-02T12:00:00Z');
  const open = { dueAt: new Date('2026-11-03T00:00:00Z'), allowLate: false };
  const pastNoLate = { dueAt: new Date('2026-11-01T00:00:00Z'), allowLate: false };
  const pastLate = { dueAt: new Date('2026-11-01T00:00:00Z'), allowLate: true };
  const t = (o: Partial<{ participation: 'default' | 'open' | 'closed'; isPassed: boolean; attemptCount: number }>) => ({
    participation: 'default' as const,
    isPassed: false,
    attemptCount: 0,
    ...o,
  });
  it('first attempt follows the deadline', () => {
    expect(canAddAttempt(open, null, now)).toEqual({ ok: true, late: false });
    expect(canAddAttempt(pastLate, null, now)).toEqual({ ok: true, late: true });
    expect(canAddAttempt(pastNoLate, null, now).ok).toBe(false);
  });
  it('revisions are always allowed and never late', () => {
    expect(canAddAttempt(pastNoLate, t({ attemptCount: 1 }), now)).toEqual({ ok: true, late: false });
  });
  it('caps the number of attempts unless staff open participation', () => {
    expect(canAddAttempt(open, t({ attemptCount: 10 }), now).ok).toBe(false);
    expect(canAddAttempt(open, t({ attemptCount: 9 }), now).ok).toBe(true);
    expect(canAddAttempt(open, t({ attemptCount: 10, participation: 'open' }), now).ok).toBe(true);
  });
  it('staff decisions and pass win', () => {
    expect(canAddAttempt(open, t({ participation: 'closed' }), now).ok).toBe(false);
    expect(canAddAttempt(pastNoLate, t({ participation: 'open' }), now)).toEqual({ ok: true, late: true });
    expect(canAddAttempt(open, t({ isPassed: true, attemptCount: 2 }), now).ok).toBe(false);
    expect(canAddAttempt(open, t({ isPassed: true, attemptCount: 2, participation: 'open' }), now).ok).toBe(true);
  });
});

describe('dashboard numbers', () => {
  const base = {
    groupId: 'g',
    groupName: 'G',
    courseId: 'c',
    courseTitle: 'C',
    studentName: 'S',
    studentEmail: 's@x',
    maxScore: 20,
    assignmentTitle: 'A',
    submittedAt: null,
    reviewedBy: null,
    participation: null,
    passedAttempts: null,
  };
  const past = new Date('2026-10-01T00:00:00Z');
  const future = new Date('2026-12-01T00:00:00Z');
  const now = new Date('2026-11-02T00:00:00Z');
  const rows: PairRow[] = [
    { ...base, studentId: 's1', assignmentId: 'a1', dueAt: past, submissionId: 'x1', attempts: 2, status: 'reviewed', isLate: false, isPassed: true, grade: 15 },
    { ...base, studentId: 's1', assignmentId: 'a2', dueAt: past, submissionId: null, attempts: 0, status: null, isLate: null, isPassed: false, grade: null },
    { ...base, studentId: 's1', assignmentId: 'a3', dueAt: future, submissionId: 'x3', attempts: 1, status: 'submitted', isLate: false, isPassed: false, grade: null },
    { ...base, studentId: 's2', assignmentId: 'a1', dueAt: past, submissionId: 'x4', attempts: 1, status: 'submitted', isLate: true, isPassed: false, grade: null },
    { ...base, studentId: 's2', assignmentId: 'a2', dueAt: past, submissionId: 'x5', attempts: 1, status: 'reviewed', isLate: false, isPassed: false, grade: 10 },
    // A thread opened by staff with no upload yet still counts as missing.
    { ...base, studentId: 's3', assignmentId: 'a1', dueAt: past, submissionId: 'x6', attempts: 0, status: 'reviewed', isLate: false, isPassed: false, grade: null },
    { ...base, studentId: 's4', assignmentId: null, dueAt: null, submissionId: null, attempts: 0, status: null, isLate: null, isPassed: false, grade: null },
  ];

  it('computes rates, missing work and averages from due assignments only', () => {
    const s = computeStats(rows, now);
    expect(s.due).toBe(5);
    expect(s.submittedDue).toBe(3);
    expect(s.submissionRate).toBe(60);
    expect(s.missing).toBe(2);
    expect(s.late).toBe(1);
    expect(s.pending).toBe(2);
    expect(s.reviewed).toBe(2);
    expect(s.passed).toBe(1);
    expect(s.averageGrade).toBe(62.5); // (75% + 50%) / 2
  });

  it('flags students with missing work or a low average', () => {
    const students = summarizeByStudent(rows, now);
    const flagged = needsAttention(students).map((x) => x.studentId);
    expect(flagged).toContain('s1'); // missing a2
    expect(flagged).toContain('s2'); // average 50%
    expect(flagged).toContain('s3'); // missing a1 even though staff opened it
    expect(flagged).not.toContain('s4');
  });
});
