import { INK, STATUS_META, STATUS_ORDER } from '@/components/charts/palette';
import type { StatusCounts, WorkStatus } from '@/lib/insights-types';
import { formatNumber } from '@/lib/format';

/** Shared layout of both legends: a wrapping row of key + label (+ value). */
const LIST_CLASS = 'flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600';

/**
 * Legend for work statuses. Each item shows the status colour, its label and, when `counts` is given,
 * the number of student-assignment pairs in that state. The hint is the native tooltip.
 */
export function StatusLegend({
  counts,
  statuses = STATUS_ORDER,
  className,
}: {
  counts?: StatusCounts;
  statuses?: WorkStatus[];
  className?: string;
}) {
  return (
    <ul className={className ? `${LIST_CLASS} ${className}` : LIST_CLASS}>
      {statuses.map((status) => {
        const meta = STATUS_META[status];
        return (
          <li key={status} className="inline-flex items-center gap-1.5" title={meta.hint}>
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{
                backgroundColor: meta.color,
                boxShadow: status === 'upcoming' ? `inset 0 0 0 1px ${INK.ring}` : undefined,
              }}
            />
            <span>{meta.label}</span>
            {counts && <span className="font-semibold text-gray-900">{formatNumber(counts[status], 0)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Legend for an arbitrary chart series. `shape` picks the key drawn before the label:
 * a square (default), a short solid line, or a short dashed line (for projections or targets).
 */
export function SeriesLegend({
  items,
  className,
}: {
  items: { label: string; color: string; shape?: 'box' | 'line' | 'dashed'; value?: string }[];
  className?: string;
}) {
  return (
    <ul className={className ? `${LIST_CLASS} ${className}` : LIST_CLASS}>
      {items.map((item, index) => {
        const shape = item.shape ?? 'box';
        return (
          <li key={`${index}-${item.label}`} className="inline-flex items-center gap-1.5">
            {shape === 'box' && (
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: item.color }} />
            )}
            {shape === 'line' && (
              <span aria-hidden="true" className="inline-block h-0.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
            )}
            {shape === 'dashed' && (
              <span
                aria-hidden="true"
                className="inline-block w-3.5 shrink-0"
                style={{ borderTop: `2px dashed ${item.color}` }}
              />
            )}
            <span>{item.label}</span>
            {item.value !== undefined && <span className="font-semibold text-gray-900">{item.value}</span>}
          </li>
        );
      })}
    </ul>
  );
}
