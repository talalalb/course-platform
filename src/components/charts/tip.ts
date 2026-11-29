/**
 * Hover / focus details for chart marks.
 *
 * Charts are server-rendered markup. A mark that should show details on hover spreads `tipProps(...)`;
 * the single client component <ChartTooltips> (wrapping the page content) reads the `data-tip` attribute
 * and shows one styled tooltip. Tooltips only enhance: every value is also in a label or a table view.
 */

export type TipRow = {
  label: string;
  value: string;
  /** Colour of the short line key drawn before the label (the mark's own colour). */
  color?: string;
};

export type TipData = {
  title: string;
  rows?: TipRow[];
  /** Small secondary line under the rows. */
  note?: string;
};

/** Plain-text version, used as the accessible name of a mark. */
export function tipLabel(data: TipData): string {
  const rows = (data.rows ?? []).map((r) => `${r.label}: ${r.value}`).join('، ');
  return [data.title, rows, data.note].filter(Boolean).join(' — ');
}

/** Spread on the element that represents the mark: `<div {...tipProps({ title, rows })} />`. */
export function tipProps(data: TipData): { 'data-tip': string; 'aria-label': string } {
  return { 'data-tip': JSON.stringify(data), 'aria-label': tipLabel(data) };
}
