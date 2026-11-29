import type { ReactNode } from 'react';
import { INK, STATUS_META } from '@/components/charts/palette';
import { tipProps } from '@/components/charts/tip';
import { formatDateTime, formatPercent } from '@/lib/format';
import type { MapCell, ProgressMapData } from '@/lib/insights-types';

type MapAssignment = ProgressMapData['assignments'][number];

/** More assignments than this: headers print only the numbers and a numbered title list follows the table. */
const MAX_TITLED_COLUMNS = 8;

const EMPTY_CELL: MapCell = { status: 'upcoming', attempts: 0, isLate: false, closed: false, submissionId: null };

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900';

/** The glyph or number printed inside a cell, so the state stays readable without colour. */
function cellContent(cell: MapCell): string {
  switch (cell.status) {
    case 'passed':
      return STATUS_META.passed.glyph;
    case 'missing':
      return STATUS_META.missing.glyph;
    case 'reviewed':
    case 'pending':
      return String(cell.attempts);
    default:
      return '';
  }
}

/** One 34px square: a link to the submission when there is one, a plain span otherwise. */
function StatusCell({ cell, title }: { cell: MapCell; title: string }) {
  const meta = STATUS_META[cell.status];
  const note = [cell.isLate ? 'أول تسليم بعد الموعد' : null, cell.closed ? 'المشاركة مغلقة' : null]
    .filter(Boolean)
    .join(' · ');
  const tip = tipProps({
    title,
    rows: [
      { label: 'الحالة', value: meta.label, color: meta.color },
      { label: 'المحاولات', value: String(cell.attempts) },
    ],
    note: note || undefined,
  });
  const style = {
    backgroundColor: meta.color,
    color: meta.ink,
    boxShadow: cell.closed
      ? `inset 0 0 0 2px ${INK.primary}`
      : cell.status === 'upcoming'
        ? `inset 0 0 0 1px ${INK.ring}`
        : undefined,
  };
  const className =
    'relative flex size-[34px] items-center justify-center rounded-md text-[13px] font-semibold leading-none tabular-nums';
  const inner: ReactNode = (
    <>
      {cellContent(cell)}
      {cell.isLate ? (
        <span
          aria-hidden="true"
          className="absolute start-[3px] top-[3px] size-1.5 rounded-full"
          style={{ backgroundColor: INK.primary, boxShadow: `0 0 0 1.5px ${INK.surface}` }}
        />
      ) : null}
    </>
  );
  if (cell.submissionId) {
    return (
      <a
        href={'/staff/submissions/' + cell.submissionId}
        {...tip}
        className={`${className} transition-[filter] hover:brightness-95 ${FOCUS_RING}`}
        style={style}
      >
        {inner}
      </a>
    );
  }
  return (
    <span role="img" {...tip} className={className} style={style}>
      {inner}
    </span>
  );
}

/** The small circled assignment number. */
function NumberBadge({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold leading-none tabular-nums"
      style={{ border: `1px solid ${INK.axis}`, color: INK.primary, backgroundColor: INK.surface }}
    >
      {n}
    </span>
  );
}

function assignmentTip(a: MapAssignment) {
  return tipProps({
    title: a.title,
    rows: [{ label: 'الموعد', value: formatDateTime(a.dueAt) }],
    note: a.isDue ? undefined : 'لم يحن موعده بعد',
  });
}

function UpcomingTag() {
  return (
    <span
      className="rounded px-1 py-px text-[10px] font-medium leading-tight"
      style={{ backgroundColor: INK.grid, color: INK.secondary }}
    >
      قادم
    </span>
  );
}

const STICKY_HEAD = 'sticky start-0 z-10 border-e bg-white';

