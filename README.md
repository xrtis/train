# 🧠 Brain

Learn lists (flags, dinosaurs, dates, dynasties…) through multiple-choice quizzes.
Every deck is a Markdown file in a GitHub repository (yours, private or not), possibly in sub-folders
(`history/dynasties/…`): home shows one folder at a time with a breadcrumb, and the filter searches
every folder. Progress is not tracked; each round is random.
Home lists the decks by folder; each deck page has "Explore" (browse the whole deck as a grid; a card
opens a full-screen swipeable carousel; family tree; timeline) and "Quiz", one card per quiz, opening a sheet with the round settings (remembered on the device). A sliders button (on the deck page and in Browse) picks the cards you're learning: groups from the deck's `category` and `tags` fields, in an order (deck order or by a field), then how many of them from which one, with −/+ buttons by 5 ("Cards 11–20"; all by default). Browse shows them and rounds ask them; it's kept per deck, and wrong choices come from those cards first.

```sh
bun install
bun dev          # → http://localhost:3000
bun test         # parser, quiz, sync tests
bun run build    # the hosted app → dist/ (installable, offline)
bun run preview  # → http://localhost:4173, serves dist/
```

## Decks from a GitHub repo; installable app

The app holds no decks: both `bun dev` and the built app read them from a GitHub repo, so the app
can be hosted publicly while the decks stay private. `bun run build` makes `dist/`: static files
for any HTTPS host.

