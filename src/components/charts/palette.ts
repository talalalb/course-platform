/**
 * Colour roles for every chart on the dashboards. One place, so a state has the same colour everywhere.
 *
 * The four status hues were validated with the dataviz palette validator (light mode, white surface,
 * ALL pairs, because any two map cells can sit side by side):
 *   "#00b894,#257de0,#f2a600,#dc3c3d" → worst colour-blind ΔE 11.8 (target ≥ 8), worst normal-vision ΔE 23.0 (floor ≥ 15).
 * Aqua and yellow sit below 3:1 contrast on white, so a status never relies on colour alone:
 * every use ships a label, a glyph or a table view next to it.
 */
import type { WorkStatus } from '@/lib/insights-types';

/** Text and chart-furniture inks (text never wears a data colour). */
export const INK = {
  primary: '#191919',
  secondary: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  surface: '#ffffff',
  /** Hairline ring around light fills. */
  ring: 'rgba(11,11,11,0.10)',
} as const;

/**
 * Stack / legend order: finished work first, then work in motion, then what needs attention, then the future.
 * Cool colours (aqua, blue) = fine; warm colours (yellow, red) = someone has to act.
 */
export const STATUS_ORDER: WorkStatus[] = ['passed', 'reviewed', 'pending', 'missing', 'upcoming'];

export type StatusMeta = {
  /** Arabic name shown in legends and tooltips. */
  label: string;
  /** One-line explanation for tooltips. */
  hint: string;
  /** Fill colour of marks. */
  color: string;
  /** Text colour for a label printed inside the fill. */
  ink: string;
  /** Glyph shown in map cells so the state is readable without colour ('' = show the attempt count instead). */
  glyph: string;
};

export const STATUS_META: Record<WorkStatus, StatusMeta> = {
  passed: { label: 'مجتاز', hint: 'اعتمد المشرف الحل', color: '#00b894', ink: '#ffffff', glyph: '✓' },
  reviewed: { label: 'تمت المراجعة', hint: 'ردّ المشرف، وبانتظار تحسين الطالب', color: '#257de0', ink: '#ffffff', glyph: '' },
  pending: { label: 'بانتظار المراجعة', hint: 'أحدث محاولة تنتظر ردّ المشرف', color: '#f2a600', ink: '#0b0b0b', glyph: '' },
  missing: { label: 'لم يُسلَّم', hint: 'انتهى الموعد ولم يُرفع أي حل', color: '#dc3c3d', ink: '#ffffff', glyph: '!' },
  upcoming: { label: 'لم يحن موعده', hint: 'لم يُرفع حل بعد والموعد لم ينتهِ', color: '#e7e7e7', ink: '#666666', glyph: '' },
};

/**
 * Series colours outside the status family.
 * - attempts (students) wear the "pending" yellow: an attempt is what puts work in the supervisor's queue;
 * - responses (staff) wear the "reviewed" blue: a response is what takes it out.
 *   (validated as an adjacent pair: colour-blind ΔE 32.3)
 */
export const SERIES = {
  attempts: STATUS_META.pending.color,
  responses: STATUS_META.reviewed.color,
  /** Single-series magnitude marks (histograms, ranked bars). */
  single: '#257de0',
  /** Lighter step of the same blue for meter tracks. */
  singleTrack: '#cce3fd',
  /** Context series (targets, totals, de-emphasis). */
  context: '#c2c2c2',
  /** Neutral line for a secondary series. */
  neutral: '#666666',
  passed: STATUS_META.passed.color,
} as const;

/** One-hue ordinal ramp, light → dark (validated with --ordinal). For ordered buckets that are not about a work state. */
export const BLUE_RAMP = ['#84b9f3', '#519ced', '#257de0', '#1757ac'] as const;

/**
 * Waiting time of work that waits for the supervisor: the "pending" yellow getting darker the longer it waits
 * (index 0 = under a day … index 3 = a week or more). Blue would read as "reviewed" here.
 * Validated with --ordinal on white: one hue (spread 3°), lightness monotone, every step gap ≥ 0.06,
 * light end 2.05:1 against the surface. Always shown with its label and count.
 */
export const PENDING_RAMP = ['#f2a600', '#c98500', '#9a6400', '#6b4500'] as const;

/** Good / bad colours for deltas and alerts. Always shown with an arrow or icon and a label, never alone. */
export const SIGNAL = {
  goodText: '#006c10',
  badText: '#b3261e',
  critical: '#dc3c3d',
} as const;
