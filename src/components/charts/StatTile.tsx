import type { ReactNode } from 'react';
import { SIGNAL } from '@/components/charts/palette';

const ARROW = { up: '▲', down: '▼', flat: '—' } as const;

/**
 * A headline number with an optional change against a named period, a hint and extra content.
 * `tone="critical"` marks a value that needs attention: it is coloured and prefixed with a warning sign,
 * so it does not rely on colour alone.
 */
export function StatTile({
  label,
  value,
  unit,
  delta,
  hint,
  tone = 'default',
  children,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: { text: string; direction: 'up' | 'down' | 'flat'; good: boolean | null; period: string };
  hint?: string;
  tone?: 'default' | 'critical';
  children?: ReactNode;
}) {
  const critical = tone === 'critical';
  const deltaColor = delta ? (delta.good === true ? SIGNAL.goodText : delta.good === false ? SIGNAL.badText : undefined) : undefined;

  return (
    <div className="card flex h-full flex-col p-4">
      <div className="text-xs font-medium text-gray-600">{label}</div>

      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span
          className="text-2xl font-semibold text-gray-900"
          style={critical ? { color: SIGNAL.badText } : undefined}
        >
          {critical ? '⚠ ' : ''}
          {value}
        </span>
        {unit && <span className="text-sm text-gray-600">{unit}</span>}
      </div>

      {delta && (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xs">
          <span
            className={deltaColor ? undefined : 'text-gray-600'}
            style={deltaColor ? { color: deltaColor } : undefined}
          >
            {ARROW[delta.direction]} {delta.text}
          </span>
          <span className="text-gray-500">{delta.period}</span>
        </div>
      )}

      {hint && <div className="mt-1 text-xs text-gray-500">{hint}</div>}

      {/* Pinned to the bottom so tiles of one row line up whatever their text length. */}
      {children && <div className="mt-auto pt-3">{children}</div>}
    </div>
  );
}
