import type { Deck } from "./deck.ts";

export interface Span {
  start: number;
  end: number;
  /** "Ma": millions of years ago (start and end are then negative: -251.9 is 251.9 Ma). */
  unit?: "Ma";
}

/**
 * "768–814" / "768-814" / "768 – 814" → { start: 768, end: 814 }; "800" → { start: 800, end: 800 }.
 * Negative years are BC: "-221–-206". Geological time counts back in millions of years, oldest
 * first: "251.9–247 Ma" → { start: -251.9, end: -247, unit: "Ma" }.
 * Returns null when the value is not a date or period.
 */
export function parsePeriod(value: string | undefined): Span | null {
  const m = value?.trim().match(/^(-?\d+(?:\.\d+)?)(?:\s*[–—-]\s*(-?\d+(?:\.\d+)?))?(\s*Ma)?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  if (m[3]) return a >= b && b >= 0 ? { start: -a, end: -b, unit: "Ma" } : null;
  if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
  return b >= a ? { start: a, end: b } : null;
}

/** A date on the axis: "800", "221 BC", "251.9 Ma". */
export function formatYear(y: number, unit?: "Ma"): string {
  const n = Math.round(Math.abs(y) * 1000) / 1000;
  return unit === "Ma" ? `${n} Ma` : y < 0 ? `${n} BC` : String(n);
}

/** A period as text: "768–814", "800", "221–206 BC", "1 BC–14", "251.9–247 Ma". */
export function formatSpan({ start, end, unit }: Span): string {
  if (start === end) return formatYear(start, unit);
  const n = (y: number) => formatYear(Math.abs(y));
  if (unit === "Ma") return `${n(start)}–${n(end)} Ma`;
  if (end < 0) return `${n(start)}–${n(end)} BC`;
  return `${formatYear(start)}–${formatYear(end)}`;
}

export interface Bar extends Span {
  card: number;
  label: string;
}

export interface Lane {
  /** Group value (e.g. a realm); "" when the deck has no group field. */
  name: string;
  /** One bar per row (a card each), sorted by start date. */
  bars: Bar[];
}

export interface Timeline extends Span {
  lanes: Lane[];
}

/**
 * Lay out a deck's `timeline: <period> <label> [<group>]` as lanes, one per group in order of
 * first appearance. Each card gets its own row, sorted by start date (then end date).
 */
export function layoutTimeline(deck: Deck): Timeline | null {
  if (!deck.timeline) return null;
  const { period, label, group } = deck.timeline;
  const lanes = new Map<string, Bar[]>();
  let start = Infinity;
  let end = -Infinity;
  let unit: Span["unit"];
  deck.cards.forEach((c, i) => {
    const span = parsePeriod(c[period]);
    if (!span) return;
    unit = span.unit;
    const key = group ? (c[group] ?? "") : "";
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key)!.push({ start: span.start, end: span.end, card: i, label: c[label] ?? "" });
    start = Math.min(start, span.start);
    end = Math.max(end, span.end);
  });
  if (start > end) return null;
  return {
    start,
    end,
    unit,
    lanes: [...lanes].map(([name, bars]) => ({ name, bars: bars.sort((a, b) => a.start - b.start || a.end - b.end) })),
  };
}

/** Axis ticks: a round step giving about `target` ticks across the span. */
export function ticks({ start, end }: Span, target = 8): number[] {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  const step = steps.find((s) => (end - start) / s <= target) ?? 10000;
  const out: number[] = [];
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) out.push(t);
  return out;
}
