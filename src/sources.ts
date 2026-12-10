import type { Lang } from "./topic";

// Google News edition per language: interface language, country, edition id.
const GNEWS_LOCALE: Record<Lang, { hl: string; gl: string; ceid: string }> = {
  en: { hl: "en-US", gl: "US", ceid: "US:en" },
  fr: { hl: "fr", gl: "FR", ceid: "FR:fr" },
  de: { hl: "de", gl: "DE", ceid: "DE:de" },
  it: { hl: "it", gl: "IT", ceid: "IT:it" },
  es: { hl: "es", gl: "ES", ceid: "ES:es" },
  pt: { hl: "pt-PT", gl: "PT", ceid: "PT:pt-150" },
  nl: { hl: "nl", gl: "NL", ceid: "NL:nl" },
  sv: { hl: "sv", gl: "SE", ceid: "SE:sv" },
  pl: { hl: "pl", gl: "PL", ceid: "PL:pl" },
  ru: { hl: "ru", gl: "RU", ceid: "RU:ru" },
  sr: { hl: "sr", gl: "RS", ceid: "RS:sr" },
  hr: { hl: "hr", gl: "HR", ceid: "HR:hr" },
  el: { hl: "el", gl: "GR", ceid: "GR:el" },
  tr: { hl: "tr", gl: "TR", ceid: "TR:tr" },
  ar: { hl: "ar", gl: "AE", ceid: "AE:ar" },
  ja: { hl: "ja", gl: "JP", ceid: "JP:ja" },
  zh: { hl: "zh-TW", gl: "TW", ceid: "TW:zh-Hant" },
  ko: { hl: "ko", gl: "KR", ceid: "KR:ko" },
};

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

export interface Hit {
  url: string;
  title: string;
  source: string;
  outletUrl: string; // the outlet's homepage
  published: string; // ISO date or ""
  snippet: string;
}

// A failed request the caller may want to retry later (429 and 5xx).
export class HttpError extends Error {
  constructor(
    public status: number,
    public retryAfterMs: number,
    where: string,
  ) {
    super(`${where} HTTP ${status}`);
  }
  get retryable() {
    return this.status === 429 || this.status >= 500;
  }
}

const retryAfter = (res: Response) => {
  const v = res.headers.get("retry-after");
  if (!v) return 0;
  const secs = Number(v);
  return Number.isFinite(secs) ? secs * 1000 : Math.max(0, Date.parse(v) - Date.now());
};

// At most one request per host every HOST_GAP_MS, however the callers interleave.
const HOST_GAP_MS = +(process.env.HOST_GAP_MS ?? 3000);
const lastHit = new Map<string, number>();
async function throttle(url: string) {
  const host = new URL(url).hostname;
  const wait = (lastHit.get(host) ?? 0) + HOST_GAP_MS - Date.now();
  lastHit.set(host, Date.now() + Math.max(0, wait));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

// Fetch a page and decode it in its declared charset. Lots of older news
// sites are ISO-8859-1, which UTF-8 decoding turns to mush.
export async function getText(url: string, timeoutMs = 20_000, userAgent = UA) {
  await throttle(url);
  const res = await fetch(url, {
    headers: { "User-Agent": userAgent, "Accept-Language": "en,fr;q=0.8,de;q=0.6,it;q=0.4" },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const buf = await res.arrayBuffer();
  const head = new TextDecoder("latin1").decode(buf.slice(0, 4000));
  const charset =
    res.headers.get("content-type")?.match(/charset=([\w-]+)/i)?.[1] ??
    head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    "utf-8";
  let text: string;
  try {
    text = new TextDecoder(charset).decode(buf);
  } catch {
    text = new TextDecoder("utf-8").decode(buf);
  }
  return { ok: res.ok, status: res.status, retryAfterMs: retryAfter(res), text, finalUrl: res.url };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export const decodeEntities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m);

export function htmlToText(html: string): string {
  const body = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html;
  return decodeEntities(
    body
      .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30_000);
}

const pageTitle = (html: string) =>
  decodeEntities(
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ??
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ??
      "",
  )
    .replace(/\s+/g, " ")
    .trim();

const metaPublished = (html: string) =>
  html.match(/(?:article:published_time|datePublished|pubdate)["']?\s*(?:content=|:)\s*["']([\d-]{10})/i)?.[1] ?? "";

// Google News RSS. Returns headline, outlet and date only: the article links
// are Google redirect tokens, so we don't fetch the article body.
export async function gnews(q: string, lang: Lang, from: string, to: string): Promise<Hit[]> {
  const loc = GNEWS_LOCALE[lang];
  const url =
    `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} after:${from} before:${to}`)}` +
    `&hl=${loc.hl}&gl=${loc.gl}&ceid=${loc.ceid}`;
  const { ok, status, retryAfterMs, text } = await getText(url);
  if (!ok) throw new HttpError(status, retryAfterMs, "gnews");
  return [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const tag = (t: string) => decodeEntities(item!.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] ?? "");
    const source = tag("source");
    const pub = tag("pubDate");
    return {
      url: tag("link"),
      title: tag("title").replace(new RegExp(`\\s-\\s${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), ""),
      source,
      outletUrl: item!.match(/<source url="([^"]+)"/)?.[1] ?? "",
      published: pub ? new Date(pub).toISOString().slice(0, 10) : "",
      snippet: htmlToText(tag("description")),
    };
  });
}

