// Build the hosted app into dist/: static files any HTTPS host can serve (GitHub Pages, …),
// installable and working offline. Decks are not included: the app reads them from GitHub.
//
//   bun run build      then   bun run preview   (http://localhost:4173)
import { Resvg } from "@resvg/resvg-js";
import { readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
await rm(dist, { recursive: true, force: true });

const fail = (what: string, logs: unknown[]) => {
  console.error(`${what} failed`, ...logs);
  process.exit(1);
};

// 1. the app: index.html with its script and stylesheet (hashed names)
const app = await Bun.build({
  entrypoints: [join(root, "web/index.html")],
  outdir: dist,
  minify: true,
  define: { __PWA__: "true" },
});
if (!app.success) fail("app build", app.logs);

// 2. icons: the outline of a flash card with a question mark, white on the dark theme's
//    background (home screens need a solid square), drawn in a 512 × 512 box; PNGs from it
const LOGO = {
  card: { x: 116, y: 60, width: 280, height: 392, rx: 56 },
  question: "M196 208a60 60 0 1 1 92 51c-21 13-32 26-32 52",
  dot: { cx: 256, cy: 380, r: 26 },
  stroke: 40,
};
const ICON_BACKGROUND = "#131f24";

/** The app icon as an SVG document; padding (of 512) keeps maskable icons' drawing in the safe zone. */
function logoSvg(padding = 0): string {
  const inset = padding + 56; // room around the card
  const k = (512 - 2 * inset) / 512;
  const { card, question, dot, stroke } = LOGO;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${padding ? 0 : 112}" fill="${ICON_BACKGROUND}"/>
  <g transform="translate(${inset} ${inset}) scale(${k})" fill="none" stroke="#fff" stroke-width="${stroke}" stroke-linecap="round">
    <rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="${card.rx}"/>
    <path d="${question}"/>
    <circle cx="${dot.cx}" cy="${dot.cy}" r="${dot.r}" fill="#fff" stroke="none"/>
  </g>
</svg>`;
}
const png = (svg: string, size: number) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
await Bun.write(join(dist, "icon.svg"), logoSvg(0));
await Bun.write(join(dist, "icon-192.png"), png(logoSvg(0), 192));
await Bun.write(join(dist, "icon-512.png"), png(logoSvg(0), 512));
await Bun.write(join(dist, "icon-maskable-512.png"), png(logoSvg(51), 512));

// 3. web app manifest (relative URLs: works at a domain root or under /repo/ on GitHub Pages)
await Bun.write(
  join(dist, "manifest.webmanifest"),
  JSON.stringify(
    {
      name: "Brain",
      short_name: "Brain",
      description: "Learn lists with quizzes",
      start_url: "./",
      scope: "./",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#ffffff",
      icons: [
        { src: "icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    null,
    2,
  ),
);

// 4. index.html: manifest, icons, and a Content Security Policy. Scripts and styles only from the
//    app itself, network only to the app and the GitHub API (the token can't be sent elsewhere),
//    pictures from anywhere (decks link posters), no plugins, no <base>, no form posts.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https:",
  "connect-src 'self' https://api.github.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const indexPath = join(dist, "index.html");
const html = await Bun.file(indexPath).text();
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail("CSP check", ["index.html has an inline script, which script-src 'self' would block"]);
if (!html.includes('<meta charset="utf-8" />')) fail("index.html", ["no <meta charset> to put the CSP after"]);
await Bun.write(
  indexPath,
  html
    // first thing in <head>: a CSP in a <meta> only covers what comes after it
    .replace('<meta charset="utf-8" />', `<meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace(
    "</head>",
    [
      `<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">`,
      `<meta name="theme-color" content="#131f24" media="(prefers-color-scheme: dark)">`,
      `<link rel="manifest" href="./manifest.webmanifest">`,
      `<link rel="icon" href="./icon.svg" type="image/svg+xml">`,
      `<link rel="apple-touch-icon" href="./icon-192.png">`,
      "</head>",
    ].join(""),
  ),
);

// 5. service worker: precaches every file above; its version changes with their content
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) => relative(dist, join(f.parentPath, f.name)).replaceAll("\\", "/"))
  .sort();
const hasher = new Bun.CryptoHasher("sha256");
for (const f of files) hasher.update(f).update(await Bun.file(join(dist, f)).bytes());
const version = hasher.digest("hex").slice(0, 12);
const worker = await Bun.build({
  entrypoints: [join(root, "web/sw.ts")],
  outdir: dist,
  naming: "sw.js",
  minify: true,
  define: { __VERSION__: JSON.stringify(version), __FILES__: JSON.stringify(["./", ...files.map((f) => `./${f}`)]) },
});
if (!worker.success) fail("service worker build", worker.logs);

console.log(`dist/ (version ${version}):`, [...files, "sw.js"].join(", "));
