import { askOf, fieldLang, fieldName, fieldType, isHidden, isImageUrl, isSvg, parseDecks, parseTags, quizPairs, typeable, type AnswerType, type Ask, type Deck, type DeckSet, type Quiz, type QuizItem } from "../src/deck.ts";
import { buildItemRound, buildRound, isCorrect, isPicked, type Question } from "../src/quiz.ts";
import { describeSlice, groupedCount, groupFields, groupsOf, orderedCards, parseSlice, sliceCards, sliceOptions, sortFields, STEP, stretch, type Slice } from "../src/slice.ts";
import { buildTree, type TreeNode } from "../src/tree.ts";
import { formatSpan, formatYear, layoutTimeline, ticks } from "../src/timeline.ts";
import { carousel } from "./carousel.ts";
import { canSpeak, speak } from "./speak.ts";
import { languageName } from "../src/lang.ts";
import { cachedFiles, forget, getSource, lastSync, sync, type GitHubSource } from "./github.ts";
import { folderName, folderOf, listFolder, type Folder } from "../src/folders.ts";
import { HOME, parentOf, parseHash, toHash, type Route } from "./routes.ts";

const app = document.getElementById("app")!;
const SIZES = [10, 20, 50, 0]; // 0 = whole deck
const CHOICES = [4, 6, 8, 10];
// round settings, kept on this device (the same for every deck)
interface Prefs {
  roundSize: number;
  nChoices: number;
  /** pick among choices or type, for quizzes that have both */
  answer: "pick" | "type";
  /** per quiz ("deck#n"), the fields picked to show and to answer with ("" = any) */
  pairs: Record<string, { from: string; to: string }>;
}
const PREFS_KEY = "brain.prefs";
const prefs: Prefs = { roundSize: 10, nChoices: 4, answer: "pick", pairs: {} };
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}"));
} catch {}
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
// the part of each deck to practise (src/slice.ts), kept on this device per deck
const SLICES_KEY = "brain.slices";
let slices: Record<string, unknown> = {};
try {
  slices = JSON.parse(localStorage.getItem(SLICES_KEY) ?? "{}");
} catch {}
const sliceOf = (deck: Deck): Slice => parseSlice(slices[deck.id]);
const saveSlice = (deck: Deck, slice: Slice) => {
  if (slice.n === undefined && !slice.start && !slice.sort && !Object.keys(slice.groups).length) delete slices[deck.id];
  else slices[deck.id] = slice;
  localStorage.setItem(SLICES_KEY, JSON.stringify(slices));
};
let deckFilter = ""; // home filter text, kept while navigating
/** What a round of quiz n asks: one of its fields to show and one to answer with ("" = any), and how. */
interface Setup {
  from: string;
  to: string;
  type: AnswerType;
}
function setupOf(deck: Deck, n: number): Setup {
  const quiz = deck.quizzes[n]!;
  const saved = prefs.pairs[`${deck.id}#${n}`];
  // a single field, else the saved pick if still there ("" = any), else the first
  const pick = (list: string[], v?: string) => (list.length === 1 ? list[0]! : v === "" || (v && list.includes(v)) ? v : list[0]!);
  let from = pick(quiz.from, saved?.from);
  let to = pick(quiz.to, saved?.to);
  if (from && from === to) {
    // never a field to itself: change the other one
    const other = quiz.to.find((t) => t !== from);
    if (other) to = other;
    else from = quiz.from.find((f) => f !== to)!;
  }
  const type = quiz.types.length > 1 ? (prefs.answer === "type" ? "input" : "select") : quiz.types[0]!;
  return { from, to, type };
}
const saveSetup = (deck: Deck, n: number, s: Setup) => {
  if (deck.quizzes[n]!.types.length > 1) prefs.answer = s.type === "input" ? "type" : "pick";
  prefs.pairs[`${deck.id}#${n}`] = { from: s.from, to: s.to };
  savePrefs();
};
/** The from → to pairs a setup allows. */
const pairsOf = (quiz: Quiz, s: Setup) => quizPairs(quiz).filter(([f, t]) => (!s.from || f === s.from) && (!s.to || t === s.to));
/** Can the setup's pairs be typed (some of them, with "any")? */
const canType = (deck: Deck, quiz: Quiz, s: Setup) => quiz.types.includes("input") && pairsOf(quiz, s).some(([f, t]) => typeable(deck, f, t));
/** The ways a round asks: every pair the setup allows; typed ones only where they can be. */
function asksOf(deck: Deck, n: number, s = setupOf(deck, n)): Ask[] {
  const quiz = deck.quizzes[n]!;
  const pairs = pairsOf(quiz, s);
  if (s.type === "input" && canType(deck, quiz, s)) return pairs.filter(([f, t]) => typeable(deck, f, t)).map(([f, t]) => askOf(deck, f, t, "input"));
  return pairs.map(([f, t]) => askOf(deck, f, t, "select"));
}
/** A quiz file's way to answer: the learner's (pick or type) when it has both, else its own. */
const itemType = (deck: Deck): AnswerType => (deck.modes.length > 1 ? (prefs.answer === "type" ? "input" : "select") : deck.modes[0]!);
/** A round of quiz n on the deck's slice (or on given cards: the missed ones); wrong choices from the slice first.
 * A quiz file: its questions (or the missed ones), up to the round size. */
const newRound = (deck: Deck, n: number, cards?: number[]) => {
  if (deck.kind === "quiz") return buildItemRound(deck, itemType(deck), { items: cards, size: cards ? undefined : prefs.roundSize || undefined });
  const slice = sliceCards(deck, sliceOf(deck));
  return buildRound(deck, asksOf(deck, n), { cards: cards ?? slice, pool: slice, size: cards ? undefined : prefs.roundSize || undefined, nChoices: prefs.nChoices });
};
/** A text choice longer than this (characters) puts the choices one per row. */
const LONG_CHOICE = 28;
// keys 1–9 pick choices 1–9, 0 picks the 10th
const keyLabel = (n: number) => String((n + 1) % 10);
let decks: Deck[] = [];
let deckErrors: string[] = []; // decks that couldn't be read, one message each
let syncMessage = ""; // GitHub sync in progress or failed ("" = fine)
let onSync: ((decksChanged: boolean) => void) | null = null; // the screen's update when a sync starts/ends
let onKey: ((e: KeyboardEvent) => void) | null = null;

document.addEventListener("keydown", (e) => onKey?.(e));
// speaker buttons (speakButton), wherever they are, copies in the carousel too: a tap reads their
// text, and nothing else (a card around one doesn't open); it doesn't take the focus (nor close a phone's keyboard)
document.addEventListener(
  "click",
  (e) => {
    const b = (e.target as Element).closest?.<HTMLElement>("button.speak");
    if (!b) return;
    e.stopPropagation();
    speak(b.dataset.speak!, b.dataset.lang!);
  },
  true,
);
document.addEventListener("mousedown", (e) => (e.target as Element).closest?.("button.speak") && e.preventDefault(), true);

// --- tiny DOM helper -------------------------------------------------------
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) el.className = cls;
  Object.assign(el, rest);
  for (const c of children) if (c) el.append(c);
  return el;
}
const show = (...nodes: Child[]) => app.replaceChildren(...nodes.filter((n): n is Node | string => !!n));

/** Render a field value: inline SVG, picture link, emoji (flags), or plain text. */
function value(v: string): Node {
  // Inline SVG goes through a data: URL in an <img>, so deck content can never run scripts.
  if (isSvg(v)) return h("img", { src: `data:image/svg+xml,${encodeURIComponent(v)}`, alt: "" });
  if (isImageUrl(v)) return h("img", { src: v, alt: "", loading: "lazy", class: "photo" });
  if (isEmoji(v)) return h("span", { class: "emoji" }, v);
  return document.createTextNode(v);
}
// Small outline icons (24×24, stroke = currentColor), built as SVG elements.
const FOLDER_ICON = "M3 7.5A1.5 1.5 0 0 1 4.5 6h4.4l2 2h8.6A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z";
const CHEVRON_ICON = "M9.5 6.5 15 12l-5.5 5.5";
const BACK_ICON = "M19 12H5m6-6-6 6 6 6";
const CLOSE_ICON = "M6 6l12 12M18 6 6 18";
// sliders: sort and filter
const FILTER_ICON = "M4 7h10M18 7h2M4 17h4M12 17h8M16 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M10 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4";
const SETTINGS_ICON = "M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5";
const SPEAKER_ICON = "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10";
const PICTURE_ICON = "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM4 15l4.5-4.5 4 4 2.5-2.5L20 17M15.5 9.5h.01";
function icon(d: string, cls: string): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