// Wikimedia's API rejects browser user-agents; it wants a tool to say what it is.
// Set SCRAPER_CONTACT (an email or URL) so site operators can reach you, as
// Wikimedia's user-agent policy asks.
const WIKI_UA = `thinkabot/0.1 (non-commercial research${process.env.SCRAPER_CONTACT ? `; ${process.env.SCRAPER_CONTACT}` : ""})`;

const SKIP_LINK = /wikipedia\.org|wikimedia|wikidata|worldcat|doi\.org|isbn|google\.com\/books|archive\.org\/details|\.pdf$/i;

// External reference links from a Wikipedia article.
export async function wikiLinks(lang: string, page: string): Promise<string[]> {
  const api = `https://${lang}.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&redirects=1&prop=externallinks&format=json`;
  const { text } = await getText(api, 20_000, WIKI_UA);
  const links: string[] = JSON.parse(text)?.parse?.externallinks ?? [];
  return [...new Set(links.map((l) => (l.startsWith("//") ? `https:${l}` : l)))].filter((l) => !SKIP_LINK.test(l));
}

// Brave Search API (free tier: https://brave.com/search/api/). Optional.
export async function brave(q: string, from: string, to: string, key: string): Promise<Hit[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=20&freshness=${from}to${to}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "X-Subscription-Token": key },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new HttpError(res.status, retryAfter(res), "brave");
  const data: any = await res.json();
  return (data?.web?.results ?? []).map((r: any) => ({
    url: r.url,
    title: htmlToText(r.title ?? ""),
    source: new URL(r.url).hostname,
    outletUrl: new URL(r.url).origin,
    published: r.page_age?.slice(0, 10) ?? "",
    snippet: htmlToText(r.description ?? ""),
  }));
}

// Live page first; if it's gone or empty, the closest Wayback snapshot.
export async function fetchArticle(
  url: string,
): Promise<{ text: string; title: string; published: string; via: "live" | "wayback"; archiveUrl: string } | null> {
  try {
    const r = await getText(url);
    const text = htmlToText(r.text);
    if (r.ok && text.length > 1500) return { text, title: pageTitle(r.text), published: metaPublished(r.text), via: "live", archiveUrl: "" };
  } catch {}
  try {
    const avail = await getText(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, 30_000);
    const snap = JSON.parse(avail.text)?.archived_snapshots?.closest;
    if (!snap?.available) return null;
    const r = await getText(snap.url.replace(/\/web\/(\d+)\//, "/web/$1id_/"), 45_000);
    const text = htmlToText(r.text);
    return r.ok && text.length > 500
      ? { text, title: pageTitle(r.text), published: metaPublished(r.text), via: "wayback", archiveUrl: snap.url.replace(/^http:/, "https:") }
      : null;
  } catch {
    return null;
  }
}
