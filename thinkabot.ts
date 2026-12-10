#!/usr/bin/env bun
// thinkabot: rebuilds a record of events from public news reporting.
//   bun thinkabot.ts run    --topic <file> [--fresh] [--sources wiki,gnews,brave] [--delay 4000] [--limit N]
//   bun thinkabot.ts export --topic <file>   -> out/<topic>/articles.{csv,json}, by_country_year.{csv,json}
//   bun thinkabot.ts stats  --topic <file>
// Everything about the subject lives in the topic file; see the README.
// Runs are resumable: stop with ctrl-c and run again to pick up where it left off.

import { join } from "node:path";
import { mkdirSync, rmSync } from "node:fs";
import { reader } from "./src/extract";
import { brave, fetchArticle, gnews, HttpError, wikiLinks, type Hit } from "./src/sources";
import { has, isDone, markDone, openDb, save, type Db } from "./src/db";
import { loadTopic, topicPath } from "./src/topic";

const args = Bun.argv.slice(2);
const cmd = args[0] ?? "help";
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const USAGE = `usage: bun thinkabot.ts run    --topic <file> [--fresh] [--sources wiki,gnews,brave] [--delay 4000] [--limit N]
       bun thinkabot.ts export --topic <file>
       bun thinkabot.ts stats  --topic <file>
       bun map/build.ts        --topic <file>`;

if (cmd === "think") {
  console.log(`
     .-----.
    | o   o |    beep.
    |   ^   |    thinking about
    |  ---  |    what these places
     '-----'     have in common...
     /|   |\\
`);
  process.exit(0);
}
if (!["run", "export", "stats"].includes(cmd)) {
  console.log(USAGE);
  process.exit(cmd === "help" ? 0 : 1);
}

const topic = await loadTopic(topicPath(args)).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
const { analyze, keep } = reader(topic);
const { from: FROM, to: TO } = topic.window;

const OUT = join(import.meta.dir, "out", topic.name);
mkdirSync(OUT, { recursive: true });
const DB_PATH = join(OUT, "thinkabot.sqlite");
// --fresh throws away earlier results and the resume log, for a clean rerun.
if (args.includes("--fresh")) for (const ext of ["", "-wal", "-shm"]) rmSync(DB_PATH + ext, { force: true });
const db = openDb(DB_PATH);

const DELAY = +flag("delay", "4000");
const LIMIT = +flag("limit", "0");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (msg: string) => console.log(`${stamp()} ${msg}`);
// Jittered pause between searches, so a long run doesn't tick like a metronome.
const pause = () => sleep(DELAY * (0.5 + Math.random()));

const BACKOFF_STEP_MS = 60_000;
const MAX_BACKOFF_MS = 30 * 60_000;

// Run one search until it succeeds. Rate limits and server errors wait and
// retry (1 min, 2 min, 3 min… up to 30, or whatever Retry-After asks for); anything
// else is logged and skipped. Never gives up on a rate limit, so a slow
// overnight run ends with every search done rather than quietly missing some.
async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  let wait = BACKOFF_STEP_MS;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof HttpError) || !e.retryable) {
        log(`${label}: ${(e as Error).message}, skipped`);
        return null;
      }
      const ms = Math.min(Math.max(wait, e.retryAfterMs), MAX_BACKOFF_MS);
      log(`${label}: ${e.message}, waiting ${Math.round(ms / 60_000)} min then retrying`);
      await sleep(ms);
      wait = Math.min(wait + BACKOFF_STEP_MS, MAX_BACKOFF_MS);
    }
  }
}

async function fetchAndSave(db: Db, url: string, meta: Partial<Hit>, origin: string, query: string) {
  if (has(db, url) || isDone(db, `url|${url}`)) return false;
  const art = await fetchArticle(url);
  markDone(db, `url|${url}`);
  if (!art) return false;
  const fields = analyze(`${meta.title ?? ""}\n${art.text}`);
  save(db, {
    url,
    title: meta.title || art.title || art.text.slice(0, 120),
    source: meta.source || new URL(url).hostname,
    outletUrl: meta.outletUrl || new URL(url).origin,
    archiveUrl: art.archiveUrl,
    published: art.published || meta.published || "",
    origin,
    query,
    textSource: art.via,
    fields,
  });
  return true;
}