// --- navigation: one URL per screen (web/routes.ts) -------------------------------------------
let route: Route = HOME;
let depth = history.state?.depth ?? 0; // this history entry's distance from where the app was opened
history.replaceState({ depth }, "");
history.scrollRestoration = "manual"; // screens are rebuilt: scroll positions are restored by hand
const scrollTops = new Map<number, number>(); // by depth

const findDeck = (id: string) => decks.find((d) => d.id === id);

/** Open a screen in a new history entry (remembering the screen it came from), or in place of the current one. */
function go(to: Route, replace = false) {
  scrollTops.set(depth, scrollY);
  const from = replace ? history.state?.from : toHash(route);
  if (!replace) depth++;
  history[replace ? "replaceState" : "pushState"]({ depth, from }, "", toHash(to));
  render();
  scrollTo(0, 0);
}

/**
 * ← goes up. When the previous screen is above this one (its parent, or home where a search
 * found this deck), that's history.back(), so the browser's back and ← agree. Otherwise (a deep
 * link, a bookmark) this screen is replaced by its parent: ← never leads down or sideways.
 */
function back() {
  const from = history.state?.from;
  for (let r = route; r.page !== "home" || r.folder; ) {
    r = parentOf(r);
    if (toHash(r) === from) return history.back();
  }
  go(parentOf(route), true);
}

// back/forward (button, Android gesture): rebuild that screen, its scroll position, and focus
// on the link that led to the screen we just left
window.addEventListener("popstate", (e: PopStateEvent) => {
  const left = toHash(route);
  depth = e.state?.depth ?? 0;
  render();
  scrollTo(0, scrollTops.get(depth) ?? 0);
  app.querySelector<HTMLElement>(`a[href="${CSS.escape(left)}"]`)?.focus({ preventScroll: true });
});

/** A link to a screen: a real <a href>, so long-press and Ctrl/⌘-click open it in a new tab. */
function link(to: Route, props: Partial<HTMLAnchorElement> & { class?: string }, ...children: Child[]) {
  const a = h("a", { ...props, href: toHash(to) }, ...children);
  a.onclick = (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(to);
  };
  return a;
}

function titleOf(r: Route): string {
  if (r.page === "home") return r.folder ? folderTitle(r.folder) : "Decks";
  if (r.page === "settings") return "Settings";
  const deck = findDeck(r.deck);
  if (!deck) return "Decks";
  if (deck.kind === "quiz") return deck.title;
  if (r.page === "quiz") return deck.quizzes[r.quiz] ? `${roundLabel(deck, r.quiz)} · ${deck.title}` : deck.title;
  if (r.page === "deck") return deck.title;
  return `${{ browse: "Browse", tree: "Family tree", timeline: "Timeline" }[r.page]} · ${deck.title}`;
}

/** Show the screen for the current URL. */
function render() {
  route = parseHash(location.hash, (id) => !!findDeck(id));
  onKey = null;
  onSync = null;
  document.title = route.page === "home" && !route.folder ? "Brain" : `${titleOf(route)} · Brain`;
  if (route.page === "home") return home(route.folder);
  if (route.page === "settings") return settingsPage();
  const deck = findDeck(route.deck)!;
  if (deck.kind === "quiz") {
    if (route.page === "deck") return quizPage(deck);
    if (route.page === "quiz" && route.quiz === 0) return play(deck, 0, newRound(deck, 0));
    return go({ page: "deck", deck: deck.id }, true);
  }
  if (route.page === "deck") return deckPage(deck);
  if (route.page === "browse") return browse(deck);
  if (route.page === "tree" && deck.tree) return familyTree(deck);
  if (route.page === "timeline" && deck.timeline) return timeline(deck);
  if (route.page === "quiz" && deck.quizzes[route.quiz]) return play(deck, route.quiz, newRound(deck, route.quiz));
  go({ page: "deck", deck: deck.id }, true); // a view this deck doesn't have
}

/** The bar on top of every screen but home: ← (back to the screen above) and the title. */
function topBar(title: Child, ...extra: Child[]) {
  const b = h("button", { class: "back" }, icon(BACK_ICON, "back-icon"));
  b.setAttribute("aria-label", `Back to ${titleOf(parentOf(route))}`);
  b.onclick = back;
  return h("header", { class: "top-bar" }, b, h("h1", {}, title), ...extra);
}

/** The top bar where there's nothing above: the title alone. */
const rootBar = (title: Child, ...extra: Child[]) => h("header", { class: "top-bar" }, h("h1", {}, title), ...extra);

/** "history/france" → "France" (folder names are shown capitalised). */
const folderTitle = (path: string) => {
  const name = folderName(path);
  return name.charAt(0).toUpperCase() + name.slice(1);
};
const isEmoji = (v: string) => /^\p{Extended_Pictographic}|^\p{Regional_Indicator}/u.test(v);
const isVisual = (v: string) => isSvg(v) || isImageUrl(v) || isEmoji(v);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nameOf = (deck: Deck, f: string) => cap(fieldName(deck, f));
/** "Flag → Country": what a quiz shows → what you answer; lists "Règne, Royaume, Père", or
 * "Character ⇄ Code" when both sides are the same fields; long lists end with "+N". */
function quizLabel(deck: Deck, q: Quiz) {
  const names = (list: string[], sep: string) => (list.length <= 3 ? list : list.slice(0, 2)).map((f) => nameOf(deck, f)).join(sep) + (list.length > 3 ? ` +${list.length - 2}` : "");
  const same = q.from.length > 1 && q.from.length === q.to.length && q.from.every((f) => q.to.includes(f));
  return same ? names(q.from, " ⇄ ") : `${names(q.from, ", ")} → ${names(q.to, ", ")}`;
}
/** "English → Français", "Any → Français": what a round of quiz n asks, as picked. */
const setupLabel = (deck: Deck, s: Setup) => `${s.from ? nameOf(deck, s.from) : "Any"} → ${s.to ? nameOf(deck, s.to) : "Any"}`;
const roundLabel = (deck: Deck, n: number) => setupLabel(deck, setupOf(deck, n));

/**
 * Each top-level folder has its colour (an oklch hue), so its decks look related: in alphabetical
 * order, so up to 7 folders never share one (a deck at the top level counts as a folder).
 */
const HUES = [145, 240, 300, 55, 25, 90, 190]; // green, blue, purple, orange, red, yellow, teal
function hueOf(path: string) {
  const top = (id: string) => id.split("/")[0]!;
  const tops = [...new Set(decks.map((d) => top(d.id)))].sort();
  return HUES[Math.max(0, tops.indexOf(top(path))) % HUES.length]!;
}

/** "N" + a word, singular for 1: plural(3, "quiz", "quizzes") → "3 quizzes". */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "43 cards", "12 questions". */
const sizeLabel = (deck: Deck) => (deck.kind === "quiz" ? plural(deck.items.length, "question") : plural(deck.cards.length, "card"));
/** What a folder holds, at any depth: "2 decks · 1 quiz" (none of a kind: left out). */
const folderCount = (f: Folder) =>
  [f.decks > 0 && plural(f.decks, "deck"), f.quizzes > 0 && plural(f.quizzes, "quiz", "quizzes")].filter(Boolean).join(" · ");

/** A deck's tile on home: its "icon:", else its first picture, else its initial; a quiz file: "?". */
function deckTile(deck: Deck) {
  if (deck.kind === "quiz" && !deck.icon) return h("span", { class: "tile" }, "?");
  const pic =
    deck.icon ?? deck.cards.flatMap((c) => Object.entries(c)).find(([k, v]) => !isHidden(deck, k) && (isSvg(v) || isImageUrl(v)))?.[1];
  const inner = !pic
    ? [...deck.title][0]?.toUpperCase() ?? ""
    : isSvg(pic) || isImageUrl(pic)
      ? h("img", { src: isSvg(pic) ? `data:image/svg+xml,${encodeURIComponent(pic)}` : pic, alt: "", loading: "lazy" })
      : pic; // an emoji or a few letters
  return h("span", { class: "tile" }, inner);
}

