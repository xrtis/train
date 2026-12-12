import { fieldName, fieldType, isHidden, isImageUrl, isSvg, parseDecks, parseTags, type Deck, type DeckSet, type Quiz } from "../src/deck.ts";
import { sortable, sortedBy, valuesInOrder } from "../src/fields.ts";
import { buildRound, isCorrect, type Question } from "../src/quiz.ts";
import { buildTree, type TreeNode } from "../src/tree.ts";
import { formatSpan, formatYear, layoutTimeline, ticks } from "../src/timeline.ts";
import { carousel } from "./carousel.ts";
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
}
const PREFS_KEY = "brain.prefs";
const prefs: Prefs = { roundSize: 10, nChoices: 4, answer: "pick" };
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}"));
} catch {}
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
let deckFilter = ""; // home filter text, kept while navigating
const newRound = (deck: Deck, quiz: Quiz, cards?: number[]) =>
  buildRound(deck, quiz, cards ? { cards, nChoices: prefs.nChoices } : { size: prefs.roundSize, nChoices: prefs.nChoices });
// keys 1–9 pick choices 1–9, 0 picks the 10th
const keyLabel = (n: number) => String((n + 1) % 10);
let decks: Deck[] = [];
let deckErrors: string[] = []; // decks that couldn't be read, one message each
let syncMessage = ""; // GitHub sync in progress or failed ("" = fine)
let onSync: ((decksChanged: boolean) => void) | null = null; // the screen's update when a sync starts/ends
let onKey: ((e: KeyboardEvent) => void) | null = null;

document.addEventListener("keydown", (e) => onKey?.(e));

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
  if (r.page === "quiz") return deck.quizzes[r.quiz] ? `${label(deck, deck.quizzes[r.quiz]!)} · ${deck.title}` : deck.title;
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
  if (route.page === "deck") return deckPage(deck);
  if (route.page === "browse") return browse(deck);
  if (route.page === "tree" && deck.tree) return familyTree(deck);
  if (route.page === "timeline" && deck.timeline) return timeline(deck);
  if (route.page === "quiz" && deck.quizzes[route.quiz]) return play(deck, deck.quizzes[route.quiz]!, newRound(deck, deck.quizzes[route.quiz]!));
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
/** "Flag → Country": what the question shows → what you answer (a tags question: "Has → Picture"). */
const label = (deck: Deck, q: Quiz) => {
  const name = (f: string) => cap(fieldName(deck, f));
  return q.kind === "which" ? `${name(q.tags)} → ${name(q.show)}` : `${name(q.ask)} → ${name(q.answer)}`;
};

/** A deck's quizzes as shown on its page: those that only differ by pick or type are one. */
interface QuizGroup {
  quiz: Quiz;
  pick?: number; // index in deck.quizzes
  type?: number;
}
function quizGroups(deck: Deck): QuizGroup[] {
  const groups = new Map<string, QuizGroup>();
  deck.quizzes.forEach((q, i) => {
    const key = q.kind === "which" ? `which ${q.tags} ${q.show}` : `${q.ask} ${q.answer}`;
    const g = groups.get(key) ?? { quiz: q };
    groups.set(key, g);
    if (q.kind === "type") g.type = i;
    else g.pick = i;
  });
  return [...groups.values()];
}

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

