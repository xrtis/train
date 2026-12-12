// Screens as URLs, so the browser's back and forward (and Android's back gesture) move between
// screens, and a reload or a bookmark opens the same screen.
//
//   #/                                    home
//   #/history/dynasties                   a folder
//   #/history/dynasties/carolingiens      a deck (the longest path that is a deck id)
//   #/…/carolingiens/browse|tree|timeline a deck view
//   #/…/carolingiens/quiz/2               a quiz: the deck's question 2 (header "questions:")
//   #/settings                            sync, where decks come from (GitHub)
//
// A hash, not a path: static hosts (GitHub Pages) serve index.html for "/" but not for "/a/b".
import { folderOf } from "../src/folders.ts";

export type View = "browse" | "tree" | "timeline";
export type Route =
  | { page: "home"; folder: string }
  | { page: "deck"; deck: string }
  | { page: View; deck: string }
  | { page: "quiz"; deck: string; quiz: number }
  | { page: "settings" };

export const HOME: Route = { page: "home", folder: "" };
const VIEWS: View[] = ["browse", "tree", "timeline"];

const path = (p: string) => p.split("/").filter(Boolean).map(encodeURIComponent).join("/");

export function toHash(r: Route): string {
  switch (r.page) {
    case "home":
      return `#/${path(r.folder)}`;
    case "settings":
      return "#/settings";
    case "deck":
      return `#/${path(r.deck)}`;
    case "quiz":
      return `#/${path(r.deck)}/quiz/${r.quiz}`;
    default:
      return `#/${path(r.deck)}/${r.page}`;
  }
}

/** The screen for a URL hash; isDeck tells deck ids from folders. Unknown → home. */
export function parseHash(hash: string, isDeck: (id: string) => boolean): Route {
  let parts: string[];
  try {
    parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return HOME; // malformed %-escape
  }
  if (parts.length === 1 && parts[0] === "settings") return { page: "settings" };
  // the longest prefix that is a deck, then what follows it
  for (let n = parts.length; n > 0; n--) {
    const deck = parts.slice(0, n).join("/");
    if (!isDeck(deck)) continue;
    const rest = parts.slice(n);
    if (rest.length === 0) return { page: "deck", deck };
    if (rest.length === 1 && VIEWS.includes(rest[0] as View)) return { page: rest[0] as View, deck };
    if (rest.length === 2 && rest[0] === "quiz" && /^\d+$/.test(rest[1]!)) return { page: "quiz", deck, quiz: Number(rest[1]) };
    return { page: "deck", deck };
  }
  return { page: "home", folder: parts.join("/") };
}

/** The screen above: where the ← button leads when there's no history to go back to. */
export function parentOf(r: Route): Route {
  switch (r.page) {
    case "home":
      return { page: "home", folder: folderOf(r.folder) };
    case "settings":
      return HOME;
    case "deck":
      return { page: "home", folder: folderOf(r.deck) };
    default:
      return { page: "deck", deck: r.deck };
  }
}
