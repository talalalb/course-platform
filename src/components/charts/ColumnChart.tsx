import { INK, SERIES } from '@/components/charts/palette';
import { tipProps } from '@/components/charts/tip';
import { formatNumber } from '@/lib/format';
import type { Bucket } from '@/lib/insights-types';

/** Vertical columns for a few ordered buckets (a histogram). HTML + CSS so text stays crisp. */
export function ColumnChart({
  buckets,
  ariaLabel,
  unit,
  color = SERIES.single,
  height = 120,
}: {
  buckets: Bucket[];
  ariaLabel: string;
  unit?: string;
  color?: string;
  height?: number;
}) {
  const counts = buckets.map((b) => (Number.isFinite(b.count) && b.count > 0 ? b.count : 0));
  const max = Math.max(0, ...counts);
  const empty = max === 0;
  /** Room kept above the tallest column for its count. */
  const CAP = 20;
  const usable = Math.max(0, height - CAP);

  return (
    <figure dir="ltr" aria-label={ariaLabel} className="m-0 w-full">
      <div className="relative flex" style={{ height, borderBottom: `1px solid ${INK.axis}` }}>
        {buckets.map((b, i) => {
          const count = counts[i];
          const h = count > 0 ? Math.max(2, Math.round((count / max) * usable)) : 0;
          return (
            <div
              key={b.key}
              {...tipProps({ title: b.label, rows: [{ label: unit ?? 'العدد', value: formatNumber(count), color }] })}
              role="img"
              className="flex min-w-0 flex-1 flex-col items-center justify-end"
            >
              {!empty && (
                <span className="pb-0.5 text-xs leading-4 tabular-nums" style={{ color: count > 0 ? INK.primary : INK.secondary }}>
                  {formatNumber(count)}
                </span>
              )}
              {h > 0 && (
                <div
                  className="rounded-t-[4px] rounded-b-none"
                  style={{ width: 24, maxWidth: '70%', height: h, backgroundColor: color }}
                />
              )}
            </div>
          );
        })}
        {empty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm" style={{ color: INK.secondary }}>
            لا توجد بيانات بعد
          </div>
        )}
      </div>
      <div className="flex pt-1.5">
        {buckets.map((b) => {
          // Ranges such as "90–100" hold no letters: keep them whole and never let the bidi algorithm flip them.
          const isRange = !/\p{L}/u.test(b.label);
          // Labels without a space cannot wrap at all; the others only break between words.
          const nowrap = !/\s/.test(b.label);
          return (
            <div
              key={b.key}
              dir="auto"
              className={`min-w-0 flex-1 px-0.5 text-center text-xs leading-4 ${nowrap ? 'whitespace-nowrap' : ''}`}
              style={{ color: INK.secondary }}
            >
              {isRange ? <bdi dir="ltr">{b.label}</bdi> : b.label}
            </div>
          );
        })}
      </div>
    </figure>
  );
}
