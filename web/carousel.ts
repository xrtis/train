// One card at a time, swiped (touch, trackpad), tapped on its left or right half, or stepped with
// Previous/Next.
// Native horizontal scrolling with scroll snap does the moving, so swiping is the browser's own;
// the script only wires the buttons, the "12 / 65" position and a screen-reader status.
// Navigation stops at the ends (no looping); a position counter replaces per-slide dots, which
// don't scale to decks of 200 cards.

export interface Carousel {
  el: HTMLElement;
  /** Show these elements as slides, starting at slide `start`. */
  set(items: HTMLElement[], start?: number): void;
  /** Step to the previous (-1) or next (1) slide. */
  go(delta: number): void;
  /** The slide shown (or being scrolled to). */
  index(): number;
  track: HTMLElement;
}

const attrs = <E extends HTMLElement>(el: E, a: Record<string, string>): E => {
  for (const [k, v] of Object.entries(a)) el.setAttribute(k, v);
  return el;
};
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, a: Record<string, string> = {}, ...children: (Node | string)[]) => {
  const el = attrs(document.createElement(tag), a);
  el.append(...children);
  return el;
};

/** `before` and `after` go in the controls bar, around Previous / position / Next. */
export function carousel(label: string, itemName = "Card", before: Node[] = [], after: Node[] = []): Carousel {
  const prev = make("button", { type: "button", "aria-label": `Previous ${itemName.toLowerCase()}` }, "←");
  const next = make("button", { type: "button", "aria-label": `Next ${itemName.toLowerCase()}` }, "→");
  const position = make("span", { class: "carousel-position muted", "aria-hidden": "true" });
  const status = make("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
  const track = make("div", { class: "carousel-track", tabindex: "0", role: "group", "aria-label": `${label}: swipe or use the arrow keys` });
  const el = make(
    "section",
    { class: "carousel", "aria-roledescription": "carousel", "aria-label": label },
    make("div", { class: "carousel-controls" }, ...before, prev, position, next, ...after), // before the track in DOM order
    track,
    status,
  );

  let slides: HTMLElement[] = [];
  let shown = -1; // slide the position counter shows
  let settled = 0; // slide the last settled scroll rested on
  let pending: number | null = null; // slide a click is scrolling to

  /** Slide nearest the track's centre, along the inline axis only. */
  const current = () => {
    if (slides.length < 2) return 0;
    const step = slides[1]!.offsetLeft - slides[0]!.offsetLeft; // slides are all one track wide
    if (!step) return 0; // not laid out (hidden)
    return Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / step)));
  };
  const showPosition = (i: number) => {
    if (i === shown) return;
    shown = i;
    position.textContent = slides.length ? `${i + 1} / ${slides.length}` : "";
  };
  const scrollTo = (i: number) => {
    pending = i;
    showPosition(i); // the counter follows the decision, not the animation
    // smooth only when motion is welcome (CSS scroll-behavior on the track)
    track.scrollTo({ left: slides[i]!.offsetLeft - slides[0]!.offsetLeft });
  };
  const updateButtons = (i: number) => {
    const focused = document.activeElement;
    prev.disabled = i <= 0;
    next.disabled = i >= slides.length - 1;
    // a button that just got disabled would drop focus: hand it to the other one
    if (focused === prev && prev.disabled && !next.disabled) next.focus();
    if (focused === next && next.disabled && !prev.disabled) prev.focus();
  };
  const settle = () => {
    const i = current();
    // a settle at the old position while a click's scroll has yet to start belongs to an earlier scroll
    if (pending !== null && pending !== i) return;
    pending = null;
    showPosition(i);
    updateButtons(i);
    if (i !== settled) status.textContent = `${itemName} ${i + 1} of ${slides.length}`;
    settled = i;
  };

  // the learner taking over (swipe, drag, wheel) cancels a click's pending target
  for (const type of ["pointerdown", "wheel", "touchstart"]) track.addEventListener(type, () => (pending = null), { passive: true });

  let frame = 0;
  track.addEventListener("scroll", () => {
    if (pending !== null || frame) return; // a click already set the counter
    frame = requestAnimationFrame(() => {
      frame = 0;
      showPosition(current());
    });
  });
  if ("onscrollend" in window) track.addEventListener("scrollend", settle);
  else {
    let timer = 0;
    track.addEventListener("scroll", () => {
      clearTimeout(timer);
      timer = window.setTimeout(settle, 120);
    });
  }

  const go = (delta: number) => {
    if (!slides.length) return;
    const from = pending ?? current(); // rapid clicks build on the slide already on its way
    const to = Math.max(0, Math.min(slides.length - 1, from + delta));
    if (to !== from) scrollTo(to);
  };
  prev.onclick = () => go(-1);
  next.onclick = () => go(1);
  // tap (or click) the left half: previous, the right half: next. A swipe scrolls instead of
  // clicking, and a click that ends a text selection is left alone.
  track.addEventListener("click", (e) => {
    if (e.button !== 0 || getSelection()?.toString() || (e.target as Element).closest("a")) return; // a link opens its page
    const r = track.getBoundingClientRect();
    go(e.clientX < r.left + r.width / 2 ? -1 : 1);
  });

  const set = (items: HTMLElement[], start = 0) => {
    slides = items.map((item, i) =>
      make("div", { class: "slide", role: "group", "aria-roledescription": "slide", "aria-label": `${i + 1} of ${items.length}` }, item),
    );
    track.replaceChildren(...slides);
    start = Math.max(0, Math.min(slides.length - 1, start));
    // jump, don't glide (the track scrolls smoothly otherwise)
    track.scrollTo({ left: slides.length ? slides[start]!.offsetLeft - slides[0]!.offsetLeft : 0, behavior: "instant" });
    pending = null;
    shown = -1;
    settled = start;
    status.textContent = ""; // stay silent until the learner moves
    showPosition(start);
    updateButtons(start);
  };

  // the counter's slide: still right once the dialog holding the carousel has closed (no layout)
  return { el, set, go, index: () => pending ?? Math.max(0, shown), track };
}
