import { SERIES } from '@/components/charts/palette';

function clampPercent(value: number | null | undefined): number {
  if (value === null || value === undefined || Number.isNaN(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** A single ratio 0..100 against its whole: a light track of the same hue with a fill. */
export function Meter({
  value,
  label,
  color = SERIES.single,
  track = SERIES.singleTrack,
  height = 8,
}: {
  value: number | null;
  label: string;
  color?: string;
  track?: string;
  height?: number;
}) {
  const pct = clampPercent(value);
  return (
    <div role="img" aria-label={label} className="w-full overflow-hidden rounded-full" style={{ backgroundColor: track, height }}>
      {pct > 0 && <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />}
    </div>
  );
}