// --- screens ---------------------------------------------------------------
/** A folder of decks: its sub-folders, then its decks. Filtering searches every folder. */
function home(folder: string) {
  const deckButton = (deck: Deck, withPath: boolean) => {
    const name = h("span", {}, deck.title);
    if (withPath && folderOf(deck.id)) name.append(" ", h("span", { class: "path muted" }, folderOf(deck.id)));
    const a = link({ page: "deck", deck: deck.id }, {}, deckTile(deck), name, h("span", { class: "count muted" }, sizeLabel(deck)), icon(CHEVRON_ICON, "chevron"));
    a.style.setProperty("--hue", String(hueOf(deck.id)));
    return a;
  };
  const folderButton = (f: Folder) => {
    const a = link(
      { page: "home", folder: f.path },
      { class: "folder" },
      h("span", { class: "tile" }, icon(FOLDER_ICON, "folder-icon")),
      h("span", {}, folderTitle(f.path)),
      h("span", { class: "count muted" }, folderCount(f)),
      icon(CHEVRON_ICON, "chevron"),
    );
    a.style.setProperty("--hue", String(hueOf(f.path)));
    return a;
  };

  const list = h("nav", { class: "deck-list" });
  list.setAttribute("aria-label", "Decks");
  const empty = h("p", { class: "muted", textContent: "No deck matches." });
  const search = h("input", { type: "search", placeholder: "Filter all decks…", autocomplete: "off", value: deckFilter });
  search.setAttribute("aria-label", "Filter all decks");
  const render = () => {
    deckFilter = search.value;
    const q = deckFilter.trim().toLowerCase();
    if (q) {
      // search everywhere, showing each match's folder
      list.replaceChildren(...decks.filter((d) => `${d.title} ${d.id}`.toLowerCase().includes(q)).map((d) => deckButton(d, true)));
    } else {
      const here = listFolder(decks, folder);
      list.replaceChildren(...here.folders.map(folderButton), ...here.decks.map((d) => deckButton(d, false)));
    }
    empty.hidden = list.childElementCount > 0;
  };
  search.oninput = render;
  render();

  onSync = (changed) => changed && render();
  // filter and settings: a toolbar, at the bottom of the screen on phones (thumb reach)
  show(folder ? topBar(folderTitle(folder)) : rootBar("Decks"), h("div", { class: "toolbar" }, search, settingsLink()), list, empty);
}

/** Next to home's filter: the way to settings, with a dot when something needs a look. */
function settingsLink() {
  const problem = syncFailed() ? `sync failed: ${syncMessage}` : deckErrors.length ? `${deckErrors.length} ${deckErrors.length === 1 ? "deck" : "decks"} couldn't be read` : "";
  const a = link({ page: "settings" }, { class: "settings-link" }, icon(SETTINGS_ICON, "back-icon"), problem && h("span", { class: "badge" }));
  a.setAttribute("aria-label", problem ? `Settings (${problem})` : "Settings");
  return a;
}

// --- where decks come from -------------------------------------------------------------------
// A GitHub repo, kept on the device and synced in the background; the setup page until there is one.

function setDecks(set: DeckSet) {
  decks = set.decks;
  deckErrors = set.errors;
}

async function start() {
  if (!getSource()) return go({ page: "settings" }, true);
  const files = await cachedFiles();
  if (files.length) {
    setDecks(parseDecks(files));
    render();
    void syncNow();
  } else {
    show(h("p", { class: "muted" }, "Downloading decks…"));
    await syncNow();
    render();
  }
}

/** Fetch what changed in the GitHub repo; re-render home if it's showing. */
async function syncNow() {
  const src = getSource();
  if (!src) return;
  syncMessage = SYNCING;
  onSync?.(false);
  let changed = false;
  try {
    const result = await sync(src);
    changed = result.changed > 0 || !decks.length; // number of files that changed
    if (changed) setDecks(parseDecks(result.files));
    syncMessage = "";
  } catch (e) {
    syncMessage = (e as Error).message;
    changed = true; // home shows the warning dot
  }
  onSync?.(changed);
}
const SYNCING = "Syncing…";
const syncFailed = () => !!syncMessage && syncMessage !== SYNCING;

const timeAgo = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 60 / 24)} days ago`;
};

/** Settings, sync section: where decks come from, when they were synced, Sync now, broken decks. */
function syncSection() {
  const src = getSource()!;
  const section = h("section", { class: "settings-section" });
  section.setAttribute("aria-labelledby", "sync-title");
  const update = () => {
    const synced = lastSync();
    const button = h("button", {}, syncMessage === SYNCING ? SYNCING : "Sync now");
    button.disabled = syncMessage === SYNCING;
    button.onclick = () => void syncNow();
    const where = `${src.repo}${src.folder ? `/${src.folder}` : ""}`;
    section.replaceChildren(
      h("h2", { id: "sync-title" }, "Sync"),
      h(
        "div",
        { class: "sync-line" },
        h("p", { role: "status", class: syncFailed() ? "ko" : "muted" }, syncFailed() ? syncMessage : `${where} · synced ${synced ? timeAgo(synced) : "never"}`),
        button,
      ),
      deckErrors.length
        ? h(
            "details",
            { class: "deck-errors" },
            h("summary", {}, `${deckErrors.length} ${deckErrors.length === 1 ? "deck" : "decks"} couldn't be read`),
            h("ul", {}, ...deckErrors.map((e) => h("li", {}, e))),
          )
        : "",
    );
  };
  update();
  onSync = update;
  return section;
}

/** Settings: sync, and the GitHub repo the decks come from (fine-grained token, read-only). On first run, only the latter. */
function settingsPage() {
  const src = getSource();
  const input = (props: Partial<HTMLInputElement>) =>
    h("input", { autocomplete: "off", autocapitalize: "off", spellcheck: false, ...props });
  const repo = input({ name: "repo", required: true, placeholder: "owner/name", pattern: "[\\w.\\-]+/[\\w.\\-]+", value: src?.repo ?? "" });
  const branch = input({ name: "branch", placeholder: "default branch", value: src?.branch ?? "" });
  const dir = input({ name: "folder", placeholder: "whole repo", value: src?.folder ?? "" });
  // a secret like a password: password managers may keep it
  const token = input({ name: "token", type: "password", placeholder: "none: a public repo", value: src?.token ?? "", autocomplete: "current-password" });
  const field = (label: string, el: HTMLInputElement, hint: string, beside?: Node) => {
    const hintEl = h("small", { class: "muted", id: `${el.name}-hint` }, hint);
    el.setAttribute("aria-describedby", hintEl.id);
    return h("label", { class: "field" }, h("span", {}, label), beside ? h("span", { class: "field-row" }, el, beside) : el, hintEl);
  };
  // how to make a token: a "?" beside its field opens the steps (✕, Esc or a tap outside closes them);
  // phones: a sheet at the bottom
  const closeHelp = h("button", { type: "button", class: "back" }, icon(CLOSE_ICON, "back-icon"));
  closeHelp.setAttribute("popovertarget", "token-help");
  closeHelp.setAttribute("popovertargetaction", "hide");
  closeHelp.setAttribute("aria-label", "Close");
  const tokenLink = h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "create a fine-grained token");
  const tokenHelp = h(
    "div",
    { id: "token-help", class: "help-pop" },
    h("div", { class: "help-head" }, h("h2", {}, "A token, for a private repo"), closeHelp),
    h(
      "ol",
      { class: "help" },
      h("li", {}, "On GitHub, ", tokenLink, "."),
      h("li", {}, "Repository access: Only select repositories → your decks repo."),
      h("li", {}, "Permissions → Repository → Contents: Read-only. Pick an expiry date."),
      h("li", {}, "Paste it in Token."),
    ),
    h("p", { class: "muted" }, "A public repo needs none."),
  );
  tokenHelp.setAttribute("popover", "auto");
  const helpButton = h("button", { type: "button", class: "help-button" }, "?");
  helpButton.setAttribute("popovertarget", tokenHelp.id);
  helpButton.setAttribute("aria-label", "How to make a token");
  const status = h("p", { class: "form-status", role: "status" });
  const save = h("button", { class: "primary", type: "submit" }, "Save and download decks");
  const form = h(
    "form",
    { class: "source-form", method: "post" }, // never GET: the token must not end up in a URL
    field("Repository", repo, "owner/name, e.g. jane/brain"),
    field("Branch", branch, "empty: the repo's default branch"),
    field("Folder", dir, "each .md file under it is a deck (README.md skipped); empty: the whole repo"),
    field("Token", token, "only for a private repo: fine-grained, read-only; it stays on this device", helpButton),
    save,
    status,
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const next: GitHubSource = { repo: repo.value, branch: branch.value, folder: dir.value, token: token.value };
    save.disabled = true;
    status.textContent = "Downloading decks…";
    try {
      const { files } = await sync(next); // saves the source only if it works
      setDecks(parseDecks(files));
      syncMessage = "";
      if (depth > 0) back();
      else go(HOME, true);
    } catch (err) {
      status.textContent = (err as Error).message;
      save.disabled = false;
    }
  };

  const source = h("section", { class: "settings-section" }, h("h2", { id: "source-title" }, "Deck source"), form, tokenHelp);
  source.setAttribute("aria-labelledby", "source-title");
  show(src ? topBar("Settings") : rootBar("Brain"), src && syncSection(), source, src && forgetSection());
  if (!src) repo.focus();
}

