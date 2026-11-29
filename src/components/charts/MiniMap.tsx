import { INK, STATUS_META } from '@/components/charts/palette';
import type { ProgressMapData } from '@/lib/insights-types';

/** A thumbnail of the progress matrix for small multiples: plain squares, no text, no links. */
export function MiniMap({
  data,
  cell = 10,
  gap = 2,
  maxRows = 24,
  ariaLabel,
}: {
  data: ProgressMapData;
  cell?: number;
  gap?: number;
  maxRows?: number;
  ariaLabel: string;
}) {
  const { assignments, rows } = data;
  const cols = assignments.length;
  if (rows.length === 0 || cols === 0) return null;

  const limit = Math.max(1, Math.floor(maxRows));
  const shown = rows.slice(0, limit);
  const hidden = rows.length - shown.length;
  const step = cell + gap;
  const width = cols * step - gap;
  const height = shown.length * step - gap;

  return (
    <div className="inline-block max-w-full align-top">
      <svg
        role="img"
        aria-label={ariaLabel}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto max-w-full"
      >
        {shown.map((row, i) =>
          assignments.map((a, j) => {
            const status = row.cells[j]?.status ?? 'upcoming';
            return (
              <rect
                key={row.studentId + a.id}
                // The first assignment sits on the right, like in the full map.
                x={(cols - 1 - j) * step}
                y={i * step}
                width={cell}
                height={cell}
                rx={2}
                fill={status === 'upcoming' ? INK.grid : STATUS_META[status].color}
              />
            );
          }),
        )}
      </svg>
      {hidden > 0 ? <div className="mt-1 text-[11px] text-gray-600">{'وطلاب آخرون: ' + hidden}</div> : null}
    </div>
  );
}
