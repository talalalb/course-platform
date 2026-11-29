import type { ReactNode } from 'react';
import { INK, SERIES } from '@/components/charts/palette';
import { formatRelativeTime } from '@/lib/format';
import type { ActivityItem } from '@/lib/insights-types';

const KIND_COLOR: Record<ActivityItem['kind'], string> = {
  attempt: SERIES.attempts,
  feedback: SERIES.responses,
  passed: SERIES.passed,
  internal: SERIES.context,
  unpassed: SERIES.context,
  closed: SERIES.context,
  opened: SERIES.context,
};

function describe(item: ActivityItem): ReactNode {
  const S = <span className="font-medium text-gray-900">{item.studentName}</span>;
  const A = item.actorName ?? 'المشرف';
  const T = `«${item.assignmentTitle}»`;
  switch (item.kind) {
    case 'attempt':
      return <>{S}: المحاولة {item.attemptNumber ?? ''} في {T}</>;
    case 'feedback':
      return <>{A}: ملاحظة إلى {S} في {T}</>;
    case 'internal':
      return <>{A}: ملاحظة داخلية عن {S} في {T}</>;
    case 'passed':
      return <>تم اجتياز {T} — {S}{item.actorName ? ` · ${item.actorName}` : ''}</>;
    case 'unpassed':
      return <>أُلغي اجتياز {T} — {S}</>;
    case 'closed':
      return <>أُغلقت المشاركة: {S} في {T}</>;
    case 'opened':
      return <>فُتحت المشاركة: {S} في {T}</>;
  }
}

/** Compact "latest activity" list; each row links to its submission thread. */
export function ActivityFeed({
  items,
  now,
  emptyText = 'لا يوجد نشاط بعد',
  showCourse = false,
}: {
  items: ActivityItem[];
  now?: Date;
  emptyText?: string;
  /** When true the small second line reads "group · course". */
  showCourse?: boolean;
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm" style={{ color: INK.secondary }}>{emptyText}</p>;
  }
  const ref = now ?? new Date();
  return (
    <ul className="-mx-2">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={'/staff/submissions/' + item.submissionId}
            className="flex items-start gap-3 rounded-lg px-2 py-2 text-gray-900 transition-colors hover:bg-gray-50"
          >
            <span
              aria-hidden="true"
              className="mt-[5px] size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: KIND_COLOR[item.kind] }}
            />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm leading-6 text-gray-900">{describe(item)}</span>
              <span className="block break-words text-xs text-gray-600">{showCourse ? `${item.groupName} · ${item.courseTitle}` : item.groupName}</span>
            </span>
            <span className="shrink-0 whitespace-nowrap pt-0.5 text-xs text-gray-600">{formatRelativeTime(item.at, ref)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
