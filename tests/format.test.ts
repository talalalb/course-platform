import { describe, expect, it } from 'vitest';
import { formatDateTime, formatDay, formatDuration, formatRelativeTime, weekdayOf } from '@/lib/format';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('formatDuration', () => {
  it('shows a dash without a usable value', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(undefined)).toBe('—');
    expect(formatDuration(Number.NaN)).toBe('—');
  });

  it('under one hour: "less than an hour"', () => {
    expect(formatDuration(0.5)).toBe('أقل من ساعة');
  });

  it('whole hours below 48 use the right Arabic plural', () => {
    expect(formatDuration(1)).toBe('ساعة');
    expect(formatDuration(2)).toBe('ساعتان');
    expect(formatDuration(11)).toBe('11 ساعة');
    // Rounded to the nearest hour, so it reads as 48 hours although it is slightly less.
    expect(formatDuration(47.6)).toBe('48 ساعة');
  });

  it('from 48 hours: days in half-day steps below ten days', () => {
    expect(formatDuration(48)).toBe('يومان');
    expect(formatDuration(60)).toBe('2.5 يوم');
    expect(formatDuration(100)).toBe('4 أيام');
    // 9.96 days is rounded to the nearest half day.
    expect(formatDuration(239)).toBe('10 أيام');
  });

  it('from ten days: whole days', () => {
    expect(formatDuration(240)).toBe('10 أيام');
    expect(formatDuration(648)).toBe('27 يومًا');
  });

  it('floor: never names a step that has not been reached yet', () => {
    const floor = { floor: true };
    expect(formatDuration(null, floor)).toBe('—');
    expect(formatDuration(0.9, floor)).toBe('أقل من ساعة');
    expect(formatDuration(1.99, floor)).toBe('ساعة');
    expect(formatDuration(23.6, floor)).toBe('23 ساعة');
    expect(formatDuration(47.6, floor)).toBe('47 ساعة');
    expect(formatDuration(48, floor)).toBe('يومان');
    // 2.79 days stay in the "1–2 days" bucket of the waiting queue, 6.96 days are not a week yet.
    expect(formatDuration(67, floor)).toBe('2.5 يوم');
    expect(formatDuration(71.9, floor)).toBe('2.5 يوم');
    expect(formatDuration(72, floor)).toBe('3 أيام');
    expect(formatDuration(167, floor)).toBe('6.5 يوم');
    expect(formatDuration(6.99 * 24, floor)).toBe('6.5 يوم');
    expect(formatDuration(168, floor)).toBe('7 أيام');
    expect(formatDuration(239, floor)).toBe('9.5 يوم');
    // From ten days: whole days, still rounded down.
    expect(formatDuration(240, floor)).toBe('10 أيام');
    expect(formatDuration(10.9 * 24, floor)).toBe('10 أيام');
    expect(formatDuration(27.9 * 24, floor)).toBe('27 يومًا');
  });

  it('without the option, or with floor: false, values are rounded to the nearest step', () => {
    expect(formatDuration(23.6)).toBe('24 ساعة');
    expect(formatDuration(67)).toBe('3 أيام');
    expect(formatDuration(167)).toBe('7 أيام');
    expect(formatDuration(67, {})).toBe('3 أيام');
    expect(formatDuration(67, { floor: false })).toBe('3 أيام');
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-11-15T12:00:00Z');
  const before = (ms: number) => new Date(now.getTime() - ms);
  const after = (ms: number) => new Date(now.getTime() + ms);

  it('shows a dash without a date', () => {
    expect(formatRelativeTime(null, now)).toBe('—');
    expect(formatRelativeTime(undefined, now)).toBe('—');
  });

  it('under a minute is "now", in both directions', () => {
    expect(formatRelativeTime(before(30 * 1000), now)).toBe('الآن');
    expect(formatRelativeTime(after(30 * 1000), now)).toBe('الآن');
  });

  it('never rounds up into the next unit', () => {
    expect(formatRelativeTime(before(59.6 * MINUTE), now)).toBe('قبل 59 دقيقة');
    expect(formatRelativeTime(after(59.6 * MINUTE), now)).toBe('خلال 59 دقيقة');
    expect(formatRelativeTime(before(23.6 * HOUR), now)).toBe('قبل 23 ساعة');
    expect(formatRelativeTime(after(23.6 * HOUR), now)).toBe('خلال 23 ساعة');
  });

  it('exactly 24 hours is already counted in calendar days', () => {
    expect(formatRelativeTime(before(DAY - 1000), now)).toBe('قبل 23 ساعة');
    expect(formatRelativeTime(before(DAY), now)).toBe('أمس');
    expect(formatRelativeTime(after(DAY), now)).toBe('غدًا');
  });

  it('accepts an ISO string', () => {
    expect(formatRelativeTime(before(59.6 * MINUTE).toISOString(), now)).toBe('قبل 59 دقيقة');
  });

  it('beyond 30 calendar days it falls back to the full date', () => {
    expect(formatRelativeTime(before(30 * DAY), now)).toBe('قبل 30 يومًا');
    expect(formatRelativeTime(after(30 * DAY), now)).toBe('خلال 30 يومًا');
    for (const old of [before(31 * DAY), after(31 * DAY)]) {
      const text = formatRelativeTime(old, now);
      expect(text).toBe(formatDateTime(old));
      expect(text).not.toMatch(/^(قبل|خلال)/);
    }
  });

  describe('from 24 hours on: calendar days of the app time zone (Asia/Riyadh, UTC+3)', () => {
    // Sunday 2026-11-29 at 13:00 in Riyadh.
    const sunday = new Date('2026-11-29T10:00:00Z');
    /** An instant given as Riyadh wall-clock time. */
    const riyadh = (day: string, time: string) => new Date(`${day}T${time}:00+03:00`);

    it('an evening event reads as its own calendar day, not as a count of 24-hour blocks', () => {
      // Saturday 20:00 is 17 hours back: still counted in hours.
      expect(formatRelativeTime(riyadh('2026-11-28', '20:00'), sunday)).toBe('قبل 17 ساعة');
      // Friday 20:00 is 41 hours back (one 24-hour block) but two calendar days back.
      expect(formatRelativeTime(riyadh('2026-11-27', '20:00'), sunday)).toBe('أول أمس');
      // Thursday 20:00: 65 hours, three calendar days.
      expect(formatRelativeTime(riyadh('2026-11-26', '20:00'), sunday)).toBe('قبل 3 أيام');
    });

    it('"أمس" is the whole previous calendar day', () => {
      // Saturday 00:30 is 36.5 hours back and still yesterday.
      expect(formatRelativeTime(riyadh('2026-11-28', '00:30'), sunday)).toBe('أمس');
      expect(formatRelativeTime(riyadh('2026-11-28', '13:00'), sunday)).toBe('أمس');
      // One minute before Saturday starts.
      expect(formatRelativeTime(riyadh('2026-11-27', '23:59'), sunday)).toBe('أول أمس');
    });

    it('the day changes at midnight in Riyadh, not at midnight UTC', () => {
      // 21:30 UTC on Friday is already Saturday 00:30 in Riyadh.
      expect(formatRelativeTime(new Date('2026-11-27T21:30:00Z'), sunday)).toBe('أمس');
      expect(formatRelativeTime(new Date('2026-11-27T20:30:00Z'), sunday)).toBe('أول أمس');
      // Just after midnight, an event of 25 hours ago is two calendar days back.
      const justAfterMidnight = riyadh('2026-11-29', '00:30');
      expect(formatRelativeTime(riyadh('2026-11-27', '23:30'), justAfterMidnight)).toBe('أول أمس');
      expect(formatRelativeTime(riyadh('2026-11-28', '00:10'), justAfterMidnight)).toBe('أمس');
    });

    it('works the same way for the future, and counts calendar days up to 30', () => {
      expect(formatRelativeTime(riyadh('2026-11-30', '20:00'), sunday)).toBe('غدًا');
      expect(formatRelativeTime(riyadh('2026-12-01', '20:00'), sunday)).toBe('بعد الغد');
      expect(formatRelativeTime(riyadh('2026-12-02', '01:00'), sunday)).toBe('خلال 3 أيام');
      // 29 days and 17 hours back is 30 calendar days back; one more day falls back to the date.
      expect(formatRelativeTime(riyadh('2026-10-30', '20:00'), sunday)).toBe('قبل 30 يومًا');
      const older = riyadh('2026-10-29', '20:00');
      expect(formatRelativeTime(older, sunday)).toBe(formatDateTime(older));
    });
  });
});

describe('formatDay', () => {
  it('formats a calendar day, with and without the weekday', () => {
    expect(formatDay('2026-11-25')).toBe('25 نوفمبر');
    expect(formatDay('2026-11-25', { weekday: true })).toBe('الأربعاء، 25 نوفمبر');
  });

  it('returns an invalid day unchanged', () => {
    expect(formatDay('not-a-day')).toBe('not-a-day');
    expect(formatDay('')).toBe('');
  });
});

describe('weekdayOf', () => {
  it('0 = Sunday … 5 = Friday, 6 = Saturday', () => {
    expect(weekdayOf('2026-11-27')).toBe(5);
    expect(weekdayOf('2026-11-28')).toBe(6);
    expect(weekdayOf('2026-11-29')).toBe(0);
  });
});
