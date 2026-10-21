import { useLayoutEffect, useRef, useState } from 'react';
import { cx } from './ui';

export interface Bar {
  key: string;
  label: string;
  value: number;
  /** Tooltip lines (already formatted). */
  detail: string[];
}

/**
 * One-series bar chart (magnitude over time). Thin bars with rounded data ends on a single axis,
 * recessive grid, hover/focus tooltip, and a table equivalent for screen readers. The series is
 * named by the card title, so there is no legend.
 */
export function BarChart({
  bars,
  format,
  height = 220,
  label,
}: {
  bars: Bar[];
  format: (v: number) => string;
  height?: number;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  // Layout effect: measure before the first paint so the chart never shows at the fallback width.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(Math.max(240, Math.floor(el.clientWidth)));
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(240, Math.floor(e!.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(0, ...bars.map((b) => b.value));
  const niceMax = max <= 0 ? 1 : niceCeil(max);
  const left = 56;
  const bottom = 22;
  const top = 8;
  const plotW = width - left - 8;
  const plotH = height - top - bottom;
  const slot = plotW / Math.max(1, bars.length);
  const barW = Math.max(2, Math.min(28, slot * 0.62));
  const y = (v: number) => top + plotH - (v / niceMax) * plotH;
  const ticks = [0, niceMax / 2, niceMax];
  const every = Math.max(1, Math.ceil(bars.length / Math.max(2, Math.floor(plotW / 64))));
  const h = hover !== null ? bars[hover] : null;

  return (
    <div ref={box} className="relative w-full min-w-0 overflow-hidden">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${label}. Highest ${format(max)}.`}
        className="block"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={left}
              x2={width - 8}
              y1={y(t)}
              y2={y(t)}
              className="stroke-line"
              strokeWidth={1}
            />
            <text
              x={left - 8}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              className="fill-ink-subtle text-[11px] tabular-nums"
            >
              {format(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          const bh = Math.max(0, top + plotH - y(b.value));
          return (
            <g key={b.key}>
              {/* Hit target larger than the mark */}
              <rect
                x={left + i * slot}
                y={top}
                width={slot}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${b.label}: ${b.detail.join(', ')}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="outline-none"
              />
              {b.value > 0 && (
                <path
                  d={roundedTop(x, top + plotH - bh, barW, bh, Math.min(4, barW / 2))}
                  className={cx(
                    'pointer-events-none',
                    hover === i ? 'fill-accent-700' : 'fill-accent-500',
                  )}
                />
              )}
              {i % every === 0 && (
                <text
                  x={left + i * slot + slot / 2}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-ink-subtle text-[11px]"
                >
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 min-w-40 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-md"
          style={{
            left: Math.min(width - 170, Math.max(0, left + hover * slot + slot / 2 - 80)),
            top: 0,
          }}
        >
          <p className="font-semibold text-ink">{h.label}</p>
          {h.detail.map((d) => (
            <p key={d} className="text-ink-muted tabular-nums">
              {d}
            </p>
          ))}
        </div>
      )}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>
            {bars.map((b) => (
              <tr key={b.key}>
                <th scope="row">{b.label}</th>
                <td>{b.detail.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function niceCeil(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}
