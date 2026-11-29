import type { DayActivity } from '@/lib/insights-types';
import { formatDay, formatNumber, weekdayOf } from '@/lib/format';
import { INK, SERIES } from '@/components/charts/palette';
import { tipProps } from '@/components/charts/tip';

const ATTEMPTS_LABEL = 'محاولات الطلاب';
const RESPONSES_LABEL = 'ردود المشرفين';
const WEEKEND_BAND = 'rgba(25,25,25,0.035)';
const MAX_COLUMN = 24;
/** Width of the left tick column. */
const TICK_COLUMN = 32;
/** Room above and below the plot for the top/bottom tick text. */
const PLOT_PAD = 14;
/** The scale maximum is picked from peak * HEADROOM so no column ever touches the plot edge. */
const HEADROOM = 1.15;
/** Height of a peak value label plus its 3px gap: the label is kept inside the plot by at least this much. */
const LABEL_ROOM = 14;

/** Smallest "nice" whole number (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^k) that is >= value, never below 2. */
function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 2) return 2;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const mantissa of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const candidate = Math.round(mantissa * magnitude * 1000) / 1000;
    if (Number.isInteger(candidate) && candidate >= value) return candidate;
  }
  return 10 * magnitude;
}

function safe(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** 'YYYY-MM-DD' → '25/11' with Latin digits. */
function dayMonth(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return m && d ? `${d}/${m}` : day;
}

function firstIndexOfMax(values: number[]): number {
  let best = -1;
  let bestValue = 0;
  values.forEach((v, i) => {
    if (v > bestValue) {
      bestValue = v;
      best = i;
    }
  });
  return best;
}

const valueLabelClass = 'pointer-events-none absolute z-20 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium leading-none tabular-nums';

/**
 * Mirrored daily columns: student attempts grow up from a middle baseline, staff responses grow down,
 * both on one scale. Plain HTML/CSS so text stays crisp at any width; time runs left to right.
 */
export function ActivityChart({ days, height = 200 }: { days: DayActivity[]; height?: number }) {
  const count = days.length;
  const attempts = days.map((d) => safe(d.attempts));
  const responses = days.map((d) => safe(d.responses));
  const totalAttempts = attempts.reduce((a, b) => a + b, 0);
  const totalResponses = responses.reduce((a, b) => a + b, 0);
  const isEmpty = totalAttempts === 0 && totalResponses === 0;

  const scale = niceMax(Math.max(0, ...attempts, ...responses) * HEADROOM);
  const plotHeight = Math.max(80, height);
  const tallestAttempt = firstIndexOfMax(attempts);
  const tallestResponse = firstIndexOfMax(responses);

  // One tick per 7th day counted back from the last day; very long periods thin the ticks out so they never collide.
  const tickStep = 7 * Math.max(1, Math.ceil(count / 35));

  const period =
    count > 0 ? `من ${formatDay(days[0].day)} إلى ${formatDay(days[count - 1].day)}` : 'لا توجد أيام في الفترة';
  const ariaLabel = `النشاط اليومي ${period}: إجمالي ${ATTEMPTS_LABEL} ${formatNumber(totalAttempts)}، وإجمالي ${RESPONSES_LABEL} ${formatNumber(totalResponses)}`;

  const column = (value: number, up: boolean, color: string) => {
    if (value <= 0) return null;
    return (
      <div
        aria-hidden="true"
        className="absolute left-1/2 -translate-x-1/2"
        style={{
          [up ? 'bottom' : 'top']: '50%',
          width: `clamp(3px, calc(100% - 2px), ${MAX_COLUMN}px)`,
          height: `${(Math.min(value, scale) / scale) * 50}%`,
          minHeight: 2,
          backgroundColor: color,
          borderRadius: up ? '4px 4px 0 0' : '0 0 4px 4px',
        }}
      />
    );
  };

  return (
    <figure role="img" aria-label={ariaLabel} dir="ltr" className="m-0 w-full">
      <div style={{ paddingTop: PLOT_PAD, paddingBottom: PLOT_PAD }}>
        <div className="flex">
          {/* tick column: scale maximum, zero, scale maximum */}
          <div aria-hidden="true" className="relative shrink-0" style={{ width: TICK_COLUMN, height: plotHeight }}>
            {[
              { top: '0%', text: formatNumber(scale) },
              { top: '50%', text: '0' },
              { top: '100%', text: formatNumber(scale) },
            ].map((tick, i) => (
              <span
                key={i}
                className="absolute right-2 -translate-y-1/2 text-[11px] leading-none tabular-nums"
                style={{ top: tick.top, color: INK.secondary }}
              >
                {tick.text}
              </span>
            ))}
          </div>

          <div className="relative min-w-0 flex-1" style={{ height: plotHeight }}>
            {/* gridlines: solid hairlines, the baseline one step darker */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              {[0, 25, 75].map((top) => (
                <div key={top} className="absolute inset-x-0" style={{ top: `${top}%`, height: 1, backgroundColor: INK.grid }} />
              ))}
              <div className="absolute inset-x-0" style={{ bottom: 0, height: 1, backgroundColor: INK.grid }} />
              <div className="absolute inset-x-0" style={{ top: '50%', height: 1, backgroundColor: INK.axis }} />
            </div>

            <div
              className="absolute inset-0 grid"
              style={{ gridTemplateColumns: `repeat(${Math.max(count, 1)}, minmax(0, 1fr))` }}
            >
              {days.map((d, i) => {
                const weekday = weekdayOf(d.day);
                const isWeekend = weekday === 5 || weekday === 6;
                return (
                  <div key={d.day} className="relative h-full">
                    {isWeekend ? (
                      <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: WEEKEND_BAND }} />
                    ) : null}
                    {column(attempts[i], true, SERIES.attempts)}
                    {column(responses[i], false, SERIES.responses)}
                    {i === tallestAttempt ? (
                      <span
                        aria-hidden="true"
                        className={valueLabelClass}
                        style={{
                          left: '50%',
                          bottom: `min(calc(${50 + (Math.min(attempts[i], scale) / scale) * 50}% + 3px), calc(100% - ${LABEL_ROOM - 3}px))`,
                          color: INK.primary,
                        }}
                      >
                        {formatNumber(attempts[i])}
                      </span>
                    ) : null}
                    {i === tallestResponse ? (
                      <span
                        aria-hidden="true"
                        className={valueLabelClass}
                        style={{
                          left: '50%',
                          top: `min(calc(${50 + (Math.min(responses[i], scale) / scale) * 50}% + 3px), calc(100% - ${LABEL_ROOM - 3}px))`,
                          color: INK.primary,
                        }}
                      >
                        {formatNumber(responses[i])}
                      </span>
                    ) : null}
                    {/* crosshair: full-height hit area above everything else */}
                    <div
                      {...tipProps({
                        title: formatDay(d.day, { weekday: true }),
                        rows: [
                          { label: ATTEMPTS_LABEL, value: formatNumber(attempts[i]), color: SERIES.attempts },
                          { label: RESPONSES_LABEL, value: formatNumber(responses[i]), color: SERIES.responses },
                        ],
                      })}
                      className="absolute inset-0 z-10 bg-transparent hover:bg-[rgba(25,25,25,0.06)]"
                    />
                  </div>
                );
              })}
            </div>

            {isEmpty ? (
              <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-3 text-center text-sm text-gray-600">
                <span className="rounded px-2 py-0.5" style={{ backgroundColor: INK.surface }}>
                  لا يوجد نشاط في هذه الفترة
                </span>
              </div>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2 top-1.5 z-20 hidden text-[11px] leading-none sm:block"
                  style={{ color: INK.secondary }}
                >
                  {ATTEMPTS_LABEL}
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1.5 left-2 z-20 hidden text-[11px] leading-none sm:block"
                  style={{ color: INK.secondary }}
                >
                  {RESPONSES_LABEL}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* date ticks */}
      <div aria-hidden="true" className="relative h-4" style={{ marginLeft: TICK_COLUMN, marginTop: -PLOT_PAD + 4 }}>
        <div className="grid h-full" style={{ gridTemplateColumns: `repeat(${Math.max(count, 1)}, minmax(0, 1fr))` }}>
          {days.map((d, i) => {
            const fromEnd = count - 1 - i;
            if (fromEnd % tickStep !== 0) return <div key={d.day} />;
            return (
              <div key={d.day} className="relative">
                <span
                  className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap text-[11px] leading-4 tabular-nums"
                  style={{ color: INK.secondary }}
                >
                  {fromEnd === 0 ? 'اليوم' : dayMonth(d.day)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </figure>
  );
}
