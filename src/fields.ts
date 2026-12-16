// Field types, declared in a deck header with "field: <name> [<type>] [hidden]".
// Undeclared fields are text. Types drive validation, browse sorting and browse filters.

import { parsePeriod } from "./timeline.ts";

export const FIELD_TYPES = ["text", "number", "period", "category", "tags", "svg", "image", "link"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface Field {
  type: FieldType;
  /** Not shown when browsing (e.g. an image id or a credit line), never quizzed. */
  hidden: boolean;
}

export const isSvg = (value: string) => value.startsWith("<svg");
/** A link to a picture on the web (pictures are never files in the repo): https://….jpg */
export const isImageUrl = (value: string) => /^https:\/\/\S+\.(?:jpe?g|png|webp|gif|avif|svg)$/i.test(value);

/** A link to a web page (link fields: a button opening it). */
export const isLink = (value: string) => /^https:\/\/\S+$/.test(value);

/** Why a value doesn't fit its type, or null if it does. */
export function invalidValue(type: FieldType, value: string): string | null {
  switch (type) {
    case "number":
      return /^-?\d+(?:[.,]\d+)?$/.test(value) ? null : "is not a number";
    case "period":
      return parsePeriod(value) ? null : 'is not a year, a "start–end" period or "start–end Ma"';
    case "svg":
      return isSvg(value) && value.trimEnd().endsWith("</svg>") ? null : "is not a single-line <svg>…</svg>";
    case "image":
      return isImageUrl(value) ? null : "is not an https:// link to a .jpg, .png, .webp, .gif, .avif or .svg picture";
    case "link":
      return isLink(value) ? null : "is not an https:// link";
    default:
      return null;
  }
}

/** Values of a field in order of first appearance in the deck (the deck author's order). */
export function valuesInOrder(cards: Record<string, string>[], field: string): string[] {
  return [...new Set(cards.map((c) => c[field]).filter((v): v is string => !!v))];
}

/**
 * Card order for sorting by a field: periods by start then end, numbers numerically,
 * categories in deck order of first appearance, text alphabetically. Cards lacking the field go last;
 * ties keep deck order. Returns card indexes.
 */
export function sortedBy(cards: Record<string, string>[], field: string, type: FieldType): number[] {
  const rank = new Map(valuesInOrder(cards, field).map((v, i) => [v, i]));
  const num = (v: string) => Number(v.replace(",", "."));
  const cmp = (a: string, b: string): number => {
    switch (type) {
      case "period": {
        const [p, q] = [parsePeriod(a)!, parsePeriod(b)!];
        return p.start - q.start || p.end - q.end;
      }
      case "number":
        return num(a) - num(b);
      case "category":
        return rank.get(a)! - rank.get(b)!;
      default:
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    }
  };
  return cards
    .map((_, i) => i)
    .sort((i, j) => {
      const [a, b] = [cards[i]![field], cards[j]![field]];
      if (!a || !b) return (a ? 0 : 1) - (b ? 0 : 1) || i - j;
      return cmp(a, b) || i - j;
    });
}

/** Fields that make sense to sort by. */
export const sortable = (type: FieldType) => type !== "svg" && type !== "tags" && type !== "link";