/** Settings, last and apart from the form: forget the deck source, in two steps (Forget…, then confirm). */
function forgetSection() {
  const ask = h("button", { type: "button", class: "danger" }, "Forget this device's decks…");
  const cancel = h("button", { type: "button" }, "Cancel");
  const confirm = h("button", { type: "button", class: "danger solid" }, "Forget");
  const sure = h(
    "div",
    { class: "forget-confirm", hidden: true },
    h("p", {}, "This device forgets the repo, the token and the downloaded decks. The repo on GitHub stays as it is."),
    h("div", { class: "row" }, cancel, confirm),
  );
  ask.onclick = () => {
    ask.hidden = true;
    sure.hidden = false;
    cancel.focus(); // the safe choice first
  };
  cancel.onclick = () => {
    sure.hidden = true;
    ask.hidden = false;
    ask.focus();
  };
  confirm.onclick = async () => {
    await forget();
    decks = [];
    deckErrors = [];
    syncMessage = "";
    await start();
  };
  const section = h("section", { class: "settings-section forget" }, h("h2", { id: "forget-title" }, "Forget"), ask, sure);
  section.setAttribute("aria-labelledby", "forget-title");
  return section;
}

/** One deck: views to explore it (browse, tree, timeline), then quiz (round settings + modes). */
function deckPage(deck: Deck) {
  const views = h("nav", { class: "explore" });
  views.setAttribute("aria-label", `Explore ${deck.title}`);
  views.append(link({ page: "browse", deck: deck.id }, {}, "Browse"));
  if (deck.timeline) views.append(link({ page: "timeline", deck: deck.id }, {}, "Timeline"));
  if (deck.tree) views.append(link({ page: "tree", deck: deck.id }, {}, "Family tree"));

  // one card per quiz: a sample of what it shows, its name, how you answer; it opens the start sheet
  const quizzes = deck.quizzes.map((quiz, n) => {
    const which = quiz.from.every((f) => fieldType(deck, f) === "tags");
    const shows = which ? quiz.to[0]! : quiz.from.find((f) => fieldType(deck, f) !== "tags")!;
    const sample = deck.cards.map((c) => c[shows]).find((v) => v && (isSvg(v) || isImageUrl(v)));
    const thumb = sample
      ? h("span", { class: "thumb" }, h("img", { src: isSvg(sample) ? `data:image/svg+xml,${encodeURIComponent(sample)}` : sample, alt: "", loading: "lazy" }))
      : h("span", { class: "thumb" }, deck.cards.some((c) => isVisual(c[shows] ?? "")) ? icon(PICTURE_ICON, "thumb-icon") : h("span", { class: "thumb-text" }, "Aa"));
    const how = which ? "Which one…?" : quiz.types.length > 1 ? "Multiple choice or type" : quiz.types[0] === "input" ? "Type the answer" : "Multiple choice";
    const b = h("button", { class: "quiz-card" }, thumb, h("span", { class: "quiz-name" }, h("strong", {}, quizLabel(deck, quiz)), h("small", { class: "muted" }, how)), icon(CHEVRON_ICON, "chevron"));
    b.onclick = () => startSheet(deck, n);
    return b;
  });
  // what rounds ask about: a sliders button (as in browse) opens the Cards sheet; a line says it when it isn't all
  const slice = h("p", { class: "slice muted" });
  const sliceButton = sliceable(deck) && h("button", { class: "icon-button" });
  const showSlice = () => {
    const on = slicedOptions(deck);
    slice.textContent = on ? describeSlice(deck, sliceOf(deck)) : "";
    slice.hidden = !on;
    if (sliceButton) setOptionsButton(sliceButton, on, "Cards");
  };
  showSlice();
  if (sliceButton) sliceButton.onclick = () => cardsSheet(deck, { count: () => sliceCards(deck, sliceOf(deck)).length, onChange: showSlice });

  show(
    topBar(deck.title, h("span", { class: "count muted" }, String(deck.cards.length))),
    h("div", { class: "toolbar" }, views, sliceButton),
    // the heading, with the slice at its right end
    h("div", { class: "modes-head" }, h("h2", { class: "modes-title" }, "Quiz"), slice),
    h("div", { class: "quiz-list" }, ...quizzes),
  );
}

/** A quiz file ("type: quiz"): its written questions as one quiz, opening its start sheet. */
function quizPage(deck: Deck) {
  const n = deck.items.length;
  const how = deck.modes.length > 1 ? "Multiple choice or type" : deck.modes[0] === "input" ? "Type the answer" : "Multiple choice";
  const b = h(
    "button",
    { class: "quiz-card" },
    h("span", { class: "thumb" }, h("span", { class: "thumb-text" }, "?")),
    h("span", { class: "quiz-name" }, h("strong", {}, `${n} ${n === 1 ? "question" : "questions"}`), h("small", { class: "muted" }, how)),
    icon(CHEVRON_ICON, "chevron"),
  );
  b.onclick = () => itemSheet(deck);
  show(topBar(deck.title, h("span", { class: "count muted" }, String(n))), h("div", { class: "modes-head" }, h("h2", { class: "modes-title" }, "Quiz")), h("div", { class: "quiz-list" }, b));
}

/** Bottom sheet before a quiz file's round: pick or type (when it has both), questions, Start. */
function itemSheet(deck: Deck) {
  const title = h("h1", { id: "sheet-title" }, deck.title);
  let type = itemType(deck);
  const start = h("button", { class: "primary start", value: "start", autofocus: true });
  const update = () => {
    const count = prefs.roundSize ? Math.min(prefs.roundSize, deck.items.length) : deck.items.length;
    start.textContent = `Start · ${count} ${count === 1 ? "question" : "questions"}`;
  };
  const answer = deck.modes.length > 1 && segmented<AnswerType>("Answer", "answer", [["select", "Multiple choice"], ["input", "Type"]], type, (v) => (type = v));
  const size = segmented("Questions", "size", SIZES.map((n) => [n, n ? String(n) : "All"] as [number, string]), prefs.roundSize, (n) => {
    prefs.roundSize = n;
    update();
  });
  update();
  const form = h("form", { method: "dialog" }, h("div", { class: "sheet-body" }, answer, size), h("div", { class: "sheet-foot" }, start));
  const dialog = h("dialog", { class: "sheet" }, title, form);
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("closedby", "any");
  dialog.addEventListener("close", () => {
    const started = dialog.returnValue === "start";
    dialog.returnValue = "";
    dialog.remove();
    if (deck.modes.length > 1) prefs.answer = type === "input" ? "type" : "pick";
    savePrefs();
    if (started) go({ page: "quiz", deck: deck.id, quiz: 0 });
  });
  app.append(dialog);
  dialog.showModal();
}