async function runWiki() {
  if (!topic.wikipedia.length) return log("wiki: skipped (no wikipedia pages in the topic)");
  for (const [lang, page] of topic.wikipedia) {
    let links: string[] = [];
    try {
      links = await wikiLinks(lang, page);
    } catch (e) {
      log(`wiki ${lang}: failed (${(e as Error).message})`);
      continue;
    }
    log(`wiki ${lang}:${page} has ${links.length} source links`);
    let n = 0;
    for (const [i, url] of links.entries()) {
      if (LIMIT && i >= LIMIT) break;
      if (await fetchAndSave(db, url, {}, `wiki:${lang}`, page)) n++;
      if ((i + 1) % 10 === 0) log(`  wiki ${lang}: ${i + 1}/${links.length} links checked, ${n} saved`);
      await pause();
    }
    log(`wiki ${lang}: done, ${n} articles saved`);
  }
}

function* yearSlices() {
  for (let y = FROM; y <= TO; y++) yield { year: y, from: `${y}-01-01`, to: `${y + 1}-01-01` };
}

async function runGnews() {
  const jobs = topic.queries.flatMap((q) => [...yearSlices()].map((s) => ({ q, s })));
  const todo = LIMIT ? jobs.slice(0, LIMIT) : jobs;
  log(`gnews: ${todo.length} query×year searches (~${Math.round((todo.length * DELAY) / 60000)} min at ~${DELAY}ms apart, longer if rate-limited)`);
  for (const [i, { q, s }] of todo.entries()) {
    const key = `gnews|${q.lang}|${q.q}|${s.year}`;
    if (isDone(db, key)) continue;
    const label = `[gnews ${i + 1}/${todo.length}] ${q.lang} ${s.year} ${q.q}`;
    const hits = await withRetry(label, () => gnews(q.q, q.lang, s.from, s.to));
    if (hits) {
      let kept = 0;
      for (const h of hits) {
        const text = `${h.title}\n${h.snippet}`;
        const fields = analyze(text);
        if (!keep(text, fields)) continue;
        if (!has(db, h.url)) kept++;
        save(db, { ...h, archiveUrl: "", origin: `gnews:${q.lang}`, query: q.q, textSource: "headline", fields });
      }
      markDone(db, key);
      log(`${label}: ${hits.length} hits, ${kept} new`);
    }
    await pause();
  }
}

async function runBrave() {
  const key = process.env.BRAVE_API_KEY;
  if (!key) return log("brave: skipped (set BRAVE_API_KEY in .env to enable)");
  const jobs = topic.queries.filter((q) => q.lang === "en" || q.kind !== "pattern").flatMap((q) =>
    [...yearSlices()].map((s) => ({ q, s })),
  );
  const todo = LIMIT ? jobs.slice(0, LIMIT) : jobs;
  log(`brave: ${todo.length} query×year searches, each result page fetched`);
  for (const [i, { q, s }] of todo.entries()) {
    const k = `brave|${q.q}|${s.year}`;
    if (isDone(db, k)) continue;
    const label = `[brave ${i + 1}/${todo.length}] ${s.year} ${q.q}`;
    const hits = await withRetry(label, () => brave(q.q, s.from, `${s.year}-12-31`, key));
    if (hits) {
      let n = 0;
      for (const h of hits) if (await fetchAndSave(db, h.url, h, "brave", q.q)) n++;
      markDone(db, k);
      log(`${label}: ${hits.length} results, ${n} saved`);
    }
    await pause();
  }
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: Record<string, unknown>[]) =>
  rows.length ? [Object.keys(rows[0]!).join(","), ...rows.map((r) => Object.values(r).map(csvCell).join(","))].join("\n") + "\n" : "";

