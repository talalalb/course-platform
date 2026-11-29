import type { TrajectoryPoint } from '@/lib/insights-types';
import { formatDay, formatNumber } from '@/lib/format';
import { INK, SERIES } from './palette';
import { tipProps } from './tip';

/** Most hover columns drawn; longer periods merge neighbouring days. */
const MAX_HIT_COLUMNS = 120;
/** Horizontal room (px) kept right of the plot so the end marker and its ring are never cut. */
const MARKER_ROOM = 'pr-1.5';
const GRID_LINES = 4;

type SeriesKey = 'passed' | 'submitted' | 'due';

/** Header order, which is also the tooltip order. */
const SERIES_ORDER: { key: SeriesKey; label: string; color: string; dashed: boolean }[] = [
  { key: 'passed', label: 'المجتاز', color: SERIES.passed, dashed: false },
  { key: 'submitted', label: 'المسلَّم', color: SERIES.neutral, dashed: false },
  { key: 'due', label: 'المستحق', color: SERIES.context, dashed: true },
];

/** Dash pattern of the "due" target line (screen pixels, the strokes are non-scaling). */
const DASH = '5 4';

function clean(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Pick a tick step so that 4 steps cover `max` and every tick label is an integer:
 * the smallest "nice" step (1, 2, 2.5, 3, 4, 5, 6, 8 times a power of ten) with 4 * step >= max.
 */
function niceStep(max: number): number {
  const target = Math.max(max, 1) / GRID_LINES;
  const mantissas = [1, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (let power = 1; ; power *= 10) {
    for (const m of mantissas) {
      const step = m * (power / 10);
      if (Number.isInteger(step) && step >= target) return step;
    }
  }
}

function pointsAttr(values: number[], x: (i: number) => number, y: (v: number) => number): string {
  return values.map((v, i) => `${x(i).toFixed(3)},${y(v).toFixed(3)}`).join(' ');
}

function LineKey({ color, dashed }: { color: string; dashed: boolean }) {
  return (
    <svg width="14" height="8" viewBox="0 0 14 8" aria-hidden="true" className="shrink-0">
      <line
        x1="0"
        x2="14"
        y1="4"
        y2="4"
        stroke={color}
        strokeWidth="2"
        strokeDasharray={dashed ? '3 2' : undefined}
        strokeLinecap={dashed ? 'butt' : 'round'}
      />
    </svg>
  );
}

export function TrajectoryChart({ points, height = 220 }: { points: TrajectoryPoint[]; height?: number }) {
  const n = points.length;

  if (n === 0) {
    return (
      <figure
        role="img"
        aria-label="مسار التقدم: لا توجد بيانات بعد"
        className="m-0 flex items-center justify-center rounded-lg border text-sm text-gray-600"
        style={{ height: height + 64, borderColor: INK.grid }}
      >
        لا توجد بيانات بعد
      </figure>
    );
  }

  const series: Record<SeriesKey, number[]> = {
    passed: points.map((p) => clean(p.passed)),
    submitted: points.map((p) => clean(p.submitted)),
    due: points.map((p) => clean(p.due)),
  };
  const last = points[n - 1];
  const latest: Record<SeriesKey, number> = {
    passed: series.passed[n - 1],
    submitted: series.submitted[n - 1],
    due: series.due[n - 1],
  };

  // Y scale 0..yMax, with GRID_LINES equal integer steps.
  const rawMax = Math.max(0, ...series.passed, ...series.submitted, ...series.due);
  const step = niceStep(rawMax);
  const yMax = step * GRID_LINES;
  const ticks = Array.from({ length: GRID_LINES + 1 }, (_, k) => step * k);
  const tickWidth = `${Math.max(...ticks.map((t) => formatNumber(t, 0).length)) + 1}ch`;

  // Plot coordinates: x as 0..100 (a single point sits in the middle), y as 0..100 from the top.
  const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const y = (v: number) => 100 - (v / yMax) * 100;

  // Hover columns: one per day, or per group of days beyond MAX_HIT_COLUMNS.
  const group = Math.ceil(n / MAX_HIT_COLUMNS);
  const hits = Array.from({ length: Math.ceil(n / group) }, (_, j) => {
    const first = j * group;
    const end = Math.min(n - 1, first + group - 1);
    const rep = points[Math.floor((first + end) / 2)];
    const repIndex = Math.floor((first + end) / 2);
    const left = n === 1 ? 0 : Math.max(0, ((first - 0.5) / (n - 1)) * 100);
    const right = n === 1 ? 100 : Math.min(100, ((end + 0.5) / (n - 1)) * 100);
    return {
      key: `${first}-${end}`,
      left,
      width: right - left,
      tip: tipProps({
        title: formatDay(rep.day, { weekday: true }),
        rows: SERIES_ORDER.map((s) => ({ label: s.label, value: formatNumber(series[s.key][repIndex], 0), color: s.color })),
      }),
    };
  });

  // Date labels: first, last ("اليوم") and up to three evenly spaced days in between.
  const labelIndexes =
    n === 1 ? [0] : [...new Set([0, ...[1, 2, 3].map((k) => Math.round((k * (n - 1)) / 4)), n - 1])].sort((a, b) => a - b);
  const labels = labelIndexes.map((i) => {
    const edge = n === 1 ? 'center' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    return { i, edge, text: i === n - 1 && n > 1 ? 'اليوم' : formatDay(points[i].day) };
  });

  const ariaLabel =
    n === 1
      ? `مسار التقدم في ${formatDay(last.day, { year: true })}: المجتاز ${formatNumber(latest.passed, 0)}، المسلَّم ${formatNumber(latest.submitted, 0)}، المستحق ${formatNumber(latest.due, 0)}`
      : `مسار التقدم من ${formatDay(points[0].day, { year: true })} إلى ${formatDay(last.day, { year: true })}، آخر القيم: المجتاز ${formatNumber(latest.passed, 0)}، المسلَّم ${formatNumber(latest.submitted, 0)}، المستحق ${formatNumber(latest.due, 0)}`;

  return (
    <figure role="img" aria-label={ariaLabel} className="@container m-0">
      {/* Legend and direct labels in one row: line key, name, latest value. */}
      <div dir="rtl" className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        {SERIES_ORDER.map((s) => (
          <div key={s.key} className="flex items-center gap-2 text-sm">
            <LineKey color={s.color} dashed={s.dashed} />
            <span className="text-gray-600">{s.label}</span>
            <span className="font-semibold text-gray-900">{formatNumber(latest[s.key], 0)}</span>
          </div>
        ))}
      </div>

      <div dir="ltr">
        <div className="flex pt-2">
          {/* Y tick labels */}
          <div
            aria-hidden="true"
            className="relative shrink-0 text-[11px] leading-none tabular-nums text-gray-600"
            style={{ width: tickWidth, height }}
          >
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute right-0 -translate-y-1/2"
                style={{ top: `${y(t)}%`, paddingRight: '0.5ch' }}
              >
                {formatNumber(t, 0)}
              </span>
            ))}
          </div>

          {/* Plot */}
          <div className={`min-w-0 flex-1 ${MARKER_ROOM}`}>
            <div className="relative" style={{ height }}>
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="absolute inset-0 h-full w-full overflow-visible"
              >
                {ticks.slice(1).map((t) => (
                  <line
                    key={t}
                    x1="0"
                    x2="100"
                    y1={y(t)}
                    y2={y(t)}
                    stroke={INK.grid}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    shapeRendering="crispEdges"
                  />
                ))}
                <line
                  x1="0"
                  x2="100"
                  y1="100"
                  y2="100"
                  stroke={INK.axis}
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                  shapeRendering="crispEdges"
                />
                {n > 1 && (
                  <>
                    <polygon
                      points={`${pointsAttr(series.passed, x, y)} 100,100 0,100`}
                      fill={SERIES.passed}
                      fillOpacity="0.1"
                      stroke="none"
                    />
                    {[...SERIES_ORDER].reverse().map((s) => (
                      <polyline
                        key={s.key}
                        points={pointsAttr(series[s.key], x, y)}
                        fill="none"
                        stroke={s.color}
                        strokeWidth="2"
                        strokeLinejoin="round"
                        strokeLinecap={s.dashed ? 'butt' : 'round'}
                        strokeDasharray={s.dashed ? DASH : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </>
                )}
              </svg>

              {/* End marker (a single point has nothing to connect, so every series gets its dot). */}
              {(n === 1 ? [...SERIES_ORDER].reverse() : SERIES_ORDER.slice(0, 1)).map((s) => (
                <span
                  key={s.key}
                  aria-hidden="true"
                  className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${x(n - 1)}%`,
                    top: `${y(latest[s.key])}%`,
                    backgroundColor: s.color,
                    boxShadow: `0 0 0 2px ${INK.surface}`,
                  }}
                />
              ))}

              {/* Crosshair: one transparent full-height column per day (or per group of days). */}
              {hits.map((h) => (
                <div
                  key={h.key}
                  {...h.tip}
                  className="absolute top-0 h-full hover:bg-[rgba(25,25,25,0.06)]"
                  style={{ left: `${h.left}%`, width: `${h.width}%` }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Date labels */}
        <div aria-hidden="true" className="mt-2 flex text-[11px] leading-none text-gray-600">
          <div className="shrink-0" style={{ width: tickWidth }} />
          <div className={`min-w-0 flex-1 ${MARKER_ROOM}`}>
            <div className="relative h-4">
              {labels.map((l) => (
                <span
                  key={l.i}
                  dir="rtl"
                  className={`absolute top-0 whitespace-nowrap ${l.edge === 'middle' ? 'hidden @md:block' : ''}`}
                  style={{
                    left: `${x(l.i)}%`,
                    transform: l.edge === 'start' ? 'none' : l.edge === 'end' ? 'translateX(-100%)' : 'translateX(-50%)',
                  }}
                >
                  {l.text}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