/** A quiz file's question as in results: the question, its choices (the right ones ticked), the explanation. */
function itemView(item: QuizItem) {
  return h(
    "article",
    { class: "card item" },
    h("h3", {}, item.question),
    h("ul", { class: "item-choices" }, ...item.choices.map((c) => h("li", { class: c.right ? "ok" : "muted" }, c.right ? "✓ " : "", value(c.text)))),
    item.explain && h("p", { class: "muted" }, item.explain),
  );
}

/** Radios as a row of buttons. */
function segmented<T extends string | number>(legend: string, name: string, options: [T, string][], current: T, set: (v: T) => void) {
  const fs = h("fieldset", { class: "segmented" }, h("legend", {}, legend));
  for (const [v, text] of options) {
    const radio = h("input", { type: "radio", name, checked: v === current, className: "visually-hidden" });
    radio.onchange = () => set(v);
    fs.append(h("label", {}, radio, text));
  }
  return fs;
}

/** A sliders button's look: the count of options on as a badge, and its name. */
function setOptionsButton(button: HTMLElement, on: number, name: string) {
  button.replaceChildren(icon(FILTER_ICON, "back-icon"), on ? h("span", { class: "count-badge" }, String(on)) : "");
  button.setAttribute("aria-label", on ? `${name}, ${on} on` : name);
}

/** Options on in a deck's slice: 1 for the count/start when they cut, plus each checked group; 0 is every card. */
const slicedOptions = (deck: Deck) => sliceOptions(deck, sliceOf(deck));

/** Can a deck be sliced: more cards than one −/+ step, groups, or fields to order by? */
const sliceable = (deck: Deck) => deck.cards.length > STEP || groupFields(deck).length > 0 || sortFields(deck).length > 0;

interface CardsSheetOptions {
  /** how many cards the Done button announces (browse: those matching the search too) */
  count: () => number;
  /** called after every change: the slice is saved at once */
  onChange: () => void;
}

/**
 * Bottom sheet for the deck's slice, the cards you're learning (browse shows them, rounds ask them):
 * groups (category values, tags), an order, then how many of them from which one (−/+ by 5). The same in browse and on the deck page.
 */
function cardsSheet(deck: Deck, opts: CardsSheetOptions) {
  const title = h("h1", { id: "cards-title" }, "Cards");
  const saved = sliceOf(deck);
  // order: deck order, or by a field (periods by date, numbers numerically, categories in deck order);
  // our own arrow on the native select (appearance: none keeps the phone's picker)
  const sort = h("select", {}, h("option", { value: "" }, "Deck order"), ...sortFields(deck).map((f) => h("option", { value: f }, fieldName(deck, f))));
  sort.value = saved.sort && sortFields(deck).includes(saved.sort) ? saved.sort : "";
  const orderRow = sortFields(deck).length > 0 && h("label", { class: "select-row" }, h("span", { class: "muted" }, "Order"), h("span", { class: "select" }, sort));
  // of the cards the checked groups leave: how many (none: all the rest) from which one, by STEP;
  // both are kept when groups change
  let n = saved.n;
  let start = saved.start ?? 0;
  const fields = groupFields(deck);

  // under the title: which of them ("11–20 of 65"), always there (nothing shifts)
  const stretchLine = h("p", { class: "muted sheet-sub stretch-line" });
  stretchLine.setAttribute("aria-live", "polite");
  const stepper = (caption: string, less: string, more: string) => {
    const value = h("output", {});
    const minus = h("button", { type: "button", class: "step" }, "−");
    const plus = h("button", { type: "button", class: "step" }, "+");
    minus.setAttribute("aria-label", less);
    plus.setAttribute("aria-label", more);
    const el = h("div", { class: "stepper", role: "group" }, h("span", { class: "muted" }, caption), h("div", { class: "step-row" }, minus, value, plus));
    el.setAttribute("aria-label", caption);
    return { value, minus, plus, el };
  };
  const count = stepper("Cards", "Fewer cards", "More cards");
  const from = stepper("Start", "Start earlier", "Start later");
  const firstPanel = h("div", { class: "first-n steppers" }, count.el, from.el);
  // the multiple of STEP below / above x
  const below = (x: number) => Math.ceil(x / STEP) * STEP - STEP;
  const above = (x: number) => Math.floor(x / STEP) * STEP + STEP;
  const shown = () => {
    const m = groupedCount(deck, draft());
    const { start: s, end } = stretch(m, draft());
    return { m, s, c: end - s, all: end >= m };
  };
  count.minus.onclick = () => {
    n = below(shown().c);
    update();
  };
  count.plus.onclick = () => {
    const { m, s, c } = shown();
    n = above(c);
    if (s + n >= m) n = undefined;
    update();
  };
  from.minus.onclick = () => {
    start = below(shown().s);
    update();
  };
  from.plus.onclick = () => {
    start = above(shown().s);
    update();
  };

  const boxes: [string, HTMLInputElement][] = [];
  const groupSets = fields.map((f) => {
    const checked = new Set(saved.groups[f] ?? []);
    return h(
      "fieldset",
      { class: "tags" },
      // named like Order, Cards and Start: capitalised ("ère" → "Ère")
      h("legend", { class: "muted" }, capitalize(fieldName(deck, f))),
      ...groupsOf(deck, f).map(([v, count]) => {
        const box = h("input", { type: "checkbox", value: v, checked: checked.has(v) });
        boxes.push([f, box]);
        return h("label", { class: "chip" }, box, `${v} `, h("span", { class: "muted" }, String(count)));
      }),
    );
  });
  foldLongLists(groupSets);
  const groupsPanel = fields.length > 0 && h("div", { class: "groups" }, ...groupSets);

  const draft = (): Slice => {
    const groups: Record<string, string[]> = {};
    for (const [f, b] of boxes) if (b.checked) (groups[f] ??= []).push(b.value);
    const slice: Slice = { groups };
    if (sort.value) slice.sort = sort.value;
    if (n !== undefined) slice.n = n;
    if (start > 0) slice.start = start;
    return slice;
  };
  // the count and start go up to what the groups leave
  const showStretch = () => {
    const { m, s, c, all } = shown();
    stretchLine.textContent = s === 0 && all ? `All ${m}` : c === 1 ? `${s + 1} of ${m}` : `${s + 1}–${s + c} of ${m}`;
    count.value.textContent = all ? "All" : String(c);
    count.minus.disabled = c <= STEP;
    count.plus.disabled = all;
    from.value.textContent = String(s + 1);
    from.minus.disabled = s === 0;
    from.plus.disabled = above(s) >= m; // always shown (nothing appears or goes): off when there's nothing to step
  };

  const main = h("button", { class: "primary start", value: "done" });
  const reset = h("button", { type: "button" }, "Reset");
  reset.onclick = () => {
    n = undefined;
    start = 0;
    sort.value = "";
    for (const [, b] of boxes) b.checked = false;
    update();
  };
  const update = () => {
    saveSlice(deck, draft());
    opts.onChange();
    showStretch();
    const count = opts.count();
    main.textContent = `Done · ${count} ${count === 1 ? "card" : "cards"}`;
    reset.disabled = !slicedOptions(deck);
  };
  const form = h(
    "form",
    { method: "dialog" },
    h("div", { class: "sheet-body" }, orderRow, firstPanel, groupsPanel),
    h("div", { class: "sheet-foot two" }, reset, main),
  );
  form.addEventListener("change", update); // ticks, order
  update();
  const dialog = h("dialog", { class: "sheet" }, title, stretchLine, form);
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("closedby", "any"); // a tap outside, Esc or the back gesture close it (keeping the choice)
  dialog.addEventListener("close", () => dialog.remove());
  app.append(dialog);
  dialog.showModal();
}

/** Bottom sheet before a round: from and to (when the quiz has several), pick or type (when it has
 * both), choices, questions, Start. */
