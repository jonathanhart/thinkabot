// A topic file holds everything about what thinkabot is looking for: the
// searches, the rules for reading results, and the puzzle map's text. The
// code knows nothing about any subject; point it at a different topic file
// and it researches something else.

export const LANGS = ["en", "fr", "de", "it", "es", "pt", "nl", "sv", "pl", "ru", "sr", "hr", "el", "tr", "ar", "ja", "zh", "ko"] as const;
export type Lang = (typeof LANGS)[number];

export interface Query {
  q: string;
  lang: Lang;
  // "named": searches for the subject by name. "pattern": searches for how it
  // happens, without the name; results need more checking.
  kind: "named" | "pattern";
}

export interface TopicFile {
  name: string;
  window: { from: number; to: number };
  queries: Query[];
  wikipedia?: [string, string][];
  match: {
    named: string;
    pattern?: string[];
    patternMin?: number;
    relevant: string;
    noise?: string;
    subject?: string;
    tags?: Record<string, string>;
    homeCountries?: string[];
  };
  map?: {
    title?: string;
    lede?: string;
    colors?: { old?: string; mid?: string; fresh?: string };
    answers: string[];
    giveaways?: string[];
    clues?: string[];
    excludeCountries?: string[];
    // Extra fields (a label, a source) are allowed and stay out of the page.
    knownEvents?: { country: string; year: number; weight?: number }[];
    knownEventWeight?: number;
    // A visible link to the page's source code. It shows before anyone guesses,
    // so it must not point anywhere that names the answer.
    source?: { href: string; text?: string; note?: string };
    // Link-preview settings. image is the full URL of the hosted og.png from map/shot.ts.
    share?: { url?: string; image?: string; description?: string };
    reveal: { title: string; paragraphs: string[]; link?: { text: string; href: string } };
  };
}

export interface Topic {
  name: string;
  window: { from: number; to: number };
  queries: Query[];
  wikipedia: [string, string][];
  match: {
    named: RegExp;
    pattern: RegExp[];
    patternMin: number;
    relevant: RegExp;
    noise: RegExp | null;
    subject: RegExp | null;
    tags: [RegExp, string][];
    homeCountries: Set<string>;
  };
  map: TopicFile["map"] | null;
}

class TopicError extends Error {}

function re(source: unknown, where: string): RegExp {
  if (typeof source !== "string" || !source) throw new TopicError(`${where} must be a non-empty regex string`);
  try {
    return new RegExp(source, "iu");
  } catch (e) {
    throw new TopicError(`${where} is not a valid regex: ${(e as Error).message}`);
  }
}

export function compileTopic(raw: TopicFile): Topic {
  if (!raw || typeof raw !== "object") throw new TopicError("topic must be a JSON object");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(raw.name ?? "")) throw new TopicError("name must be lowercase letters, digits and dashes (it names the out/ folder)");
  const { from, to } = raw.window ?? ({} as any);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) throw new TopicError("window needs whole-number years, from <= to");
  if (!Array.isArray(raw.queries) || !raw.queries.length) throw new TopicError("queries must be a non-empty list");
  raw.queries.forEach((q, i) => {
    if (!q?.q) throw new TopicError(`queries[${i}].q is missing`);
    if (!LANGS.includes(q.lang)) throw new TopicError(`queries[${i}].lang must be one of ${LANGS.join(", ")}`);
    if (q.kind !== "named" && q.kind !== "pattern") throw new TopicError(`queries[${i}].kind must be "named" or "pattern"`);
  });
  const m = raw.match ?? ({} as TopicFile["match"]);
  if (raw.map) {
    if (!raw.map.answers?.length) throw new TopicError("map.answers needs at least one accepted answer");
    if (!raw.map.reveal?.title) throw new TopicError("map.reveal.title is missing");
    const w = raw.map.knownEventWeight;
    if (w !== undefined && !(typeof w === "number" && w > 0)) throw new TopicError("map.knownEventWeight must be a positive number");
  }
  return {
    name: raw.name,
    window: { from, to },
    queries: raw.queries,
    wikipedia: raw.wikipedia ?? [],
    match: {
      named: re(m.named, "match.named"),
      pattern: (m.pattern ?? []).map((p, i) => re(p, `match.pattern[${i}]`)),
      patternMin: m.patternMin ?? 2,
      relevant: re(m.relevant, "match.relevant"),
      noise: m.noise ? re(m.noise, "match.noise") : null,
      subject: m.subject ? re(m.subject, "match.subject") : null,
      tags: Object.entries(m.tags ?? {}).map(([name, src]) => [re(src, `match.tags.${name}`), name]),
      homeCountries: new Set(m.homeCountries ?? []),
    },
    map: raw.map ?? null,
  };
}

export async function loadTopic(path: string): Promise<Topic> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw new TopicError(`no topic file at ${path}. Pass one with --topic <file> (see "Topic files" in the README).`);
  }
  let raw: TopicFile;
  try {
    raw = await file.json();
  } catch (e) {
    throw new TopicError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
  try {
    return compileTopic(raw);
  } catch (e) {
    throw new TopicError(`${path}: ${(e as Error).message}`);
  }
}

// The --topic flag, then THINKABOT_TOPIC, then topic.json in the current directory.
export const topicPath = (args: string[]) => {
  const i = args.indexOf("--topic");
  return (i >= 0 && args[i + 1]) || process.env.THINKABOT_TOPIC || "topic.json";
};
