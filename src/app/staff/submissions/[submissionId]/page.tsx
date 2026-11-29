import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { ActionForm, SubmitButton } from '@/components/forms';
import { Timeline } from '@/components/Timeline';
import { Badge, Card, Notice, PageHeader } from '@/components/ui';
import { requireRole } from '@/lib/auth/current-user';
import { getViewableSubmission } from '@/lib/authz';
import { db } from '@/lib/db';
import { courses, groupStudents, groups, users } from '@/lib/db/schema';
import { formatDateTime, formatNumber } from '@/lib/format';
import { loadPairs, pendingReviews } from '@/lib/metrics';
import { canAddAttempt, getStaffThread } from '@/lib/submissions';
import { isUuid } from '@/lib/validation';
import { addNoteAction, setGradeAction, setParticipationAction, setPassedAction } from '../../actions';

export const metadata: Metadata = { title: 'متابعة حل الطالب' };

export default async function ThreadPage({ params }: { params: Promise<{ submissionId: string }> }) {
  const user = await requireRole('admin', 'supervisor');
  const { submissionId } = await params;
  if (!isUuid(submissionId)) notFound();
  const row = await getViewableSubmission(user, submissionId);
  if (!row) notFound();
  const { submission, assignment } = row;

  const [student, course, membership, thread] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, submission.studentId), columns: { id: true, name: true, email: true } }),
    db.query.courses.findFirst({ where: eq(courses.id, assignment.courseId), columns: { title: true } }),
    db
      .select({ groupName: groups.name })
      .from(groupStudents)
      .innerJoin(groups, eq(groups.id, groupStudents.groupId))
      .where(and(eq(groupStudents.studentId, submission.studentId), eq(groupStudents.courseId, assignment.courseId)))
      .limit(1),
    getStaffThread(submission.id),
  ]);
  const latest = thread.attempts.at(-1) ?? null;
  const participation = canAddAttempt(assignment, {
    participation: submission.participation,
    isPassed: submission.isPassed,
    attemptCount: thread.attempts.length,
  });

  const scope = user.role === 'admin' ? ({ kind: 'all' } as const) : ({ kind: 'supervisor', supervisorId: user.id } as const);
  const nextPending = pendingReviews(await loadPairs(scope, { courseId: assignment.courseId, assignmentId: assignment.id })).find(
    (p) => p.submissionId !== submission.id,
  );

  return (
    <>
      <PageHeader
        title={`${student?.name ?? ''} — ${assignment.title}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Link className="link" href={`/staff/assignments/${assignment.id}`}>
              → كل حلول الواجب
            </Link>
            <span className="text-gray-400">|</span>
            <span>{course?.title}</span>
            {membership[0] ? (
              <>
                <span className="text-gray-400">|</span>
                <span>{membership[0].groupName}</span>
              </>
            ) : null}
          </span>
        }
        actions={
          nextPending ? (
            <Link className="btn btn-secondary btn-sm" href={`/staff/submissions/${nextPending.submissionId}`}>
              التالي بانتظار المراجعة ←
            </Link>
          ) : null
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <Badge>عدد المحاولات: {thread.attempts.length}</Badge>
        {submission.isPassed ? <Badge tone="green">مجتاز ✓</Badge> : null}
        {thread.attempts.length > 0 && submission.status === 'submitted' ? (
          <Badge tone="blue">أحدث محاولة بانتظار المراجعة</Badge>
        ) : thread.attempts.length > 0 && !submission.isPassed ? (
          <Badge tone="purple">تمت مراجعة أحدث محاولة</Badge>
        ) : null}
        {participation.ok ? <Badge tone="green">المشاركة مفتوحة</Badge> : <Badge tone="red">المشاركة مغلقة</Badge>}
        {submission.isLate ? <Badge tone="amber">أول تسليم بعد الموعد</Badge> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="تطور الحل">
            <Timeline attempts={thread.attempts} events={thread.events} audience="staff" />
          </Card>
          <Card title={latest ? `إضافة ملاحظة على المحاولة ${latest.number}` : 'إضافة ملاحظة'}>
            {latest ? (
              <ActionForm action={addNoteAction} className="space-y-3" resetOnSuccess>
                <input type="hidden" name="submissionId" value={submission.id} />
                <input type="hidden" name="seenAttemptId" value={latest.id} />
                <textarea name="body" className="field" rows={4} maxLength={5000} required aria-label="نص الملاحظة" placeholder="اكتب ملاحظتك هنا" />
                {/* Two explicit buttons: the choice is made at every save, so an internal note can never go to the student by mistake. */}
                <div className="flex flex-wrap items-center gap-2">
                  <SubmitButton name="visibility" value="student" pendingText="جارٍ الإرسال…">
                    إرسال للطالب
                  </SubmitButton>
                  <SubmitButton name="visibility" value="internal" variant="secondary">
                    حفظ كملاحظة داخلية (لا يراها الطالب)
                  </SubmitButton>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm text-gray-500">لم يرفع الطالب أي محاولة بعد.</p>
            )}
          </Card>

          <Card title="الاجتياز">
            {/* One form in a fixed position, so its result message survives the page refresh after the action. */}
            {latest ? (
              <ActionForm action={setPassedAction} className="space-y-3">
                <input type="hidden" name="submissionId" value={submission.id} />
                <input type="hidden" name="passed" value={submission.isPassed ? 'false' : 'true'} />
                <input type="hidden" name="seenAttemptId" value={latest.id} />
                {submission.isPassed ? (
                  <Notice tone="success">
                    مجتاز منذ {formatDateTime(submission.passedAt)}.{participation.ok ? ' المشاركة مفتوحة الآن لمحاولات إضافية.' : ' المشاركة مغلقة ما لم تفتحها.'}
                  </Notice>
                ) : (
                  <p className="text-sm text-gray-600">يعتمد المحاولة {latest.number} ويغلق المشاركة. يرى الطالب أنه اجتاز الواجب.</p>
                )}
                <SubmitButton variant={submission.isPassed ? 'secondary' : 'primary'} size={submission.isPassed ? 'sm' : undefined}>
                  {submission.isPassed ? 'إلغاء الاجتياز' : 'وضع اجتياز ✓'}
                </SubmitButton>
              </ActionForm>
            ) : (
              <p className="text-sm text-gray-500">يتاح بعد أول محاولة.</p>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="المشاركة">
            <p className="mb-3 text-sm text-gray-600">
              {participation.ok ? 'يستطيع الطالب إضافة محاولات جديدة الآن.' : `لا يستطيع الطالب إضافة محاولات: ${participation.reason}`}
            </p>
            <form action={setParticipationAction}>
              <input type="hidden" name="assignmentId" value={assignment.id} />
              <input type="hidden" name="studentId" value={submission.studentId} />
              <input type="hidden" name="state" value={participation.ok ? 'closed' : 'open'} />
              <SubmitButton variant={participation.ok ? 'danger' : 'secondary'} size="sm">
                {participation.ok ? 'إغلاق المشاركة 🔒' : 'فتح المشاركة 🔓'}
              </SubmitButton>
            </form>
          </Card>

          <Card title="الدرجة (اختياري)">
            <ActionForm action={setGradeAction} className="space-y-3">
              <input type="hidden" name="submissionId" value={submission.id} />
              <label className="label" htmlFor="grade">
                من {assignment.maxScore} <Badge tone="purple">للإدارة والمشرف فقط</Badge>
              </label>
              <input
                id="grade"
                name="grade"
                inputMode="decimal"
                className="field ltr"
                defaultValue={submission.grade !== null ? String(submission.grade) : ''}
                placeholder={`0 - ${assignment.maxScore}`}
              />
              <SubmitButton size="sm">حفظ الدرجة</SubmitButton>
              {submission.grade !== null ? (
                <p className="text-xs text-gray-500">
                  الحالية: {formatNumber(submission.grade)} من {assignment.maxScore} — {formatDateTime(submission.gradedAt)}
                </p>
              ) : null}
            </ActionForm>
          </Card>

          <Notice tone="info">
            الطالب: <strong>{student?.name}</strong>
            <div className="ltr text-xs">{student?.email}</div>
            <Link className="link mt-2 inline-block text-xs" href={`/staff/students/${submission.studentId}?course=${assignment.courseId}`}>
              عرض أداء الطالب
            </Link>
          </Notice>
        </div>
      </div>
    </>
  );
}