function startSheet(deck: Deck, n: number) {
  const quiz = deck.quizzes[n]!;
  const setup = setupOf(deck, n);
  const title = h("h1", { id: "sheet-title" });

  // From and To: a field each, or "Any" (a random one per question); never the same field
  const fieldSelect = (side: "from" | "to") => {
    const list = quiz[side];
    const select = h("select", { name: side });
    select.append(h("option", { value: "" }, "Any"), ...list.map((f) => h("option", { value: f }, nameOf(deck, f))));
    select.value = setup[side];
    select.onchange = () => {
      const other = side === "from" ? "to" : "from";
      // the other side on the same field: it takes this side's previous one (a swap), else the first other
      if (select.value && select.value === setup[other]) {
        const before = setup[side];
        setup[other] = before && quiz[other].includes(before) ? before : quiz[other].find((f) => f !== select.value)!;
      }
      setup[side] = select.value;
      refresh();
    };
    return { select, row: h("label", { class: "select-row" }, h("span", { class: "muted" }, side === "from" ? "From" : "To"), h("span", { class: "select" }, select)) };
  };
  const from = quiz.from.length > 1 ? fieldSelect("from") : undefined;
  const to = quiz.to.length > 1 ? fieldSelect("to") : undefined;
  const pair = (from || to) && h("div", { class: "pair-row" }, from?.row, to?.row);

  const answer =
    quiz.types.length > 1 &&
    segmented<AnswerType>("Answer", "answer", [["select", "Multiple choice"], ["input", "Type"]], setup.type, (v) => {
      setup.type = v;
      refresh();
    });
  const choices = segmented("Choices", "choices", CHOICES.map((n) => [n, String(n)] as [number, string]), prefs.nChoices, (n) => (prefs.nChoices = n));
  const start = h("button", { class: "primary start", value: "start", autofocus: true });
  // the real number of questions: the slice's cards that can be asked (those with a tag, for "which one"), up to the round size
  const update = () => {
    const asks = asksOf(deck, n, setup);
    const askable = (i: number) => asks.some((a) => (a.kind === "which" ? parseTags(deck.cards[i]![a.tags]).yes.length > 0 : a.kind !== "item" && !!deck.cards[i]![a.ask] && !!deck.cards[i]![a.answer]));
    const asked = sliceCards(deck, sliceOf(deck)).filter(askable);
    const count = prefs.roundSize ? Math.min(prefs.roundSize, asked.length) : asked.length;
    start.textContent = `Start · ${count} ${count === 1 ? "question" : "questions"}`;
  };
  const refresh = () => {
    if (from) from.select.value = setup.from;
    if (to) to.select.value = setup.to;
    title.textContent = setupLabel(deck, setup);
    // typing only where it can be (not a picture answer); else multiple choice
    const typeable = canType(deck, quiz, setup);
    if (answer) answer.hidden = !typeable;
    choices.hidden = typeable && setup.type === "input";
    update();
  };
  const body = h(
    "div",
    { class: "sheet-body" },
    pair,
    answer,
    choices,
    segmented("Questions", "size", SIZES.map((n) => [n, n ? String(n) : "All"] as [number, string]), prefs.roundSize, (n) => {
      prefs.roundSize = n;
      update();
    }),
  );
  const form = h("form", { method: "dialog" }, body, h("div", { class: "sheet-foot" }, start));
  refresh();
  // a reminder of the deck's slice, when it isn't all cards
  const slice = slicedOptions(deck) > 0 && h("p", { class: "muted sheet-sub" }, describeSlice(deck, sliceOf(deck)));
  const dialog = h("dialog", { class: "sheet" }, title, slice, form);
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("closedby", "any"); // a tap outside, Esc or the back gesture close it
  dialog.addEventListener("close", () => {
    const started = dialog.returnValue === "start"; // "" when dismissed
    dialog.returnValue = "";
    dialog.remove();
    saveSetup(deck, n, setup);
    if (started) go({ page: "quiz", deck: deck.id, quiz: n });
  });
  app.append(dialog);
  dialog.showModal();
}

/** Long lists of options (sheets) fold to their first few, checked ones staying visible, with "Show all N". */
function foldLongLists(fieldsets: HTMLElement[], over = 8, keep = 6) {
  for (const fs of fieldsets) {
    const chips = [...fs.querySelectorAll<HTMLElement>(".chip")];
    if (chips.length <= over) continue;
    chips.slice(keep).forEach((c) => c.classList.add("extra"));
    const all = `Show all ${chips.length}`;
    const more = h("button", { type: "button", class: "link more" }, all);
    more.setAttribute("aria-expanded", "false");
    more.onclick = () => {
      const open = fs.classList.toggle("unfolded");
      more.textContent = open ? "Show fewer" : all;
      more.setAttribute("aria-expanded", String(open));
    };
    fs.append(more);
  }
}

