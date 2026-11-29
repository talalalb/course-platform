import { INK, SERIES } from '@/components/charts/palette';
import { tipProps, type TipData } from '@/components/charts/tip';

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

export type MeterListItem = {
  key: string;
  label: string;
  sublabel?: string;
  href?: string;
  value: number;
  valueLabel: string;
  tip?: TipData;
};

/** Width reserved after the longest possible bar for the value label. */
const LABEL_SPACE = '4.5rem';

/** Ranked horizontal bars in one hue, in the order given. */
export function MeterList({
  items,
  max,
  color = SERIES.single,
  emptyText = 'لا توجد بيانات بعد',
}: {
  items: MeterListItem[];
  max?: number;
  color?: string;
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm" style={{ color: INK.secondary }}>{emptyText}</p>;
  }
  const safe = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const top = max !== undefined && Number.isFinite(max) && max > 0 ? max : Math.max(0, ...items.map((i) => safe(i.value)));

  return (
    <ul className="space-y-3">
      {items.map((item) => {
        const ratio = top > 0 ? Math.min(1, safe(item.value) / top) : 0;
        const tip = item.tip ?? { title: item.label, rows: [{ label: 'القيمة', value: item.valueLabel, color }] };
        return (
          <li key={item.key} className="grid items-center gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="min-w-0">
              {item.href ? (
                <a href={item.href} className="block truncate text-sm font-medium text-gray-900 hover:underline">
                  {item.label}
                </a>
              ) : (
                <div className="truncate text-sm font-medium text-gray-900">{item.label}</div>
              )}
              {item.sublabel && <div className="truncate text-xs text-gray-600">{item.sublabel}</div>}
            </div>
            <div {...tipProps(tip)} role="img" className="flex h-6 min-w-0 items-center gap-2">
              {ratio > 0 && (
                <div
                  className="h-2 shrink-0 rounded-s-none rounded-e-[4px]"
                  style={{ width: `calc((100% - ${LABEL_SPACE}) * ${ratio})`, backgroundColor: color, minWidth: 2 }}
                />
              )}
              <span className="shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-gray-900">{item.valueLabel}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
