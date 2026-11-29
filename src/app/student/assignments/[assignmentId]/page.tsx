import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { FileUploader } from '@/components/FileUploader';
import { Timeline } from '@/components/Timeline';
import { Badge, Card, FileName, Notice, PageHeader, SubmissionStatusBadge } from '@/components/ui';
import { requireRole } from '@/lib/auth/current-user';
import { getViewableAssignment } from '@/lib/authz';
import { db } from '@/lib/db';
import { assignmentFiles, courses } from '@/lib/db/schema';
import { formatDateTime } from '@/lib/format';
import { canAddAttempt, getOwnThread } from '@/lib/submissions';
import { isUuid } from '@/lib/validation';

export const metadata: Metadata = { title: 'الواجب' };

export default async function StudentAssignmentPage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const student = await requireRole('student');
  const { assignmentId } = await params;
  if (!isUuid(assignmentId)) notFound();
  const assignment = await getViewableAssignment(student, assignmentId);
  if (!assignment) notFound();

  const [course, attachments, mine] = await Promise.all([
    db.query.courses.findFirst({ where: eq(courses.id, assignment.courseId), columns: { title: true } }),
    db.select().from(assignmentFiles).where(eq(assignmentFiles.assignmentId, assignment.id)).orderBy(asc(assignmentFiles.createdAt)),
    // Never includes the grade or internal notes.
    getOwnThread(student.id, assignment.id),
  ]);
  const now = new Date();
  const attempts = mine?.attempts ?? [];
  const check = canAddAttempt(
    assignment,
    mine ? { participation: mine.participation, isPassed: mine.isPassed, attemptCount: attempts.length } : null,
    now,
  );

  return (
    <>
      <PageHeader
        title={assignment.title}
        subtitle={
          <Link className="link" href="/student">
            → {course?.title}
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="المطلوب">
            {assignment.description ? (
              <p className="whitespace-pre-wrap text-sm leading-7 text-gray-800">{assignment.description}</p>
            ) : (
              <p className="text-sm text-gray-400">بدون وصف.</p>
            )}
            {attachments.length > 0 ? (
              <div className="mt-4">
                <div className="mb-2 text-xs font-semibold text-gray-500">ملفات الواجب</div>
                <ul className="space-y-1 text-sm">
                  {attachments.map((f) => (
                    <li key={f.id}>
                      <a className="link" href={`/files/a/${f.id}`} target="_blank" rel="noopener">
                        <FileName name={f.originalName} mimeType={f.mimeType} />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>

          {mine?.isPassed ? <Notice tone="success">أحسنت! اجتزت هذا الواجب ✓</Notice> : null}

          {attempts.length > 0 || (mine?.events.length ?? 0) > 0 ? (
            <Card title={`محاولاتك وملاحظات المشرف (${attempts.length} محاولة)`}>
              <Timeline attempts={attempts} events={mine?.events ?? []} audience="student" />
            </Card>
          ) : null}

          {check.ok ? (
            <Card title={attempts.length > 0 ? `إضافة محاولة جديدة (المحاولة ${attempts.length + 1})` : 'تسليم الحل'}>
              {check.late ? (
                <div className="mb-4">
                  <Notice tone="warn">انتهى الموعد، وسيظهر تسليمك على أنه «متأخر».</Notice>
                </div>
              ) : null}
              {attempts.length > 0 ? (
                <p className="mb-3 text-sm text-gray-600">محاولاتك السابقة تبقى محفوظة كما هي؛ المحاولة الجديدة تُضاف بعدها.</p>
              ) : null}
              <FileUploader
                endpoint={`/api/assignments/${assignment.id}/submission`}
                submitLabel={attempts.length > 0 ? 'إضافة المحاولة' : 'تسليم الحل'}
                withNote
              />
            </Card>
          ) : mine?.isPassed ? null : (
            <Notice tone="error">{check.reason}</Notice>
          )}
        </div>

        <div className="space-y-6">
          <Card title="حالة الواجب">
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-gray-500">آخر موعد</dt>
                <dd>{formatDateTime(assignment.dueAt)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-gray-500">الحالة</dt>
                <dd>
                  <SubmissionStatusBadge
                    attempts={attempts.length}
                    status={mine?.status ?? null}
                    isLate={mine?.isLate}
                    isPassed={mine?.isPassed}
                    participation={mine?.participation}
                    dueAt={assignment.dueAt}
                    now={now}
                    audience="student"
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-gray-500">عدد المحاولات</dt>
                <dd>{attempts.length}</dd>
              </div>
              {attempts.length > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-500">آخر تسليم</dt>
                  <dd>{formatDateTime(attempts.at(-1)?.submittedAt)}</dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-gray-500">المشاركة</dt>
                <dd>{check.ok ? <Badge tone="green">مفتوحة</Badge> : <Badge tone="red">مغلقة</Badge>}</dd>
              </div>
              {!assignment.allowLate ? (
                <div className="text-xs text-gray-500">
                  <Badge tone="amber">لا يُقبل أول تسليم بعد الموعد</Badge>
                </div>
              ) : null}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