function play(deck: Deck, n: number, questions: Question[]) {
  const missed: Question[] = [];
  let i = 0;
  // top bar: ✕ leaves the round, a bar fills up as questions are answered
  const quit = h("button", { class: "back" }, icon(CLOSE_ICON, "back-icon"));
  quit.setAttribute("aria-label", `Quit, back to ${deck.title}`);
  quit.onclick = back;
  const bar = h("progress", { max: questions.length, value: 0 });
  const progress = h("span", { class: "visually-hidden" });
  const quizBar = h("header", { class: "top-bar quiz-bar" }, quit, bar, progress);

  // The screen is built once and updated in place, question after question. Typed rounds keep one
  // text field focused throughout, so a phone's keyboard stays open from the first question to the last.
  // each question says how it asks (a round on "Any" mixes fields); typed or not is the same for all
  const first = questions[0]?.ask;
  const typed = first?.kind === "type" || (first?.kind === "item" && first.typed);
  const question = h("p", { class: "question" });
  const prompt = h("div", { class: "prompt" });
  const credit = h("p", { class: "credit muted" });
  const choices = h("div", { class: "choices" });
  // feedback: the colours say right or wrong; screen readers hear it. A wrong pick waits for Next,
  // always there (invisible until then) so nothing moves; a wrong typed answer shows the right one.
  const said = h("span", { class: "visually-hidden" });
  said.setAttribute("aria-live", "polite");
  const answer = h("span", { class: "ko" });
  const cont = h("button", { type: "button", class: "primary next" }, "Next ↵");
  // after a miss, the right answer can be heard (when it's in a language): beside Next
  const listen = h("span", { class: "listen" });
  let goOn = () => {};
  cont.onclick = () => goOn();
  const feedback = h("div", { class: "feedback" }, said, typed ? answer : h("span", { class: "next-row" }, listen, cont));
  // a quiz file's explanation, after a wrong answer
  const explain = h("p", { class: "explain", hidden: true });
  const input = h("input", { type: "text", autocomplete: "off", spellcheck: false });
  input.setAttribute("autocapitalize", "off");

  const submit = h("button", { type: "submit", class: "primary" });
  // a tap on it must not take the focus (and the keyboard) away from the field
  submit.onmousedown = (e) => e.preventDefault();
  const form = h("form", { class: "typed" }, input, submit);
  let answered = false;
  // once answered, the field ignores typing but keeps the focus (disabling it would close the keyboard)
  input.addEventListener("beforeinput", (e) => answered && e.preventDefault());

  show(
    quizBar,
    h(
      "div",
      { class: "quiz" },
      question,
      prompt,
      // image credits (e.g. PhyloPic licenses require attribution); only shown under a picture prompt
      credit,
      // the answers and the feedback below (at the bottom of the screen on phones)
      h("div", { class: "answers" }, typed ? form : choices, explain, feedback),
    ),
  );

  const next = () => {
    if (i >= questions.length) return results(deck, n, questions.length, missed);
    const q = questions[i]!;
    bar.value = i;
    progress.textContent = `Question ${i + 1} of ${questions.length}, ${i - missed.length} right so far`;
    answered = false;

    const which = q.ask.kind === "which";
    const item = q.ask.kind === "item";
    // several right choices to pick: toggled, then checked
    const multi = item && !typed && !!q.answers;
    const fields = q.ask.kind === "recall" || q.ask.kind === "type" ? q.ask : undefined;
    const answers = fields ? fieldName(deck, fields.answer) : "";
    // the languages of the prompt and of the answer (fields named "fr", "ko"…)
    const askLang = fields && fieldLang(deck, fields.ask);
    const answerLang = q.ask.kind === "which" ? fieldLang(deck, q.ask.show) : fields && fieldLang(deck, fields.answer);
    if (item) question.textContent = q.shown ? `Find the missing one: ${q.shown.join(" · ")} · …` : multi ? `Choose ${q.answers!.length}` : "";
    else question.textContent = answerLang ? (typed ? `Type it in ${answers}` : `In ${answers}?`) : `${typed ? "Type the" : "Which"} ${answers}?`;
    question.hidden = which || !question.textContent;
    input.setAttribute("aria-label", item ? "Type the answer" : answerLang ? `Type it in ${answers}` : `Type the ${answers}`);
    input.lang = answerLang ?? "";
    prompt.classList.toggle("which", which);
    // a quiz file's question: written text, read like a heading (no card, not centred)
    prompt.classList.toggle("written", item);
    prompt.lang = askLang ?? "";
    prompt.replaceChildren(which ? `Which one ${q.prompt}?` : item ? q.prompt : value(q.prompt));
    if (askLang) prompt.append(" ", speakButton(q.prompt, askLang) || "");
    listen.replaceChildren();
    const by = fields && isSvg(q.prompt) ? deck.cards[q.card]?.credit : undefined;
    credit.textContent = by ? `Image: ${by}` : "";
    credit.hidden = !by;
    said.textContent = "";
    answer.replaceChildren();
    explain.hidden = true;
    const picked = new Set<string>();
    // several to pick: Next is there from the start, as Check
    feedback.classList.toggle("waiting", multi);
    cont.textContent = multi ? "Check ↵" : "Next ↵";
    cont.disabled = multi;
    const toggle = (choice: string) => {
      if (answered) return;
      if (!picked.delete(choice)) picked.add(choice);
      buttons.forEach((b, n) => {
        b.classList.toggle("picked", picked.has(q.choices[n]!));
        b.setAttribute("aria-pressed", String(picked.has(q.choices[n]!)));
      });
      cont.disabled = !picked.size;
    };
    const buttons = q.choices.map((choice, n) => {
      const b = h("button", {}, h("kbd", {}, keyLabel(n)), value(choice));
      if (answerLang) b.lang = answerLang;
      if (multi) b.setAttribute("aria-pressed", "false");
      b.onclick = () => (multi ? toggle(choice) : pick(choice));
      return b;
    });
    // a long text choice: one per row, so it reads on one or two lines
    const long = q.choices.some((c) => !isVisual(c) && c.length > LONG_CHOICE);
    choices.className = ["choices", buttons.length > 4 && "many", long && "long"].filter(Boolean).join(" ");
    choices.replaceChildren(...buttons);
    input.value = "";
    form.className = "typed";
    submit.textContent = "Check";

    let advanced = false;
    const advance = () => {
      if (advanced) return;
      advanced = true;
      i++;
      next();
    };
    goOn = multi ? () => picked.size && pick([...picked]) : advance;
    // Enter on the keyboard or the button: check, then (once answered) go on
    form.onsubmit = (e) => {
      e.preventDefault();
      if (answered) advance();
      else if (input.value.trim()) pick(input.value);
    };
    const pick = (choice: string | string[]) => {
      if (answered) return;
      answered = true;
      const chosen = Array.isArray(choice) ? choice : [choice];
      const right = typed ? isCorrect(q, chosen[0]!) : isPicked(q, chosen);
      // picked: every right choice (several: the ones not picked too); typed: the one to find
      const rightOnes = !typed && q.answers ? q.answers : [q.answer];
      form.classList.add(right ? "ok" : "ko");
      buttons.forEach((b, n) => {
        b.disabled = true;
        b.classList.remove("picked");
        if (rightOnes.includes(q.choices[n]!)) b.classList.add("ok");
        else if (chosen.includes(q.choices[n]!)) b.classList.add("ko");
      });
      said.textContent = right ? "Correct" : rightOnes.some(isVisual) ? "Wrong" : `Wrong, it was ${rightOnes.join(", ")}`;
      if (!right && q.explain) {
        explain.textContent = q.explain;
        explain.hidden = false;
      }
      if (right) {
        cont.disabled = true;
        setTimeout(advance, 700);
      } else if (typed) {
        missed.push(q);
        answer.lang = answerLang ?? "";
        answer.replaceChildren(value(q.answer));
        if (answerLang) answer.append(" ", speakButton(q.answer, answerLang) || "");
        submit.textContent = "Next ↵";
      } else {
        missed.push(q);
        if (answerLang) listen.replaceChildren(speakButton(q.answer, answerLang) || "");
        feedback.classList.add("waiting");
        cont.textContent = "Next ↵";
        cont.disabled = false;
        goOn = advance;
        cont.focus();
      }
    };

    onKey = (e) => {
      if (typed) return; // the form handles Enter
      const n = q.choices.findIndex((_, k) => keyLabel(k) === e.key);
      if (!answered && n >= 0) (multi ? toggle : pick)(q.choices[n]!);
      else if ((answered || multi) && e.key === "Enter" && document.activeElement?.tagName !== "BUTTON") goOn();
    };
  };
  next();
  if (typed) input.focus();
}

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** A button reading `text` aloud in `lang`, when the device has a voice for it. */
function speakButton(text: string, lang: string) {
  if (!canSpeak(lang)) return false;
  const b = h("button", { type: "button", class: "speak" }, icon(SPEAKER_ICON, "speak-icon"));
  b.dataset.speak = text;
  b.dataset.lang = lang;
  b.setAttribute("aria-label", `Listen (${languageName(lang)})`);
  return b;
}

/** A field's value marked with its language (for screen readers and fonts), with a speaker button. */
function inLanguage(el: HTMLElement, text: string, lang: string | undefined) {
  if (!lang) return el;
  el.lang = lang;
  el.append(" ", speakButton(text, lang) || "");
  return el;
}

/** One card as in browse: picture, the card's heading (id) as title, the other visible fields as a list. */
function cardView(deck: Deck, card: Record<string, string>) {
  const shown = Object.entries(card).filter(([k]) => k !== "id" && !isHidden(deck, k));
  // link fields: a button each, opening the page in a new tab, under the rest (in the carousel and
  // the timeline popover; not in the browse grid, where a tap on the card opens the carousel)
  const links = shown.filter(([k]) => fieldType(deck, k) === "link");
  const fields = shown.filter((f) => !links.includes(f));
  const picture = fields.find(([k, v]) => ["svg", "image"].includes(fieldType(deck, k)) || isVisual(v));
  const rest = fields.filter((f) => f !== picture);
  const el = h(
    "article",
    { class: "card" },
    picture && value(picture[1]),
    inLanguage(h("h3", {}, card.id ?? ""), card.id ?? "", fieldLang(deck, "id")),
    rest.length > 0 && h("dl", {}, ...rest.flatMap(([k, v]) => [h("dt", {}, fieldName(deck, k)), inLanguage(h("dd", {}, v), v, fieldLang(deck, k))])),
    links.length > 0 && h("div", { class: "card-links" }, ...links.map(([k, v]) => h("a", { href: v, target: "_blank", rel: "noopener noreferrer" }, `${cap(fieldName(deck, k))} ↗`))),
    card.credit && h("small", { class: "muted" }, card.credit),
  );
  return { el, text: [card.id, ...rest.map(([, v]) => v)].join(" ").toLowerCase() };
}

/**
 * Every card of a deck, as a grid, or full screen one at a time (a swipeable carousel): picture first,
 * then the heading, the rest as a list. Field types (deck header "fields:") drive it: hidden
 * fields are left out; the deck's slice (Cards sheet) picks and orders the cards, the search narrows them.
 */