- **Deck source** (the first screen, then Settings, top right of home): repository
  (`owner/name`), branch (empty: default), folder (empty: whole repo) and, for a private repo, a
  [fine-grained token](https://github.com/settings/personal-access-tokens/new) limited to that repo
  with **Contents: Read-only**. A public repo needs no token (GitHub then allows 60 requests an hour,
  plenty: a sync takes 2, plus one per changed file). Every `.md` file under the folder is a deck; `README.md` files are skipped.
- **Sync**: on start and with Sync now in Settings. One request lists the repo, then only changed files
  are downloaded (by content hash). Decks are kept on the device (IndexedDB), so it works offline;
  a deck that fails to parse is listed in Settings under "decks couldn't be read" and the others
  still load; a red dot on the settings button tells about it, or about a failed sync.
- **Offline**: a service worker (`web/sw.ts`) caches the app, and pictures from other sites once seen.
- **Security**: the token stays in the browser's storage. The built page's Content Security Policy
  only lets it talk to itself and `api.github.com`, and deck content is never parsed as HTML.
- **Publishing**: `.github/workflows/pages.yml` runs the tests, then publishes `dist/` to GitHub Pages. On a free plan, Pages needs a public repo; otherwise use
  any static host (Cloudflare Pages, Netlify…) with build command `bun run build`, output `dist`.

## Deck format (`<folders>/<id>.md`)

A deck is a Markdown file: a YAML header between `---` lines, then one `## heading` per card.
It reads well in any Markdown preview (GitHub, editors).

```md
---
title: Dinosaurs
questions:                   # one per quiz: show "from", answer with "to"
  - { from: [image], to: [name, period] }  # show the picture, pick its name (or its period: you choose)
  - { from: [name], to: [period], type: [select, input] }  # pick or type: you choose
  - { from: [has], to: [image] } # from a tags field: "Which one had horns?" -> pick the picture
tags:
  horns: had horns           # wording for a tag (default: "has <tag>")
fields:                      # field types (optional; default text)
  image: svg
  period: category
  has: tags
  credit: hidden
---

## Triceratops
period: Late Cretaceous
image: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">…</svg>
has: horns, frill

## Tyrannosaurus
period: Late Cretaceous
image: <svg …>…</svg>
has: feathers?
```

- **Cards**: a `## heading`, then `key: value` lines. The heading is unique in the deck; the header
  calls it by its `heading:` name (default `name`): `{ from: [nom], to: [règne] }`. Field names are
  free-form; each card needs the fields its deck's quizzes use. Any other fields are kept as notes.
- **Languages**: a field named by a language code (two letters, maybe a region: `fr`, `ko`, `pt-BR`;
  `heading: en` too) holds text in that language. The app shows it by the language's own name
  ("Français", "한국어"), marks it with that language (fonts, screen readers) and adds a speaker button
  to hear it, read by the device's own voices (none when the device has no voice for it). In rounds:
  on the prompt, and on the right answer after a miss (never on the choices).

  ```md
  heading: en
  questions:
    - { from: [en, fr, ko], to: [en, fr, ko], type: [select, input] }
  ---
  ## Thank you
  fr: Merci
  ko: 감사합니다
  ```
- **Header** (YAML; `#` starts a comment). `title:`, `type: deck` (optional, the default; `type: quiz` is
  a [quiz file](#quiz-format-type-quiz)), then at least one question:
  - `heading: <name>`: the card heading's name, in the header (`from: [nom]`) and in questions and
    labels ("Which nom?", "Nom → Règne"). Default `name`.
  - `icon: <emoji | <svg…> | https://…>`: the deck's tile on home. Default: its first picture, else
    its initial.
  - `questions:` list of quizzes, `{ from: [A], to: [B], type: select | input }` (or the same keys
    in block style, one per line). Each shows field A and asks for field B. `from` and `to` are
    always lists; with several fields the start sheet has From and To to choose them (the first is the
    default), and "Any": a random field per question. A field is never asked for itself, so the same
    list on both sides quizzes between any two of them:
    `{ from: [English, français, español], to: [English, français, español] }`.
    - `type: select` (default): pick the right value among 4.
    - `type: input`: type it. Case, spaces, punctuation and accents are ignored ("xray" = "X-ray"), and "&" reads as "and".
      Not for a picture answer.
    - `from` a `tags` field: ask "Which one has <tag>?" and pick, among 4 cards shown by field
      B, the one with that tag. Can't be `input`.
    - `type: [select, input]`: either, chosen on the start sheet (the first is the default).
  - `tags:` map of `<tag>: <wording>`: optional wording for a tag in questions.
  - `tree: { node: <name field>, parent: <parent field> }`: adds a "Family tree" view, linking each card to the card
    named in its parent field (e.g. `tree: { node: nom, parent: père }`). Parents that are not cards show as roots.
  - `timeline: { date: <field>, label: <field>, group: <field> }` (group optional): adds a "Timeline" view (fresque):
    one bar per card, one lane per group value (e.g. `timeline: { date: règne, label: nom, group: royaume }`). One row per
    card, by start date. Dates are a year (`800`) or a period (`768–814`, `-` also works);
    negative years are BC. Geological dates count back in millions of years, oldest first:
    `251.9–247 Ma` (decimals allowed); a field can't mix both. Every card must have one.
  - `fields:` map of `<name>: <type> [hidden]`: field types; undeclared fields are `text`.
    Values are checked when the deck loads, and browse uses types to sort and filter:
    - `text`: sorted alphabetically.
    - `number`: sorted numerically.
    - `period`: a year or `start–end`, sorted by date. Implied for the timeline date field.
    - `category`: a few repeated values (a kingdom, a geological period): filter chips in browse;
      sorted in the order values first appear in the deck.
    - `tags`: comma-separated tags (see below): filter chips; questions from it ask "Which one…?".
    - `svg`: an inline single-line `<svg …>…</svg>` picture.
    - `image`: an `https://` link to a picture (`.jpg`, `.png`, `.webp`…), e.g. a film poster.
    - `link`: an `https://` link to a page (e.g. its Wikipedia article): a button opening it in a new
      tab, on the full card (carousel, timeline) but not in the browse grid; never sorted or quizzed.
    - `hidden` (alone or after a type): not shown when browsing and can't be quizzed (e.g. an
      image id, a credit line).

    A `svg` or `image` field is the card's picture in browse and in the timeline popover.
  - A key can't appear twice (YAML would silently keep the last one): several questions go in one list.
- **Tags** (`has:`): comma-separated. A trailing `?` means "unsure": that card is never asked about
  the tag and never used as a wrong choice for it, so questions are never ambiguous.
- **Values** are shown as inline SVG (`<svg …>` on one line), picture links (`https://….jpg`),
  emoji (big), or text. Image files in the repo aren't read: pictures are inline SVG or links. SVG is
  displayed through `<img>`, so it can't run scripts.
- `credit:` (optional): attribution shown under a picture prompt.

## Quiz format (`type: quiz`)

A quiz file holds written questions instead of cards: each `## heading` is a question, its choices a
Markdown task list, `[x]` marking the right ones. It sits among the decks (same folders, same sync);
its page has one quiz, no Explore.

```md
---
title: World trivia
type: quiz
mode: [select, input]        # pick or type, chosen on the start sheet (the first is the default)
---

## What is the capital of Australia?
- [ ] Sydney
- [x] Canberra
- [ ] Melbourne

> Canberra was built as a compromise.

## Which of these are prime?
- [x] 2
- [ ] 9
- [x] 13

## Smallest first?
1. [ ] Ant
2. [x] Mouse
3. [ ] Horse
```

- **Header**: `title:`, `icon:` (optional, as for decks), `type: quiz`, and `mode:` `select` (default),
  `input`, or both as a list.
- **Choices**: `- [ ]` wrong, `- [x]` right; at least one of each. `- ` lists are shuffled every round,
  numbered ones (`1. [ ]`) keep their order ("All of the above", scales).
- **Several `[x]`**: picking, "Choose N", then Check: right only when exactly the right ones are
  picked. Typing: the other right ones are shown and you type the missing one (a random one each
  round).
- **Typed answers** are compared as for decks (case, accents, punctuation ignored). A picture can't be
  typed: a right choice that is one is an error with `mode: input`.
- `> …` (optional): an explanation, shown after a wrong answer.
- **Rounds**: questions shuffled, up to the round size; missed ones listed in results, with Retry.

## Layout

```
src/deck.ts   deck parser
src/quiz.ts   builds rounds (questions + choices), from cards or from a quiz file's questions
src/fields.ts   field types: validation, browse sort order
src/lang.ts   language fields ("fr", "ko"): which names are languages, their own names
src/folders.ts  deck folders: listing a folder, breadcrumb paths
src/tree.ts   family tree from a deck's tree: header
src/timeline.ts  date/period parsing and timeline layout (lanes, ticks)
src/server.ts Bun server (bun dev): the web app with hot reload
web/          client (vanilla TS, bundled by Bun); web/carousel.ts: the browse carousel
web/routes.ts screens as URLs (#/folder/deck/quiz/2): back/forward, reload and bookmarks work
web/github.ts decks from a GitHub repo: sync, offline copy (IndexedDB)
web/speak.ts  read aloud with the device's voices (Web Speech API)
web/sw.ts     service worker of the built app (offline)
scripts/build.ts   builds dist/ (app, manifest, icons, CSP, service worker)
scripts/preview.ts serves dist/ on localhost
```
