'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/components/forms';
import { assertRole } from '@/lib/auth/current-user';
import { addStaffNote, setGrade, setParticipation, setPassed, SubmissionError } from '@/lib/submissions';
import { str, uuidField } from '@/lib/validation';

function fail(err: unknown): ActionState {
  if (err instanceof SubmissionError) return { status: 'error', message: err.message };
  throw err;
}

function revalidateThread(submissionId: string) {
  revalidatePath(`/staff/submissions/${submissionId}`);
}

const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(uuidField.optional());

const noteSchema = z.object({
  submissionId: uuidField,
  body: z.string().trim().min(1, 'اكتب الملاحظة أولاً').max(5000, 'الملاحظة طويلة جداً'),
  visibility: z.enum(['student', 'internal'], { message: 'اختر لمن الملاحظة' }),
  seenAttemptId: optionalUuid,
});

/** A note on the student's latest attempt: either shown to the student, or internal (staff only). */
export async function addNoteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await assertRole('admin', 'supervisor');
  const parsed = noteSchema.safeParse({
    submissionId: str(formData, 'submissionId'),
    body: str(formData, 'body'),
    // No default: a note is shown to the student only when that button was explicitly used.
    visibility: str(formData, 'visibility'),
    seenAttemptId: str(formData, 'seenAttemptId'),
  });
  if (!parsed.success) return { status: 'error', message: parsed.error.issues[0]?.message ?? 'بيانات غير صحيحة' };
  try {
    await addStaffNote(staff, {
      submissionId: parsed.data.submissionId,
      body: parsed.data.body,
      internal: parsed.data.visibility === 'internal',
      seenAttemptId: parsed.data.seenAttemptId,
    });
  } catch (err) {
    return fail(err);
  }
  revalidateThread(parsed.data.submissionId);
  return {
    status: 'success',
    message: parsed.data.visibility === 'internal' ? 'أُضيفت الملاحظة الداخلية (لا يراها الطالب)' : 'أُرسلت الملاحظة للطالب',
  };
}

const passSchema = z.object({
  submissionId: uuidField,
  passed: z.enum(['true', 'false']),
  seenAttemptId: optionalUuid,
});

export async function setPassedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await assertRole('admin', 'supervisor');
  const parsed = passSchema.safeParse({
    submissionId: str(formData, 'submissionId'),
    passed: str(formData, 'passed'),
    seenAttemptId: str(formData, 'seenAttemptId'),
  });
  if (!parsed.success) return { status: 'error', message: 'بيانات غير صحيحة' };
  const passed = parsed.data.passed === 'true';
  try {
    await setPassed(staff, { submissionId: parsed.data.submissionId, passed, seenAttemptId: parsed.data.seenAttemptId });
  } catch (err) {
    return fail(err);
  }
  revalidateThread(parsed.data.submissionId);
  return { status: 'success', message: passed ? 'تم وضع الاجتياز ✓ وأُغلقت المشاركة' : 'أُلغي الاجتياز' };
}

const gradeSchema = z.object({
  submissionId: uuidField,
  grade: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : Number(v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.').replace(',', '.'))))
    .refine((n) => n === null || Number.isFinite(n), 'الدرجة يجب أن تكون رقماً'),
});

/** Optional staff-only grade. An empty field clears it. */
export async function setGradeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await assertRole('admin', 'supervisor');
  const parsed = gradeSchema.safeParse({ submissionId: str(formData, 'submissionId'), grade: str(formData, 'grade') });
  if (!parsed.success) return { status: 'error', message: parsed.error.issues[0]?.message ?? 'بيانات غير صحيحة' };
  try {
    await setGrade(staff, parsed.data);
  } catch (err) {
    return fail(err);
  }
  revalidateThread(parsed.data.submissionId);
  return { status: 'success', message: parsed.data.grade === null ? 'حُذفت الدرجة' : 'حُفظت الدرجة (لا يراها الطالب)' };
}

const participationSchema = z.object({
  assignmentId: uuidField,
  studentId: uuidField,
  state: z.enum(['open', 'closed', 'default']),
});

/** Opens or closes participation for one student on one assignment. */
export async function setParticipationAction(formData: FormData): Promise<void> {
  const staff = await assertRole('admin', 'supervisor');
  const input = participationSchema.parse({
    assignmentId: str(formData, 'assignmentId'),
    studentId: str(formData, 'studentId'),
    state: str(formData, 'state'),
  });
  const submissionId = await setParticipation(staff, input);
  revalidateThread(submissionId);
  revalidatePath(`/staff/assignments/${input.assignmentId}`);
}
