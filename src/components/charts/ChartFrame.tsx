import type { ReactNode } from 'react';
import { formatNumber } from '@/lib/format';

/** Numbers, and strings without any letter ("50–59", "90–100", "12/3"), are isolated left-to-right and aligned with their header. */
function isNumeric(cell: string | number): boolean {
  return typeof cell === 'number' || !/\p{L}/u.test(cell);
}

/** Formats a table cell: finite numbers with Latin digits, anything else as text (never NaN or Infinity). */
function cellText(cell: string | number): string {
  if (typeof cell === 'number') return Number.isFinite(cell) ? formatNumber(cell) : '—';
  return cell;
}

/**
 * Wraps one chart: an optional title and subtitle, an optional legend, the chart itself and an optional
 * table twin (collapsed under a disclosure) so every value is reachable without the graphics.
 */
export function ChartFrame({
  title,
  subtitle,
  legend,
  table,
  children,
  className,
}: {
  title?: string;
  subtitle?: string;
  legend?: ReactNode;
  table?: { caption: string; head: string[]; rows: (string | number)[][] };
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={className ? `flex flex-col gap-3 ${className}` : 'flex flex-col gap-3'}>
      {(title || subtitle) && (
        <figcaption>
          {title && <div className="text-sm font-semibold text-gray-900">{title}</div>}
          {subtitle && <div className="text-xs text-gray-600">{subtitle}</div>}
        </figcaption>
      )}

      {legend && <div>{legend}</div>}

      <div className="min-w-0">{children}</div>

      {table && (
        <details>
          <summary className="cursor-pointer text-xs text-gray-600">عرض البيانات كجدول</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="table">
              <caption className="sr-only">{table.caption}</caption>
              <thead>
                <tr>
                  {table.head.map((heading, i) => (
                    <th key={`${i}-${heading}`} scope="col">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} className={isNumeric(cell) ? 'ltr text-right' : undefined}>
                        {cellText(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}
