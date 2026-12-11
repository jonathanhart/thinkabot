#!/usr/bin/env bun
// Builds out/<topic>/map.html: a "what do these countries have in common?"
// puzzle map from a topic's results.
//   bun map/build.ts --topic <file>
// Reads out/<topic>/articles.json (from `bun thinkabot.ts export`) and the
// topic's map settings, and inlines everything into one self-contained page,
// world map included. The answer never appears in the page: the reveal is
// encrypted with a key derived from the answer.

import { join } from "node:path";
import { loadTopic, topicPath } from "../src/topic";

const ROOT = join(import.meta.dir, "..");
const WORLD_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json";
const ITERATIONS = 600_000;
// Width (in years) of the brightness window around the focus year.
const SIGMA = 1.6;
const DEFAULTS = {
  title: "What do these countries have in common?",
  lede: "Every lit country is a clue. The brighter it glows, the more happened there around the year in focus. The warmer it burns, the more recent it was.",
  colors: { old: "#6f9fb6", mid: "#a17fe2", fresh: "#ff58a6" },
};

const topic = await loadTopic(topicPath(Bun.argv.slice(2))).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
const map = topic.map;
if (!map) {
  console.error(`topic "${topic.name}" has no "map" section; add one to build the puzzle (see the README).`);
  process.exit(1);
}
const OUT = join(ROOT, "out", topic.name);
const WINDOW: [number, number] = [topic.window.from, topic.window.to];
const exclude = new Set(map.excludeCountries ?? [...topic.match.homeCountries]);

type Event = { c: string; y: number; n: number };

const articlesFile = Bun.file(join(OUT, "articles.json"));
if (!(await articlesFile.exists())) {
  console.error(`no out/${topic.name}/articles.json yet. Run \`bun thinkabot.ts run --topic …\` first.`);
  process.exit(1);
}
const articles = (await articlesFile.json()).articles as any[];

// Count articles naming the subject, per country and year.
const merged = new Map<string, Event>();
const add = (c: string, y: number, n = 1) => {
  if (y < WINDOW[0] || y > WINDOW[1]) return;
  const k = `${c}|${y}`;
  const e = merged.get(k);
  if (e) e.n += n;
  else merged.set(k, { c, y, n });
};
let reportCount = 0;
const reportYears: number[] = [];
for (const a of articles) {
  if (a.confidence !== "named" || !a.country || exclude.has(a.country) || !a.date) continue;
  const y = +a.date.slice(0, 4);
  if (y < WINDOW[0] || y > WINDOW[1]) continue;
  add(a.country, y);
  reportCount++;
  reportYears.push(y);
}
const reportCountries = new Set([...merged.values()].map((e) => e.c));
// Events the topic knows about from other sources. Each counts as
// knownEventWeight reports (default 1), so documented events can outweigh
// passing mentions in the news.
const knownWeight = map.knownEventWeight ?? 1;
const known = (map.knownEvents ?? []).filter((k) => k.year >= WINDOW[0] && k.year <= WINDOW[1]);
// An event's own weight wins, e.g. a lower one for a less certain event.
for (const k of known) add(k.country, k.year, k.weight ?? knownWeight);
const data = { window: WINDOW, events: [...merged.values()].sort((a, b) => a.c.localeCompare(b.c) || a.y - b.y) };
if (!data.events.length) {
  console.error("nothing to map: no named articles with a country and a year in the window, and no known events.");
  process.exit(1);
}

const worldPath = join(ROOT, "out", "countries-50m.json");
if (!(await Bun.file(worldPath).exists())) {
  console.log("downloading world map (one time)…");
  const res = await fetch(WORLD_URL, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`world map download failed: HTTP ${res.status}`);
  await Bun.write(worldPath, await res.text());
}
const world = await Bun.file(worldPath).text();

// ---- The reveal: encrypted, keyed by the answer ---------------------------
// The page holds the reveal encrypted with AES-GCM under a key stretched from
// the answer with PBKDF2, once per accepted spelling. Spellings go through the
// same normalising as the page: lowercase, letters only, leading "the" and
// trailing "s" dropped.
const normalise = (t: string) =>
  t.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z]+/g, " ").trim().replace(/^the /, "").replace(/ /g, "").replace(/s$/, "");
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const knownOnly = [...new Set(known.map((k) => k.country))].filter((c) => !reportCountries.has(c));
const method =
  `How the map is built: ${reportCount} news reports naming the subject` +
  (reportYears.length ? ` (${Math.min(...reportYears)}–${Math.max(...reportYears)})` : "") +
  `, collected with thinkabot` +
  (known.length ? `, plus ${known.length} documented events${knownWeight !== 1 ? `, each counted as ${knownWeight} reports` : ""}${knownOnly.length ? ` (${knownOnly.join(", ")} appear only there)` : ""}` : "") +
  `. Colour is the average year of a country's reports. Brightness weighs each report by how close it is to the focus year: ` +
  `full weight in that year, about half at ${Math.round(SIGMA * 1.18)} years away, almost nothing at ${Math.round(SIGMA * 2.5)}, ` +
  `measured against the busiest moment on the whole timeline, so quiet years go nearly dark. ` +
  `Reports are not events: one event can get many stories, and many dates are when a story ran, not when the event happened.` +
  (exclude.size ? ` ${[...exclude].join(", ")} ${exclude.size === 1 ? "is" : "are"} left out on purpose.` : "");
