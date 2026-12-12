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

// 2. icon: a stack of two cards with a tick, drawn in SVG (no font needed), and PNGs from it
const ACCENT = "#58cc02"; // the app's green
const iconSvg = (padding: number) => {
  const s = 512 - 2 * padding; // maskable icons keep their drawing in the middle 80%
  const k = s / 512;
  const t = (x: number) => padding + x * k;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${padding ? 0 : 112}" fill="${ACCENT}"/>
  <rect x="${t(150)}" y="${t(96)}" width="${268 * k}" height="${300 * k}" rx="${36 * k}" fill="#fff" opacity=".45" transform="rotate(8 ${t(284)} ${t(246)})"/>
  <rect x="${t(104)}" y="${t(120)}" width="${268 * k}" height="${300 * k}" rx="${36 * k}" fill="#fff"/>
  <path d="M${t(170)} ${t(272)} l${58 * k} ${58 * k} l${108 * k} -${120 * k}" fill="none" stroke="${ACCENT}" stroke-width="${40 * k}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
};
const png = (svg: string, size: number) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
await Bun.write(join(dist, "icon.svg"), iconSvg(0));
await Bun.write(join(dist, "icon-192.png"), png(iconSvg(0), 192));
await Bun.write(join(dist, "icon-512.png"), png(iconSvg(0), 512));
await Bun.write(join(dist, "icon-maskable-512.png"), png(iconSvg(51), 512));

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