/** A deck's tile on home: its "icon:", else its first picture, else its initial. */
function deckTile(deck: Deck) {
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
    const a = link({ page: "deck", deck: deck.id }, {}, deckTile(deck), name, h("span", { class: "count muted" }, String(deck.cards.length)), icon(CHEVRON_ICON, "chevron"));
    a.style.setProperty("--hue", String(hueOf(deck.id)));
    return a;
  };
  const folderButton = (f: Folder) => {
    const a = link(
      { page: "home", folder: f.path },
      { class: "folder" },
      h("span", { class: "tile" }, icon(FOLDER_ICON, "folder-icon")),
      h("span", {}, folderTitle(f.path)),
      h("span", { class: "count muted" }, `${f.decks} ${f.decks === 1 ? "deck" : "decks"}`),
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
  const token = input({ name: "token", type: "password", required: true, placeholder: "github_pat_…", value: src?.token ?? "", autocomplete: "current-password" });
  const field = (label: string, el: HTMLInputElement, hint: string) => {
    const hintEl = h("small", { class: "muted", id: `${el.name}-hint` }, hint);
    el.setAttribute("aria-describedby", hintEl.id);
    return h("label", { class: "field" }, h("span", {}, label), el, hintEl);
  };
  const status = h("p", { class: "form-status", role: "status" });
  const save = h("button", { class: "primary", type: "submit" }, "Save and download decks");
  const form = h(
    "form",
    { class: "source-form", method: "post" }, // never GET: the token must not end up in a URL
    field("Repository", repo, "owner/name, e.g. jane/brain"),
    field("Branch", branch, "empty: the repo's default branch"),
    field("Folder", dir, "where the .md decks are; empty: the whole repo"),
    field("Token", token, "fine-grained, read-only; it stays on this device"),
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

  const tokenLink = h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "create a fine-grained token");
  const steps = h(
    "ol",
    { class: "muted help" },
    h("li", {}, "On GitHub, ", tokenLink, "."),
    h("li", {}, "Repository access: Only select repositories → your decks repo."),
    h("li", {}, "Permissions → Repository → Contents: Read-only. Pick an expiry date."),
    h("li", {}, "Paste it below. Each .md file under the folder is a deck (README.md files are skipped)."),
  );
  let forgetButton: Child = null;
  if (src) {
    forgetButton = h("button", {}, "Forget the token and the downloaded decks");
    (forgetButton as HTMLButtonElement).onclick = async () => {
      await forget();
      decks = [];
      deckErrors = [];
      syncMessage = "";
      await start();
    };
  }
  // set up: the steps are the page; later they fold away under the form
  const help = src ? h("details", { class: "help-fold" }, h("summary", {}, "How to make a token"), steps) : steps;
  const source = h("section", { class: "settings-section" }, h("h2", { id: "source-title" }, "Deck source"), help, form, forgetButton);
  source.setAttribute("aria-labelledby", "source-title");
  show(src ? topBar("Settings") : rootBar("Brain"), src && syncSection(), source);
  if (!src) repo.focus();
}

/** One deck: views to explore it (browse, tree, timeline), then quiz (round settings + modes). */
function deckPage(deck: Deck) {
  const views = h("nav", { class: "explore" });
  views.setAttribute("aria-label", `Explore ${deck.title}`);
  views.append(link({ page: "browse", deck: deck.id }, {}, "Browse"));
  if (deck.timeline) views.append(link({ page: "timeline", deck: deck.id }, {}, "Timeline"));
  if (deck.tree) views.append(link({ page: "tree", deck: deck.id }, {}, "Family tree"));

  // one card per quiz: a sample of what it shows, its name, how you answer; it opens the start sheet
  const quizzes = quizGroups(deck).map((g) => {
    const { quiz } = g;
    const shows = quiz.kind === "which" ? quiz.show : quiz.ask;
    const sample = deck.cards.map((c) => c[shows]).find((v) => v && (isSvg(v) || isImageUrl(v)));
    const thumb = sample
      ? h("span", { class: "thumb" }, h("img", { src: isSvg(sample) ? `data:image/svg+xml,${encodeURIComponent(sample)}` : sample, alt: "", loading: "lazy" }))
      : h("span", { class: "thumb" }, deck.cards.some((c) => isVisual(c[shows] ?? "")) ? icon(PICTURE_ICON, "thumb-icon") : h("span", { class: "thumb-text" }, "Aa"));
    const how =
      quiz.kind === "which" ? "Which one…?" : g.pick !== undefined && g.type !== undefined ? "Multiple choice or type" : g.type !== undefined ? "Type the answer" : "Multiple choice";
    const b = h("button", { class: "quiz-card" }, thumb, h("span", { class: "quiz-name" }, h("strong", {}, label(deck, quiz)), h("small", { class: "muted" }, how)), icon(CHEVRON_ICON, "chevron"));
    b.onclick = () => startSheet(deck, g);
    return b;
  });

  show(
    topBar(deck.title, h("span", { class: "count muted" }, String(deck.cards.length))),
    views,
    h("h2", { class: "modes-title" }, "Quiz"),
    h("div", { class: "quiz-list" }, ...quizzes),
  );
}

/** Bottom sheet before a round: pick or type (when the quiz has both), choices, questions, Start. */
function startSheet(deck: Deck, g: QuizGroup) {
  const both = g.pick !== undefined && g.type !== undefined;
  let answer: Prefs["answer"] = both ? prefs.answer : g.type !== undefined ? "type" : "pick";
  const segmented = <T extends string | number>(legend: string, name: string, options: [T, string][], current: T, set: (v: T) => void) => {
    const fs = h("fieldset", { class: "segmented" }, h("legend", {}, legend));
    for (const [v, text] of options) {
      const radio = h("input", { type: "radio", name, checked: v === current, className: "visually-hidden" });
      radio.onchange = () => set(v);
      fs.append(h("label", {}, radio, text));
    }
    return fs;
  };
  const title = h("h1", { id: "sheet-title" }, label(deck, g.quiz));
  const choices = segmented("Choices", "choices", CHOICES.map((n) => [n, String(n)] as [number, string]), prefs.nChoices, (n) => (prefs.nChoices = n));
  const showChoices = () => (choices.hidden = answer === "type");
  const start = h("button", { class: "primary start", value: "start", autofocus: true }, "Start");
  const form = h(
    "form",
    { method: "dialog" },
    both &&
      segmented<Prefs["answer"]>("Answer", "answer", [["pick", "Multiple choice"], ["type", "Type"]], answer, (v) => {
        answer = prefs.answer = v;
        showChoices();
      }),
    choices,
    segmented("Questions", "size", SIZES.map((n) => [n, n ? String(n) : "All"] as [number, string]), prefs.roundSize, (n) => (prefs.roundSize = n)),
    start,
  );
  showChoices();
  const dialog = h("dialog", { class: "sheet" }, title, form);
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("closedby", "any"); // a tap outside, Esc or the back gesture close it
  dialog.addEventListener("close", () => {
    const started = dialog.returnValue === "start"; // "" when dismissed
    dialog.returnValue = "";
    dialog.remove();
    savePrefs();
    if (started) go({ page: "quiz", deck: deck.id, quiz: (answer === "type" ? g.type : g.pick)! });
  });
  app.append(dialog);
  dialog.showModal();
}

function play(deck: Deck, quiz: Quiz, questions: Question[]) {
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
  const typed = quiz.kind === "type";
  const prompt = h("div", { class: quiz.kind === "which" ? "prompt which" : "prompt" });
  const credit = h("p", { class: "credit muted" });
  const choices = h("div", { class: "choices" });
  const feedback = h("div", { class: "feedback" });
  feedback.setAttribute("aria-live", "polite");
  const input = h("input", { type: "text", autocomplete: "off", spellcheck: false });
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("aria-label", `Type the ${typed ? fieldName(deck, quiz.answer) : "answer"}`);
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
      quiz.kind !== "which" && h("p", { class: "question" }, `${typed ? "Type the" : "Which"} ${fieldName(deck, quiz.answer)}?`),
      prompt,
      // image credits (e.g. PhyloPic licenses require attribution); only shown under a picture prompt
      credit,
      // the answers and the feedback below (at the bottom of the screen on phones)
      h("div", { class: "answers" }, typed ? form : choices, feedback),
    ),
  );

  const next = () => {
    if (i >= questions.length) return results(deck, quiz, questions.length, missed);
    const q = questions[i]!;
    bar.value = i;
    progress.textContent = `Question ${i + 1} of ${questions.length}, ${i - missed.length} right so far`;
    answered = false;

    prompt.replaceChildren(quiz.kind === "which" ? `Which one ${q.prompt}?` : value(q.prompt));
    const by = quiz.kind !== "which" && isSvg(q.prompt) ? deck.cards[q.card]?.credit : undefined;
    credit.textContent = by ? `Image: ${by}` : "";
    credit.hidden = !by;
    feedback.replaceChildren();
    const buttons = q.choices.map((choice, n) => {
      const b = h("button", {}, h("kbd", {}, keyLabel(n)), value(choice));
      b.onclick = () => pick(choice);
      return b;
    });
    choices.className = buttons.length > 4 ? "choices many" : "choices";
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
    // Enter on the keyboard or the button: check, then (once answered) go on
    form.onsubmit = (e) => {
      e.preventDefault();
      if (answered) advance();
      else if (input.value.trim()) pick(input.value);
    };
    const pick = (choice: string) => {
      if (answered) return;
      answered = true;
      const right = typed ? isCorrect(q, choice) : choice === q.answer;
      form.classList.add(right ? "ok" : "ko");
      buttons.forEach((b, n) => {
        b.disabled = true;
        if (q.choices[n] === q.answer) b.classList.add("ok");
        else if (q.choices[n] === choice) b.classList.add("ko");
      });
      if (right) {
        feedback.replaceChildren(h("span", { class: "ok" }, "✓ Correct"));
        setTimeout(advance, 700);
      } else if (typed) {
        missed.push(q);
        feedback.replaceChildren(h("span", { class: "ko" }, "✗ It was ", value(q.answer)));
        submit.textContent = "Next ↵";
      } else {
        missed.push(q);
        const cont = h("button", { class: "primary" }, "Next ↵");
        cont.onclick = advance;
        feedback.replaceChildren(h("span", { class: "ko" }, "✗ It was ", value(q.answer)), cont);
        cont.focus();
      }
    };

    onKey = (e) => {
      if (typed) return; // the form handles Enter
      const n = q.choices.findIndex((_, k) => keyLabel(k) === e.key);
      if (!answered && n >= 0) pick(q.choices[n]!);
      else if (answered && e.key === "Enter" && document.activeElement?.tagName !== "BUTTON") advance();
    };
  };
  next();
  if (typed) input.focus();
}

