import { INK, STATUS_META, STATUS_ORDER } from '@/components/charts/palette';
import { tipProps } from '@/components/charts/tip';
import type { StatusCounts } from '@/lib/insights-types';
import { formatNumber, formatPercent } from '@/lib/format';

export type Part = {
  key: string;
  label: string;
  value: number;
  color: string;
  /** Text colour for a label printed inside the fill (default white). */
  ink?: string;
  /** One-line explanation shown in the hover details. */
  hint?: string;
};

/** The five statuses in stack order, with their label, colour, ink and hint. */
export function partsFromCounts(counts: StatusCounts): Part[] {
  return STATUS_ORDER.map((s) => ({
    key: s,
    label: STATUS_META[s].label,
    value: counts[s],
    color: STATUS_META[s].color,
    ink: STATUS_META[s].ink,
    hint: STATUS_META[s].hint,
  }));
}

/** Clamp anything that is not a positive finite number to 0, so no NaN or negative width can appear. */
function safe(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function totalOf(parts: Part[]): number {
  return parts.reduce((sum, p) => sum + safe(p.value), 0);
}

/** "46%", or "<1%" for a non-zero share that would round to 0. */
function shareText(value: number, total: number): string {
  if (total <= 0 || value <= 0) return '0%';
  const pct = (value / total) * 100;
  return pct < 0.5 ? '<1%' : formatPercent(pct);
}

function ariaFor(parts: Part[], title: string, total: number): string {
  if (total <= 0) return `${title}: لا توجد بيانات بعد`;
  const list = parts
    .filter((p) => safe(p.value) > 0)
    .map((p) => `${p.label} ${formatNumber(p.value, 0)} (${shareText(safe(p.value), total)})`)
    .join('، ');
  return `${title}: ${list}`;
}

function partTip(part: Part, title: string, total: number, unit: string) {
  const v = safe(part.value);
  return tipProps({
    title: `${title} — ${part.label}`,
    rows: [
      { label: 'العدد', value: `${formatNumber(v, 0)}${unit}`, color: part.color },
      { label: 'النسبة', value: shareText(v, total) },
    ],
    note: part.hint,
  });
}

/** One whole split into parts, read at a glance: 28px tall, one block per part, its share printed inside when it fits. */
export function TallSegmentedBar({ parts, title, unit = '' }: { parts: Part[]; title: string; unit?: string }) {
  const total = totalOf(parts);

  if (total <= 0) {
    return (
      <div
        role="img"
        aria-label={ariaFor(parts, title, total)}
        className="flex h-7 items-center justify-center rounded text-xs text-gray-600"
        style={{ backgroundColor: INK.grid, color: INK.secondary }}
      >
        لا توجد بيانات بعد
      </div>
    );
  }

  return (
    <div role="img" aria-label={ariaFor(parts, title, total)} className="flex h-7 w-full gap-0.5">
      {parts
        .filter((p) => safe(p.value) > 0)
        .map((p) => {
          const v = safe(p.value);
          const pct = (v / total) * 100;
          return (
            <div
              key={p.key}
              {...partTip(p, title, total, unit)}
              className="flex min-w-0 items-center justify-start whitespace-nowrap rounded px-2 text-xs font-semibold leading-none"
              style={{
                backgroundColor: p.color,
                color: p.ink ?? '#ffffff',
                flex: `${v} 1 0%`,
                minWidth: 3,
              }}
            >
              {pct >= 14 ? formatPercent(pct) : null}
            </div>
          );
        })}
    </div>
  );
}

/** The same split for list rows, with no text: 8px tall (4px when dense), fully rounded ends. */
export function ThinSegmentedBar({ parts, title, dense = false }: { parts: Part[]; title: string; dense?: boolean }) {
  const total = totalOf(parts);
  const height = dense ? 4 : 8;

  if (total <= 0) {
    return (
      <div
        role="img"
        aria-label={ariaFor(parts, title, total)}
        className="w-full rounded-full"
        style={{ height, backgroundColor: INK.grid }}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={ariaFor(parts, title, total)}
      className="flex w-full gap-0.5 overflow-hidden rounded-full"
      style={{ height }}
    >
      {parts
        .filter((p) => safe(p.value) > 0)
        .map((p) => (
          <div
            key={p.key}
            {...partTip(p, title, total, '')}
            style={{ backgroundColor: p.color, flex: `${safe(p.value)} 1 0%`, minWidth: 3 }}
          />
        ))}
    </div>
  );
}

type StatusBarRow = {
  key: string;
  label: string;
  sublabel?: string;
  href?: string;
  counts: StatusCounts;
  figure: string;
  figureLabel?: string;
};

/** A list with one row per slice: name, thin status bar, headline figure. Bars share the same x positions from 640px. */
export function StatusBarList({ rows, emptyText = 'لا توجد بيانات بعد' }: { rows: StatusBarRow[]; emptyText?: string }) {
  if (rows.length === 0) {
    return <p className="py-4 text-center text-sm text-gray-600">{emptyText}</p>;
  }

  return (
    <ul className="m-0 list-none p-0">
      {rows.map((row, i) => (
        <li
          key={row.key}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_4.5rem]"
          style={i > 0 ? { borderTop: `1px solid ${INK.grid}` } : undefined}
        >
          <div className="col-start-1 row-start-1 min-w-0">
            {row.href ? (
              <a href={row.href} className="link block truncate text-sm font-medium" title={row.label}>
                {row.label}
              </a>
            ) : (
              <span className="block truncate text-sm font-medium text-gray-900" title={row.label}>
                {row.label}
              </span>
            )}
            {row.sublabel ? (
              <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-gray-600" title={row.sublabel}>
                {row.sublabel}
              </span>
            ) : null}
          </div>
          <div className="col-span-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
            <ThinSegmentedBar parts={partsFromCounts(row.counts)} title={row.label} />
          </div>
          <div className="col-start-2 row-start-1 text-end sm:col-start-3">
            <span className="block text-sm font-semibold tabular-nums text-gray-900">{row.figure}</span>
            {row.figureLabel ? <span className="block text-[11px] leading-tight text-gray-600">{row.figureLabel}</span> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
