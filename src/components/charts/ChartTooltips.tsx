'use client';

/**
 * The hover layer of the chart kit: ONE floating tooltip for whatever `[data-tip]` mark is hovered,
 * focused or tapped inside the wrapped section. Charts stay server-rendered; this is the only client piece.
 *
 *  - mouse / pen: follows the pointer (14px above it, flips below when it does not fit);
 *  - keyboard: anchored above the focused element, hidden on blur or Escape;
 *  - touch: a tap anchors it above the element; it stays until the next tap anywhere or a scroll
 *    (the tap's default action is never prevented, so links still navigate).
 *
 * Everything shown is plain React text nodes; the `data-tip` JSON is treated as untrusted data.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, FocusEvent, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { INK } from '@/components/charts/palette';
import type { TipData, TipRow } from '@/components/charts/tip';

type Box = { left: number; right: number; top: number; bottom: number };

type Shown = {
  data: TipData;
  source: 'pointer' | 'focus' | 'touch';
  /** Pointer position (source "pointer"). */
  x: number;
  y: number;
  /** Bounding box of the target (sources "focus" and "touch"). */
  box?: Box;
  /** The target element, so a focus tooltip can follow it when the page scrolls it into view. */
  el?: Element;
};

const VIEWPORT_PAD = 8;
const POINTER_GAP_ABOVE = 14;
const POINTER_GAP_BELOW = 18;
const ANCHOR_GAP = 8;

/** Parsed `data-tip` per element; the raw string is kept so a re-rendered attribute is re-parsed. */
const cache = new WeakMap<Element, { raw: string; data: TipData | null }>();

/** Only plain colour literals reach the inline style of a line key (the attribute is treated as untrusted). */
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\))$/;

function sanitize(value: unknown): TipData | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.title !== 'string') return null;
  const data: TipData = { title: v.title };
  if (Array.isArray(v.rows)) {
    const rows: TipRow[] = [];
    for (const r of v.rows) {
      if (!r || typeof r !== 'object') continue;
      const row = r as Record<string, unknown>;
      if (typeof row.label !== 'string' || typeof row.value !== 'string') continue;
      rows.push({ label: row.label, value: row.value, color: typeof row.color === 'string' && SAFE_COLOR.test(row.color) ? row.color : undefined });
    }
    if (rows.length) data.rows = rows;
  }
  if (typeof v.note === 'string' && v.note) data.note = v.note;
  return data;
}

function readTip(el: Element): TipData | null {
  const raw = el.getAttribute('data-tip');
  if (raw === null) return null;
  const hit = cache.get(el);
  if (hit && hit.raw === raw) return hit.data;
  let data: TipData | null = null;
  try {
    data = sanitize(JSON.parse(raw));
  } catch {
    data = null;
  }
  cache.set(el, { raw, data });
  return data;
}

function findTarget(node: EventTarget | null): Element | null {
  const el = node as Element | null;
  if (!el || typeof el.closest !== 'function') return null;
  return el.closest('[data-tip]');
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

function isFocusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

const tooltipStyle: CSSProperties = {
  position: 'fixed',
  left: 0,
  top: 0,
  zIndex: 50,
  pointerEvents: 'none',
  width: 'max-content',
  maxWidth: 'min(18rem, calc(100vw - 16px))',
  padding: '8px 12px',
  borderRadius: 8,
  background: INK.surface,
  boxShadow: `0 0 0 1px ${INK.ring}, 0 4px 14px rgba(11, 11, 11, 0.12)`,
  fontSize: 12,
  lineHeight: 1.5,
  color: INK.primary,
  opacity: 0,
  transition: 'opacity 60ms linear',
};

export function ChartTooltips({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<Shown | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => setTip(null), []);

  // Place the tooltip once its size is known (before paint), then fade it in.
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!tip || !el) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (tip.source === 'pointer' || !tip.box) {
      left = tip.x - w / 2;
      top = tip.y - POINTER_GAP_ABOVE - h;
      if (top < VIEWPORT_PAD) top = tip.y + POINTER_GAP_BELOW;
    } else {
      left = (tip.box.left + tip.box.right) / 2 - w / 2;
      top = tip.box.top - ANCHOR_GAP - h;
      if (top < VIEWPORT_PAD) top = tip.box.bottom + ANCHOR_GAP;
    }
    left = Math.max(VIEWPORT_PAD, Math.min(left, vw - VIEWPORT_PAD - w));
    top = Math.max(VIEWPORT_PAD, Math.min(top, vh - VIEWPORT_PAD - h));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) el.style.transition = 'none';
    el.style.opacity = '1';
  }, [tip]);

  // Hide on scroll / resize / Escape and on a tap outside a mark. Listeners live only while mounted.
  useEffect(() => {
    const onScroll = () =>
      setTip((prev) => {
        if (!prev) return prev;
        // Scrolling a focused element into view must not dismiss its own tooltip: follow the element instead.
        if (prev.source === 'focus' && prev.el && prev.el.isConnected) return { ...prev, box: boxOf(prev.el) };
        return null;
      });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setTip(null);
    };
    const onDocPointerDown = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const target = findTarget(e.target);
      if (target && wrapRef.current?.contains(target)) return; // the wrapper's own handler shows it
      setTip(null);
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', hide, { passive: true });
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDocPointerDown, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', hide);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDocPointerDown);
    };
  }, [hide]);

  const showAtPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const target = findTarget(e.target);
    if (!target) return;
    const data = readTip(target);
    if (!data) return;
    setTip({ data, source: 'pointer', x: e.clientX, y: e.clientY });
  };

  const onPointerOut = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const target = findTarget(e.target);
    if (!target) return;
    const related = e.relatedTarget as Node | null;
    if (related && target.contains(related)) return; // still inside the same mark
    setTip((prev) => (prev && prev.source === 'pointer' ? null : prev));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    const target = findTarget(e.target);
    const data = target ? readTip(target) : null;
    if (!target || !data) {
      setTip(null);
      return;
    }
    setTip({ data, source: 'touch', x: 0, y: 0, box: boxOf(target), el: target });
  };

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const target = findTarget(e.target);
    if (!target) return;
    // A mouse click that focuses a link is not keyboard navigation: the pointer tooltip already covers it.
    if (!isFocusVisible(target)) return;
    const data = readTip(target);
    if (!data) return;
    setTip({ data, source: 'focus', x: 0, y: 0, box: boxOf(target), el: target });
  };

  const onBlur = () => setTip((prev) => (prev && prev.source === 'focus' ? null : prev));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') setTip(null);
  };

  return (
    <div
      ref={wrapRef}
      className="contents"
      onPointerOver={showAtPointer}
      onPointerMove={showAtPointer}
      onPointerOut={onPointerOut}
      onPointerDown={onPointerDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      {children}
      {tip ? createPortal(<TooltipBody ref={tipRef} data={tip.data} />, document.body) : null}
    </div>
  );
}

function TooltipBody({ data, ref }: { data: TipData; ref: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} role="tooltip" dir="rtl" style={tooltipStyle}>
      <div style={{ color: INK.secondary }}>{data.title}</div>
      {data.rows?.map((row, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: i === 0 ? 4 : 2 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, color: INK.secondary }}>
            {row.color ? <span aria-hidden style={{ width: 12, height: 2, flexShrink: 0, borderRadius: 1, background: row.color }} /> : null}
            <span>{row.label}</span>
          </span>
          <span style={{ color: INK.primary, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.value}</span>
        </div>
      ))}
      {data.note ? <div style={{ marginTop: 6, color: INK.secondary }}>{data.note}</div> : null}
    </div>
  );
}