const r = map.reveal;
const revealHtml = [
  `<h2>${escapeHtml(r.title)}</h2>`,
  ...r.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
  `<p class="method">${escapeHtml(method)}</p>`,
  r.link ? `<p class="win"><a href="${escapeHtml(r.link.href)}">${escapeHtml(r.link.text)}</a></p>` : "",
].join("\n");

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const salt = crypto.getRandomValues(new Uint8Array(16));
const blobs: { iv: string; ct: string }[] = [];
const spellings = new Set(map.answers.map(normalise).filter(Boolean));
for (const word of spellings) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(word), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(revealHtml)));
  blobs.push({ iv: b64(iv), ct: b64(ct) });
}
// Shuffle so the order of spellings isn't a hint.
blobs.sort(() => Math.random() - 0.5);
const lock = { salt: b64(salt), iter: ITERATIONS, blobs };

// ---- Page -----------------------------------------------------------------
const title = map.title ?? DEFAULTS.title;
const words = escapeHtml(title).split(" ");
const titleHtml = words.length > 2 ? `${words.slice(0, -2).join(" ")} <em>${words.slice(-2).join(" ")}</em>` : words.join(" ");
const colors = { ...DEFAULTS.colors, ...map.colors };
for (const [k, v] of Object.entries(colors)) {
  if (!/^#[0-9a-f]{3,8}$/i.test(v)) throw new Error(`map.colors.${k} must be a hex colour like #ff58a6`);
}

// A visible link to the page's source, for hosts that want it shown up front.
const src = map.source;
if (src && !/^https?:\/\//.test(src.href)) throw new Error("map.source.href must be an http(s) link");
const sourceHtml = src
  ? `  <footer class="source"><a href="${escapeHtml(src.href)}" rel="noopener">&lt;/&gt; ${escapeHtml(src.text ?? "Source code")} ↗</a>${src.note ? `<small>${escapeHtml(src.note)}</small>` : ""}</footer>`
  : "";

// Link-preview tags, so a shared link shows a picture, the question and the
// lede. Without map.share the page still gets a title and description.
const share = map.share;
for (const k of ["url", "image"] as const) {
  if (share?.[k] && !/^https?:\/\//.test(share[k]!)) throw new Error(`map.share.${k} must be a full http(s) URL`);
}
const shareDesc = escapeHtml(share?.description ?? map.lede ?? DEFAULTS.lede);
const shareTitle = escapeHtml(map.title ?? DEFAULTS.title);
const shareHtml = [
  `<meta name="description" content="${shareDesc}">`,
  `<meta property="og:type" content="website">`,
  `<meta property="og:title" content="${shareTitle}">`,
  `<meta property="og:description" content="${shareDesc}">`,
  share?.url ? `<meta property="og:url" content="${escapeHtml(share.url)}">` : "",
  share?.image ? `<meta property="og:image" content="${escapeHtml(share.image)}"><meta property="og:image:secure_url" content="${escapeHtml(share.image)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A dark world map with a handful of countries glowing">` : "",
  `<meta name="twitter:card" content="${share?.image ? "summary_large_image" : "summary"}">`,
  share?.image ? `<meta name="twitter:image" content="${escapeHtml(share.image)}">` : "",
].filter(Boolean).join("\n");

// "</" inside inline JSON would end the script tag early.
const inline = (s: string) => s.replace(/<\//g, "<\\/");
const template = await Bun.file(join(import.meta.dir, "template.html")).text();
// Comments in the template are for people reading this repo, not for the
// people solving the puzzle, so none of them ship.
const stripped = template
  .replace(/\/\*(?!__)[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*\n/gm, "")
  .replace("__TITLE__", escapeHtml(title))
  .replace("__TITLE_HTML__", titleHtml)
  .replace("__LEDE__", escapeHtml(map.lede ?? DEFAULTS.lede))
  .replace("__C_OLD__", colors.old)
  .replace("__C_MID__", colors.mid)
  .replace("__C_FRESH__", colors.fresh)
  .replace("__SOURCE__", sourceHtml)
  .replace("__SHARE__", shareHtml)
  .replace("/*__SIGMA__*/1.6", String(SIGMA));
const page = (lockJson: string, worldJson: string) => stripped
  .replace("/*__DATA__*/null", inline(JSON.stringify(data)))
  .replace("/*__WORLD__*/null", worldJson)
  .replace("/*__LOCK__*/null", lockJson);

// Refuse to build if anything readable gives the subject away: the topic's
// giveaway words, the words of each accepted answer, or text matching the
// topic's own name pattern. The world map and the encrypted blobs are left out
// of the scan: country names are the puzzle, and random base64 can spell anything.
const answerWords = map.answers.flatMap((a) => a.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
const giveaways = [...(map.giveaways ?? []), ...answerWords.map((w) => `\\b${w}`)];
// Words listed in map.clues are deliberate hints, so they are blanked before the scan.
let scan = page("null", "null");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, (ch) => `\\${ch}`);
for (const clue of map.clues ?? []) scan = scan.replace(new RegExp(`\\b${escapeRe(clue)}\\b`, "giu"), " ");
const hits = [
  ...giveaways.map((g) => scan.match(new RegExp(g, "iu"))),
  scan.match(topic.match.named),
].filter((m): m is RegExpMatchArray => !!m);
if (hits.length) {
  const m = hits[0]!;
  const at = m.index ?? 0;
  console.error(`giveaway "${m[0]}" in the page: …${scan.slice(Math.max(0, at - 60), at + 60)}…`);
  process.exit(1);
}

const html = page(JSON.stringify(lock), inline(world));
await Bun.write(join(OUT, "map.html"), html);
console.log(
  `wrote out/${topic.name}/map.html: ${reportCountries.size + knownOnly.length} countries, ${reportCount} reports, ` +
    `${known.length} known events, ${blobs.length} locked spellings, ${(html.length / 1024).toFixed(0)} KB, no giveaways`,
);
