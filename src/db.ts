import { Database } from "bun:sqlite";
import type { Fields } from "./extract";

export interface Row {
  url: string;
  title: string;
  source: string;
  outletUrl: string;
  archiveUrl: string; // Wayback snapshot the text came from, if any
  published: string;
  origin: string; // e.g. "gnews:fr", "wiki:de", "brave"
  query: string;
  textSource: "headline" | "live" | "wayback";
  fields: Fields;
}

export function openDb(path: string) {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(`CREATE TABLE IF NOT EXISTS articles (
    url TEXT PRIMARY KEY, title TEXT, source TEXT, published TEXT, origin TEXT, query TEXT,
    text_source TEXT, countries TEXT, primary_country TEXT, event_date TEXT,
    amount_raw TEXT, amount_value REAL, currency TEXT, tags TEXT, confidence TEXT,
    relevant INTEGER, fetched_at TEXT, outlet_url TEXT, archive_url TEXT)`);
  // Finished query/year pairs and fetched URLs, so a stopped run resumes where it left off.
  db.run("CREATE TABLE IF NOT EXISTS done (key TEXT PRIMARY KEY, at TEXT)");
  return db;
}

export type Db = ReturnType<typeof openDb>;

export function save(db: Db, r: Row) {
  const f = r.fields;
  db.query(
    `INSERT OR REPLACE INTO articles (url, title, source, published, origin, query, text_source,
       countries, primary_country, event_date, amount_raw, amount_value, currency, tags,
       confidence, relevant, fetched_at, outlet_url, archive_url)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    r.url, r.title, r.source, r.published, r.origin, r.query, r.textSource,
    f.countries.join("; "), f.primaryCountry, f.eventDate,
    f.amount?.raw ?? "", f.amount?.value ?? null, f.amount?.currency ?? "",
    f.tags.join("; "), f.confidence, f.relevant ? 1 : 0, new Date().toISOString(),
    r.outletUrl, r.archiveUrl,
  );
}

export const isDone = (db: Db, key: string) => !!db.query("SELECT 1 FROM done WHERE key = ?").get(key);
export const markDone = (db: Db, key: string) =>
  db.query("INSERT OR REPLACE INTO done VALUES (?, ?)").run(key, new Date().toISOString());
export const has = (db: Db, url: string) => !!db.query("SELECT 1 FROM articles WHERE url = ?").get(url);