/** The progress matrix: one row per student, one column per assignment (the first assignment is right-most). */
export function ProgressMap({
  data,
  emptyText = 'لا يوجد طلاب بعد',
  courseId,
}: {
  data: ProgressMapData;
  emptyText?: string;
  /** When given, student links open the student page on this course. */
  courseId?: string;
}) {
  const { assignments, rows } = data;
  if (assignments.length === 0) {
    return <p className="py-6 text-center text-sm text-gray-600">لا توجد واجبات منشورة بعد</p>;
  }
  if (rows.length === 0) {
    return <p className="py-6 text-center text-sm text-gray-600">{emptyText}</p>;
  }

  const numbersOnly = assignments.length > MAX_TITLED_COLUMNS;
  const passedAll = rows.reduce((s, r) => s + r.counts.passed, 0);
  const baseAll = rows.reduce((s, r) => s + r.counts.total - r.counts.upcoming, 0);
  const overall = baseAll > 0 ? (passedAll / baseAll) * 100 : null;
  const summary = `خريطة التقدّم — الطلاب: ${rows.length}، الواجبات: ${assignments.length}، نسبة الاجتياز الإجمالية: ${formatPercent(overall)}`;

  return (
    <figure className="m-0" aria-label={summary} data-chart="progress-map">
      <div
        role="region"
        aria-label="جدول تقدّم الطلاب"
        tabIndex={0}
        className={`overflow-x-auto rounded-md ${FOCUS_RING}`}
      >
        {/* Not stretched: columns keep a fixed pitch so the cells read as one map and the pass rate sits next to them. */}
        <table className="w-auto border-separate border-spacing-0 text-sm">
          <caption className="sr-only">
            {summary}. كل صف لطالب وكل عمود لواجب مرتب بحسب الموعد. الخانة تبيّن حالة عمل الطالب في الواجب.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className={`${STICKY_HEAD} w-px whitespace-nowrap px-2 pb-2 text-start align-bottom text-[11px] font-medium text-gray-600`}
                style={{ borderColor: INK.grid }}
              >
                الطالب
              </th>
              {assignments.map((a, i) => (
                <th key={a.id} scope="col" className="px-px pb-2 align-top font-normal">
                  <a
                    href={'/staff/assignments/' + a.id}
                    {...assignmentTip(a)}
                    className={`mx-auto flex flex-col items-center gap-1 rounded px-1 py-0.5 hover:bg-gray-100 ${
                      numbersOnly ? '' : 'w-[5.5rem] max-w-24'
                    } ${FOCUS_RING}`}
                  >
                    <NumberBadge n={i + 1} />
                    {numbersOnly ? null : (
                      <span className="line-clamp-2 text-center text-[11px] leading-snug text-gray-600 [overflow-wrap:anywhere]">
                        {a.title}
                      </span>
                    )}
                    {a.isDue ? null : <UpcomingTag />}
                  </a>
                </th>
              ))}
              <th
                scope="col"
                className="w-px whitespace-nowrap border-s px-3 pb-2 text-center align-bottom text-[11px] font-medium text-gray-600"
                style={{ borderColor: INK.grid }}
              >
                الاجتياز
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.studentId}>
                <th
                  scope="row"
                  className={`${STICKY_HEAD} w-px whitespace-nowrap px-2 py-[1.5px] text-start text-[13px] font-medium`}
                  style={{ borderColor: INK.grid }}
                >
                  <a
                    href={'/staff/students/' + row.studentId + (courseId ? '?course=' + courseId : '')}
                    title={row.studentName}
                    className={`block max-w-[7rem] truncate rounded text-gray-900 hover:underline sm:max-w-40 ${FOCUS_RING}`}
                  >
                    {row.studentName}
                  </a>
                </th>
                {assignments.map((a, j) => (
                  <td key={a.id} className="p-[1.5px] align-middle">
                    <div className="mx-auto w-[34px]">
                      <StatusCell cell={row.cells[j] ?? EMPTY_CELL} title={row.studentName + ' — ' + a.title} />
                    </div>
                  </td>
                ))}
                <td className="border-s px-3 py-[1.5px] text-center align-middle" style={{ borderColor: INK.grid }}>
                  <div className="text-[13px] font-semibold leading-tight tabular-nums text-gray-900">
                    {formatPercent(row.passRate)}
                  </div>
                  <div className="whitespace-nowrap text-[10px] leading-tight text-gray-600">
                    {row.counts.passed + ' من ' + (row.counts.total - row.counts.upcoming)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="row"
                className={`${STICKY_HEAD} border-t px-2 pt-2 text-start text-[11px] font-medium text-gray-600`}
                style={{ borderColor: INK.grid }}
              >
                مجتاز
              </th>
              {assignments.map((a, j) => {
                const passed = rows.filter((r) => r.cells[j]?.status === 'passed').length;
                return (
                  <td
                    key={a.id}
                    className="border-t px-px pt-2 text-center text-[10px] tabular-nums text-gray-600"
                    style={{ borderColor: INK.grid }}
                  >
                    <span dir="ltr">{passed + '/' + rows.length}</span>
                  </td>
                );
              })}
              <td className="border-s border-t" style={{ borderColor: INK.grid }} />
            </tr>
          </tfoot>
        </table>
      </div>

      <figcaption className="mt-3 text-xs leading-relaxed text-gray-600">
        الرقم داخل الخانة = عدد المحاولات · النقطة الداكنة = أول تسليم بعد الموعد · الإطار الداكن = المشاركة مغلقة
      </figcaption>

      {numbersOnly ? (
        <ol
          className="mt-3 grid gap-x-6 gap-y-1.5 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3"
          style={{ borderColor: INK.grid }}
        >
          {assignments.map((a, i) => (
            <li key={a.id} className="flex min-w-0 items-center gap-2 text-xs text-gray-600">
              <NumberBadge n={i + 1} />
              <a
                href={'/staff/assignments/' + a.id}
                className={`min-w-0 truncate rounded hover:underline ${FOCUS_RING}`}
                title={a.title}
              >
                {a.title}
              </a>
              {a.isDue ? null : <UpcomingTag />}
            </li>
          ))}
        </ol>
      ) : null}
    </figure>
  );
}

/** One student's row as a standalone, wrapping strip of squares (student page). */
export function StatusStrip({ assignments, cells }: { assignments: ProgressMapData['assignments']; cells: MapCell[] }) {
  if (assignments.length === 0) {
    return <p className="py-3 text-sm text-gray-600">لا توجد واجبات منشورة بعد</p>;
  }
  const passed = assignments.filter((_, i) => cells[i]?.status === 'passed').length;
  return (
    <div
      role="group"
      aria-label={`حالة الطالب في الواجبات: ${passed} مجتاز من ${assignments.length}`}
      className="flex flex-wrap gap-x-[3px] gap-y-2"
    >
      {assignments.map((a, i) => (
        <div key={a.id} className="flex flex-col items-center gap-1">
          <NumberBadge n={i + 1} />
          <StatusCell cell={cells[i] ?? EMPTY_CELL} title={a.title} />
        </div>
      ))}
    </div>
  );
}