function browse(deck: Deck) {
  const search = h("input", { type: "search", placeholder: "Filter…", autocomplete: "off" });
  search.setAttribute("aria-label", `Filter ${deck.title}`);
  const count = h("span", { class: "muted" });
  count.setAttribute("aria-live", "polite");

  const cards = deck.cards.map((card) => ({ card, ...cardView(deck, card) }));

  // the grid holds every card (filtered ones hidden), in the slice's order; a card opens the
  // full-screen carousel on it
  const grid = h("div", { class: "cards" });
  for (const c of cards) c.el.tabIndex = 0;
  let idx: number[] = [];
  let orderKey: string | undefined = "";
  const order = () => {
    const slice = sliceOf(deck);
    if (orderKey === (slice.sort ?? "") && idx.length) return;
    orderKey = slice.sort ?? "";
    idx = orderedCards(deck, slice);
    grid.replaceChildren(...idx.map((i) => cards[i]!.el));
  };

  // carousel: a modal <dialog> filling the screen (Esc, the back gesture or ✕ close it), showing
  // copies of the cards the grid shows, in the grid's order
  const title = h("h1", { id: "carousel-title" }, deck.title);
  const close = h("button", { class: "carousel-close" }, "✕");
  close.setAttribute("aria-label", "Close");
  const slides = carousel(deck.title, "Card", [title], [h("form", { method: "dialog" }, close)]);
  const dialog = h("dialog", { class: "carousel-dialog" }, slides.el);
  dialog.setAttribute("aria-labelledby", title.id);
  let inCarousel: HTMLElement[] = []; // grid cards behind the slides
  const open = (at: HTMLElement) => {
    inCarousel = idx.map((i) => cards[i]!.el).filter((el) => !el.hidden);
    const copies = inCarousel.map((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.removeAttribute("tabindex");
      return copy;
    });
    dialog.showModal();
    slides.set(copies, Math.max(0, inCarousel.indexOf(at)));
    slides.track.focus(); // arrow keys scroll it, screen readers land on it
  };
  // back in the grid, on the card last seen
  dialog.addEventListener("close", () => inCarousel[slides.index()]?.focus());
  // ← → step from anywhere in the dialog (the focused track scrolls natively)
  dialog.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || slides.track.contains(e.target as Node)) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      slides.go(e.key === "ArrowLeft" ? -1 : 1);
    }
  });
  grid.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>(".card");
    if (el) open(el);
  });
  grid.addEventListener("keydown", (e) => {
    const el = e.target as HTMLElement;
    if ((e.key === "Enter" || e.key === " ") && el.classList.contains("card")) {
      e.preventDefault();
      open(el);
    }
  });

  // the deck's slice (the same as quizzes) lives in the Cards sheet, opened by a button showing
  // how many options are on; the search field narrows further, just here
  const filterButton = sliceable(deck) && h("button", { class: "icon-button" });
  let shown = 0;
  if (filterButton)
    filterButton.onclick = () =>
      cardsSheet(deck, { count: () => shown, onChange: filter });

  const filter = () => {
    const q = search.value.trim().toLowerCase();
    order();
    const inSlice = new Set(sliceCards(deck, sliceOf(deck)));
    shown = 0;
    cards.forEach((c, i) => {
      c.el.hidden = (!!q && !c.text.includes(q)) || !inSlice.has(i);
      if (!c.el.hidden) shown++;
    });
    count.textContent = shown < cards.length ? `${shown} / ${cards.length} cards` : `${cards.length} cards`;
    if (filterButton) setOptionsButton(filterButton, slicedOptions(deck), "Cards");
  };
  search.oninput = filter;
  filter();

  show(
    topBar(deck.title, count),
    h("div", { class: "toolbar" }, search, filterButton),
    grid,
    dialog,
  );
  if (matchMedia("(pointer: fine)").matches) search.focus(); // not on phones: it would open the keyboard
}

/** Genealogy of a deck with a `tree:` header, as an indented tree (children in deck order). */
function familyTree(deck: Deck) {
  const { node, parent } = deck.tree!;
  // details: the deck's quizzed fields, besides the name and the parent (e.g. règne, royaume)
  const details = [...new Set(deck.quizzes.flatMap((q) => [...q.from, ...q.to]))].filter((f) => f !== node && f !== parent && fieldType(deck, f) !== "tags");
  const person = (n: TreeNode): HTMLLIElement => {
    const card = n.card === undefined ? undefined : deck.cards[n.card]!;
    const info = card ? details.map((f) => card[f]).filter((v): v is string => !!v && !isVisual(v)) : [];
    return h(
      "li",
      {},
      h("span", { class: card ? "person" : "person outside" }, h("strong", {}, n.name), info.length > 0 && h("span", { class: "muted" }, info.join(" · "))),
      n.children.length > 0 && h("ul", {}, ...n.children.map(person)),
    );
  };
  show(topBar(deck.title), h("ul", { class: "tree" }, ...buildTree(deck).map(person)));
}

/** "Fresque": one lane per group (e.g. realm), one bar per card, on a shared year axis. */
function timeline(deck: Deck) {
  const t = layoutTimeline(deck);
  if (!t) return show(h("p", {}, "No dates to show."));
  const pxYear = Math.max(4, Math.min(40, 1100 / Math.max(1, t.end - t.start)));
  const x = (year: number) => `${(year - t.start) * pxYear}px`;
  const year = (y: number) => formatYear(y, t.unit);

  const lanes = t.lanes.map((lane) =>
    h(
      "section",
      { class: "lane" },
      lane.name && h("h2", {}, lane.name),
      ...lane.bars.map((bar) => {
        // the name, then its dates, starting on the bar
        const dates = h("small", { class: "muted" }, formatSpan({ ...bar, unit: t.unit }));
        const b = h("button", { type: "button", class: "bar" }, h("span", {}, bar.label, " ", dates));
        b.onclick = () => openCard(b, bar.card);
        b.style.left = x(bar.start);
        b.style.width = `${Math.max(4, (bar.end - bar.start) * pxYear)}px`;
        return h("div", { class: "lane-row" }, b);
      }),
    ),
  ).map((el, i) => (el.style.setProperty("--hue", String((i * 137.5 + 30) % 360)), el));

  // clicking a bar shows its card in a popover under it (Esc or a click elsewhere closes it)
  const pop = h("div", { class: "card-pop" });
  pop.setAttribute("popover", "auto");
  let shown = -1;
  const openCard = (bar: HTMLButtonElement, card: number) => {
    const open = pop.matches(":popover-open");
    if (open) pop.hidePopover();
    if (open && shown === card) return; // second click on the same bar closes it
    shown = card;
    pop.replaceChildren(cardView(deck, deck.cards[card]!).el);
    // source: the bar is the popover's anchor (CSS position-area) and gets focus back on close
    pop.showPopover({ source: bar } as ShowPopoverOptions);
  };

  const grid = ticks(t, Math.round(((t.end - t.start) * pxYear) / 110)).map((y) => {
    const el = h("div", { class: "tick" }, h("span", {}, year(y)));
    el.style.left = x(y);
    return el;
  });
  const inner = h("div", { class: "timeline-inner" }, ...grid, ...lanes);
  inner.style.width = `${(t.end - t.start) * pxYear + 260}px`; // room for the last labels and dates
  show(topBar(deck.title), h("div", { class: "timeline" }, inner), pop);
}

function results(deck: Deck, n: number, total: number, missed: Question[]) {
  onKey = null;
  const score = total - missed.length;
  // the main action: retry the missed cards when there are some, else a new round
  const again = h("button", { class: missed.length ? "" : "primary" }, "New round");
  again.onclick = () => play(deck, n, newRound(deck, n));
  const retry = h("button", { class: "primary" }, `Retry ${missed.length} missed`);
  retry.onclick = () => play(deck, n, newRound(deck, n, [...new Set(missed.map((m) => m.card))]));
  const done = h("button", {}, deck.title);
  done.onclick = back;

  // the missed cards in full (each once, in round order), then the buttons (on phones: kept at the bottom)
  const missedCards = [...new Set(missed.map((m) => m.card))];
  show(
    h("h1", {}, `${score} / ${total} ${score === total ? "🎉" : ""}`),
    h(
      "p",
      { class: "muted" },
      (deck.kind === "quiz"
        ? [deck.title, itemType(deck) === "input" && "typed"]
        : [deck.title, roundLabel(deck, n), asksOf(deck, n)[0]?.kind === "type" && "typed", slicedOptions(deck) > 0 && describeSlice(deck, sliceOf(deck))]
      )
        .filter(Boolean)
        .join(" · "),
    ),
    missedCards.length > 0 && h("h2", { class: "missed-title" }, "Missed"),
    missedCards.length > 0 &&
      h("div", { class: "missed-cards" }, ...missedCards.map((i) => (deck.kind === "quiz" ? itemView(deck.items[i]!) : cardView(deck, deck.cards[i]!).el))),
    h("div", { class: "results-actions" }, missed.length > 0 && retry, again, done),
  );
  (missed.length ? retry : again).focus();
}

// Offline and installable once built for hosting (scripts/build.ts defines __PWA__); not in bun dev.
declare const __PWA__: boolean | undefined;
if (typeof __PWA__ !== "undefined" && __PWA__ && "serviceWorker" in navigator) void navigator.serviceWorker.register("./sw.js");

void start();