/** One card as in browse: picture, the card's heading (id) as title, the other visible fields as a list. */
function cardView(deck: Deck, card: Record<string, string>) {
  const fields = Object.entries(card).filter(([k]) => k !== "id" && !isHidden(deck, k));
  const picture = fields.find(([k, v]) => ["svg", "image"].includes(fieldType(deck, k)) || isVisual(v));
  const rest = fields.filter((f) => f !== picture);
  const el = h(
    "article",
    { class: "card" },
    picture && value(picture[1]),
    h("h3", {}, card.id ?? ""),
    rest.length > 0 && h("dl", {}, ...rest.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    card.credit && h("small", { class: "muted" }, card.credit),
  );
  return { el, text: [card.id, ...rest.map(([, v]) => v)].join(" ").toLowerCase() };
}

/**
 * Every card of a deck, as a grid, or full screen one at a time (a swipeable carousel): picture first,
 * then the heading, the rest as a list. Field types (deck header "fields:") drive it: hidden
 * fields are left out, any field but svg/tags can sort, and category and tags fields get filter chips.
 */
function browse(deck: Deck) {
  const search = h("input", { type: "search", placeholder: "Filter…", autocomplete: "off" });
  search.setAttribute("aria-label", `Filter ${deck.title}`);
  const count = h("span", { class: "muted" });
  count.setAttribute("aria-live", "polite");

  const names = [...new Set(deck.cards.flatMap((c) => Object.keys(c)))].filter((f) => !isHidden(deck, f));
  const ofType = (t: string) => names.filter((f) => fieldType(deck, f) === t);

  const cards = deck.cards.map((card) => ({ card, ...cardView(deck, card) }));

  // chips: category fields (a card matches if its value is one of the checked ones) and
  // tags fields (a card matches if it surely has every checked tag; "cross?" is unsure)
  type Chips = { field: string; kind: "category" | "tags"; boxes: HTMLInputElement[] };
  const chipSets: Chips[] = [];
  const chipFieldsets = [...ofType("category"), ...ofType("tags")].map((field) => {
    const kind = fieldType(deck, field) as Chips["kind"];
    const counts = new Map<string, number>();
    if (kind === "category") for (const v of valuesInOrder(deck.cards, field)) counts.set(v, 0);
    for (const c of deck.cards) {
      const vs = kind === "category" ? (c[field] ? [c[field]] : []) : parseTags(c[field]).yes;
      for (const v of vs) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    // categories in deck order; tags by how common they are
    const entries = kind === "category" ? [...counts] : [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const boxes = entries.map(([v]) => h("input", { type: "checkbox", value: v }));
    chipSets.push({ field, kind, boxes });
    return h(
      "fieldset",
      { class: "tags" },
      h("legend", { class: "muted" }, fieldName(deck, field)),
      ...entries.map(([v, n], i) => h("label", { class: "chip" }, boxes[i]!, `${v} `, h("span", { class: "muted" }, String(n)))),
    );
  });
  const matches = (card: Record<string, string>) =>
    chipSets.every(({ field, kind, boxes }) => {
      const wanted = boxes.filter((b) => b.checked).map((b) => b.value);
      if (!wanted.length) return true;
      if (kind === "category") return wanted.includes(card[field] ?? "");
      const has = new Set(parseTags(card[field]).yes);
      return wanted.every((t) => has.has(t));
    });

  // sort: deck order, or any sortable field (periods by date, numbers numerically, categories in deck order)
  const sortFields = names.filter((f) => sortable(fieldType(deck, f)));
  // one row however many fields: the phone's own picker lists them
  const sort = h("select", {}, h("option", { value: "" }, "Deck order"), ...sortFields.map((f) => h("option", { value: f }, fieldName(deck, f))));
  const sortSet = sortFields.length > 0 && h("label", { class: "sort-row" }, h("span", { class: "muted" }, "Sort by"), h("span", { class: "select" }, sort));
  const sortField = () => sort.value;
  // the grid holds every card (filtered ones hidden); a card opens the full-screen carousel on it
  const grid = h("div", { class: "cards" });
  for (const c of cards) c.el.tabIndex = 0;
  let idx: number[] = [];
  const order = () => {
    const f = sortField();
    idx = f ? sortedBy(deck.cards, f, fieldType(deck, f)) : deck.cards.map((_, i) => i);
    grid.replaceChildren(...idx.map((i) => cards[i]!.el));
  };
  if (sortSet) sortSet.onchange = () => (order(), filter());
  order();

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

  // sort and chips live in a sheet, opened by a button showing how many are on
  const filterButton = (sortSet || chipFieldsets.length > 0) && h("button", { class: "icon-button" }, icon(FILTER_ICON, "back-icon"));
  const sheetTitle = h("h1", { id: "filters-title" }, "Sort and filter");
  const done = h("button", { class: "primary", value: "done" });
  const reset = h("button", { type: "button" }, "Reset");
  reset.onclick = () => {
    for (const { boxes } of chipSets) for (const b of boxes) b.checked = false;
    sort.value = "";
    order();
    filter();
  };
  // long groups fold to their first few options (checked ones stay visible), with "Show all N"
  const FOLD_OVER = 8;
  const FOLDED = 6;
  for (const fs of chipFieldsets) {
    const chips = [...fs.querySelectorAll<HTMLElement>(".chip")];
    if (chips.length <= FOLD_OVER) continue;
    chips.slice(FOLDED).forEach((c) => c.classList.add("extra"));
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
  // the title and the buttons stay put; the options scroll between them
  const sheet = h(
    "dialog",
    { class: "sheet filters" },
    sheetTitle,
    h("form", { method: "dialog" }, h("div", { class: "sheet-body" }, sortSet, ...chipFieldsets), h("div", { class: "row" }, reset, done)),
  );
  sheet.setAttribute("aria-labelledby", sheetTitle.id);
  sheet.setAttribute("closedby", "any");
  if (filterButton) filterButton.onclick = () => sheet.showModal();

  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const c of cards) {
      c.el.hidden = (!!q && !c.text.includes(q)) || !matches(c.card);
      if (!c.el.hidden) shown++;
    }
    count.textContent = shown < cards.length ? `${shown} / ${cards.length} cards` : `${cards.length} cards`;
    done.textContent = `Show ${shown} ${shown === 1 ? "card" : "cards"}`;
    if (filterButton) {
      const on = chipSets.reduce((n, { boxes }) => n + boxes.filter((b) => b.checked).length, sortField() ? 1 : 0);
      filterButton.replaceChildren(icon(FILTER_ICON, "back-icon"), on ? h("span", { class: "count-badge" }, String(on)) : "");
      filterButton.setAttribute("aria-label", on ? `Sort and filter, ${on} on` : "Sort and filter");
      reset.disabled = !on;
    }
  };
  search.oninput = filter;
  for (const fs of chipFieldsets) fs.onchange = filter;
  filter();

  show(
    topBar(deck.title, count),
    h("div", { class: "toolbar" }, search, filterButton),
    grid,
    sheet,
    dialog,
  );
  if (matchMedia("(pointer: fine)").matches) search.focus(); // not on phones: it would open the keyboard
}

/** Genealogy of a deck with a `tree:` header, as an indented tree (children in deck order). */
function familyTree(deck: Deck) {
  const { node, parent } = deck.tree!;
  // details: the deck's quizzed fields, besides the name and the parent (e.g. règne, royaume)
  const details = [...new Set(deck.quizzes.flatMap((q) => (q.kind === "which" ? [] : [q.ask, q.answer])))].filter(
    (f) => f !== node && f !== parent,
  );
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

function results(deck: Deck, quiz: Quiz, total: number, missed: Question[]) {
  onKey = null;
  const score = total - missed.length;
  const again = h("button", { class: "primary" }, "New round");
  again.onclick = () => play(deck, quiz, newRound(deck, quiz));
  const retry = h("button", {}, `Retry ${missed.length} missed`);
  retry.onclick = () => play(deck, quiz, newRound(deck, quiz, [...new Set(missed.map((m) => m.card))]));
  const done = h("button", {}, deck.title);
  done.onclick = back;

  show(
    h("h1", {}, `${score} / ${total} ${score === total ? "🎉" : ""}`),
    h("p", { class: "muted" }, `${deck.title} · ${label(deck, quiz)}${quiz.kind === "type" ? " · typed" : ""}`),
    h("div", { class: "row" }, again, missed.length > 0 && retry, done),
    missed.length > 0 && h("h2", { class: "missed-title" }, "Missed"),
    h("ul", { class: "missed" }, ...missed.map((m) => h("li", {}, quiz.kind !== "which" ? value(m.prompt) : `${m.prompt}:`, "→", value(m.answer)))),
  );
  again.focus();
}

// Offline and installable once built for hosting (scripts/build.ts defines __PWA__); not in bun dev.
declare const __PWA__: boolean | undefined;
if (typeof __PWA__ !== "undefined" && __PWA__ && "serviceWorker" in navigator) void navigator.serviceWorker.register("./sw.js");

void start();
