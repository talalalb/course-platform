import { INK, SERIES } from '@/components/charts/palette';

/** Inner padding so the end marker (and its ring) is never clipped. */
const PAD = 5;

/**
 * A tiny trend line for a stat tile. Time runs left to right. The whole series is drawn in a
 * de-emphasis colour; the last `accentLast` points are redrawn in the accent colour, with an end marker.
 */
export function Sparkline({
  values,
  width = 120,
  height = 32,
  color = SERIES.context,
  accent = SERIES.single,
  accentLast = 7,
  ariaLabel,
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  accent?: string;
  accentLast?: number;
  ariaLabel?: string;
}) {
  const data = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const count = data.length;
  const max = Math.max(0, ...data);
  const innerWidth = Math.max(0, width - 2 * PAD);
  const innerHeight = Math.max(0, height - 2 * PAD);

  // A single point sits at the right end: the current period.
  const x = (i: number) => (count > 1 ? PAD + (i * innerWidth) / (count - 1) : width - PAD);
  const y = (v: number) => (max > 0 ? PAD + (1 - v / max) * innerHeight : height - PAD);
  const points = data.map((v, i) => ({ x: x(i), y: y(v) }));
  const toPath = (list: { x: number; y: number }[]) =>
    list.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');

  const accentCount = Math.min(count, Math.max(1, Math.floor(accentLast) || 1));
  const accentPoints = points.slice(count - accentCount);
  const last = points[count - 1];

  const line = { fill: 'none', strokeWidth: 2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="inline-block shrink-0 align-middle"
      style={{ overflow: 'visible', maxWidth: '100%', height: 'auto' }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel || undefined}
      aria-hidden={ariaLabel ? undefined : true}
    >
      {count > 1 ? <path d={toPath(points)} stroke={color} {...line} /> : null}
      {accentCount > 1 ? <path d={toPath(accentPoints)} stroke={accent} {...line} /> : null}
      {last ? (
        <>
          <circle cx={last.x} cy={last.y} r={6} fill={INK.surface} />
          <circle cx={last.x} cy={last.y} r={4} fill={accent} />
        </>
      ) : null}
    </svg>
  );
}

export default Sparkline;