// For headline-only rows: a Google search for the exact headline on the
// outlet's own site, which is one click from the original article.
function findUrl(title: string, outletUrl: string) {
  let host = "";
  try {
    host = new URL(outletUrl).hostname.replace(/^www\./, "");
  } catch {}
  const q = host ? `"${title}" site:${host}` : `"${title}"`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

async function exportAll() {
  const rows = db
    .query(
      `SELECT confidence, primary_country AS country, COALESCE(NULLIF(event_date,''), published) AS date,
              amount_raw AS amount, tags, title,
              url AS article_url, COALESCE(archive_url,'') AS archive_url, COALESCE(outlet_url,'') AS outlet_url,
              source AS outlet, text_source,
              event_date, published, amount_value, currency, countries, origin
       FROM articles WHERE relevant = 1 OR confidence = 'named'
       ORDER BY confidence = 'named' DESC, country, date`,
    )
    .all() as Record<string, any>[];
  const articles = rows.map(({ outlet_url, ...r }) => ({
    ...Object.fromEntries(Object.entries(r).slice(0, 8)),
    find_url: r.text_source === "headline" ? findUrl(r.title, outlet_url) : "",
    outlet_url,
    ...Object.fromEntries(Object.entries(r).slice(8)),
  }));
  await Bun.write(join(OUT, "articles.csv"), toCsv(articles));

  // Same rows as JSON, typed: nulls instead of empty strings, lists as arrays,
  // the amount and the links as objects.
  const orNull = (v: unknown) => (v === "" || v == null ? null : v);
  const list = (v: string) => (v ? v.split("; ") : []);
  const json = {
    topic: topic.name,
    generated_at: new Date().toISOString(),
    window: topic.window,
    count: articles.length,
    note: "One record per article, not per event. Verify against the source before relying on any record.",
    articles: articles.map((a: Record<string, any>) => ({
      confidence: a.confidence,
      country: orNull(a.country),
      date: orNull(a.date),
      event_date: orNull(a.event_date),
      published: orNull(a.published),
      amount: a.amount ? { raw: a.amount, value: a.amount_value, currency: orNull(a.currency) } : null,
      tags: list(a.tags),
      title: a.title,
      urls: {
        article: a.article_url,
        archive: orNull(a.archive_url),
        find: orNull(a.find_url),
        outlet: orNull(a.outlet_url),
      },
      outlet: orNull(a.outlet),
      text_source: a.text_source,
      countries_mentioned: list(a.countries),
      origin: a.origin,
    })),
  };
  await Bun.write(join(OUT, "articles.json"), JSON.stringify(json, null, 2) + "\n");

  const byCountryYear = db
    .query(
      `SELECT primary_country AS country, substr(COALESCE(NULLIF(event_date,''), published), 1, 4) AS year,
              SUM(confidence = 'named') AS named_articles, SUM(confidence = 'pattern') AS pattern_articles,
              COUNT(*) AS all_articles, MAX(amount_value) AS max_amount_seen
       FROM articles WHERE (relevant = 1 OR confidence = 'named') AND primary_country != ''
       GROUP BY country, year ORDER BY country, year`,
    )
    .all() as Record<string, unknown>[];
  await Bun.write(join(OUT, "by_country_year.csv"), toCsv(byCountryYear));
  await Bun.write(join(OUT, "by_country_year.json"), JSON.stringify(byCountryYear, null, 2) + "\n");
  log(`wrote ${articles.length} articles and ${byCountryYear.length} country-year rows to out/${topic.name}/ (.csv and .json)`);
}

function stats() {
  const q = (sql: string) => db.query(sql).all();
  console.table(q("SELECT origin, text_source, confidence, COUNT(*) AS n FROM articles GROUP BY 1,2,3 ORDER BY n DESC"));
  console.table(q(`SELECT primary_country AS country, COUNT(*) AS n FROM articles WHERE confidence = 'named' AND primary_country != '' GROUP BY 1 ORDER BY n DESC`));
}

switch (cmd) {
  case "run": {
    const sources = flag("sources", "wiki,gnews,brave").split(",");
    log(`run: topic=${topic.name} sources=${sources.join(",")} years=${FROM}-${TO} delay=${DELAY}ms${LIMIT ? ` limit=${LIMIT}` : ""}`);
    if (sources.includes("wiki")) await runWiki();
    if (sources.includes("gnews")) await runGnews();
    if (sources.includes("brave")) await runBrave();
    await exportAll();
    break;
  }
  case "export":
    await exportAll();
    break;
  case "stats":
    stats();
    break;
}
