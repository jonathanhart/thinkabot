// Field extraction from article text or headlines.
// Regex only, no model calls: fast, free and repeatable, but it guesses.
// Every row still needs a human look before it counts as an event.
// Nothing here is about any one subject; what to look for comes from the topic.

import type { Topic } from "./topic";

// Countries, with the cities and native spellings most likely to stand in
// for them in news copy.
const PLACE_TABLE: Record<string, string[]> = {
  France: ["France", "Paris", "Cannes", "Nice", "Saint-Tropez", "St Tropez", "Courchevel", "Biarritz", "Lyon", "Marseille", "Bordeaux", "Toulouse"],
  Switzerland: ["Switzerland", "Suisse", "Schweiz", "Svizzera", "Geneva", "Genève", "Genf", "Zurich", "Zürich", "Lausanne", "Lugano", "St. Moritz", "St Moritz", "Saint-Moritz", "Gstaad", "Basel", "Bern", "Berne", "Montreux", "Lucerne", "Luzern"],
  Monaco: ["Monaco", "Monte Carlo", "Monte-Carlo"],
  "United Kingdom": ["United Kingdom", "Britain", "England", "Scotland", "Wales", "London", "Londres", "Manchester", "Edinburgh"],
  Ireland: ["Ireland", "Dublin"],
  Germany: ["Germany", "Allemagne", "Deutschland", "Germania", "Munich", "München", "Berlin", "Frankfurt", "Düsseldorf", "Hamburg", "Stuttgart", "Cologne", "Köln"],
  Austria: ["Austria", "Autriche", "Österreich", "Vienna", "Vienne", "Wien", "Salzburg", "Graz", "Innsbruck"],
  Liechtenstein: ["Liechtenstein", "Vaduz"],
  Luxembourg: ["Luxembourg", "Luxemburg"],
  Belgium: ["Belgium", "Belgique", "Belgien", "Brussels", "Bruxelles", "Antwerp", "Anvers"],
  Netherlands: ["Netherlands", "Pays-Bas", "Niederlande", "Holland", "Amsterdam", "Rotterdam", "The Hague"],
  Italy: ["Italy", "Italie", "Italien", "Italia", "Rome", "Roma", "Milan", "Milano", "Venice", "Florence", "Naples", "Napoli"],
  Spain: ["Spain", "Espagne", "Spanien", "España", "Madrid", "Barcelona", "Marbella", "Seville", "Valencia"],
  Portugal: ["Portugal", "Lisbon", "Lisboa", "Porto"],
  Greece: ["Greece", "Grèce", "Griechenland", "Athens", "Athènes"],
  Cyprus: ["Cyprus", "Chypre", "Zypern", "Nicosia", "Limassol", "Larnaca"],
  Denmark: ["Denmark", "Danemark", "Dänemark", "Copenhagen"],
  Sweden: ["Sweden", "Suède", "Schweden", "Stockholm"],
  Norway: ["Norway", "Norvège", "Norwegen", "Oslo"],
  Finland: ["Finland", "Helsinki"],
  Poland: ["Poland", "Pologne", "Polen", "Warsaw", "Kraków", "Krakow"],
  "Czech Republic": ["Czech Republic", "Czechia", "Prague", "Prag"],
  Hungary: ["Hungary", "Budapest"],
  Andorra: ["Andorra", "Andorre"],
  Japan: ["Japan", "Japon", "Giappone", "Tokyo", "Tokio", "Ginza", "Osaka", "Kyoto", "日本", "東京"],
  China: ["China", "Beijing", "Shanghai"],
  "Hong Kong": ["Hong Kong"],
  Singapore: ["Singapore", "Singapour"],
  "South Korea": ["South Korea", "Seoul"],
  India: ["India", "Mumbai", "Delhi"],
  "United Arab Emirates": ["United Arab Emirates", "UAE", "Dubai", "Dubaï", "Abu Dhabi", "Emirates"],
  Qatar: ["Qatar", "Doha"],
  Bahrain: ["Bahrain", "Manama"],
  Kuwait: ["Kuwait"],
  "Saudi Arabia": ["Saudi Arabia", "Riyadh", "Jeddah"],
  Israel: ["Israel", "Tel Aviv", "Jerusalem"],
  Turkey: ["Turkey", "Türkiye", "Istanbul", "Ankara"],
  Egypt: ["Egypt", "Cairo"],
  "South Africa": ["South Africa", "Johannesburg", "Cape Town"],
  "United States": ["United States", "U.S.", "USA", "America", "New York", "Los Angeles", "Las Vegas", "Beverly Hills", "Miami", "Chicago", "San Francisco"],
  Canada: ["Canada", "Toronto", "Montreal", "Vancouver"],
  Mexico: ["Mexico", "Mexico City"],
  Brazil: ["Brazil", "Brasil", "São Paulo", "Rio de Janeiro"],
  Argentina: ["Argentina", "Buenos Aires"],
  Australia: ["Australia", "Sydney", "Melbourne"],
  Russia: ["Russia", "Moscow", "Saint Petersburg"],
  Ukraine: ["Ukraine", "Kyiv", "Kiev"],
  Serbia: ["Serbia", "Serbie", "Serbien", "Belgrade", "Beograd", "Srbija"],
  Montenegro: ["Montenegro", "Monténégro", "Podgorica", "Crna Gora"],
  "Bosnia and Herzegovina": ["Bosnia", "Bosnie", "Bosnien", "Sarajevo"],
  Croatia: ["Croatia", "Croatie", "Kroatien", "Zagreb"],
  Slovenia: ["Slovenia", "Ljubljana"],
  Romania: ["Romania", "Roumanie", "Bucharest"],
  Bulgaria: ["Bulgaria", "Sofia"],
  "North Macedonia": ["North Macedonia", "Macedonia", "Macédoine", "Skopje"],
  Albania: ["Albania", "Tirana"],
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Case-sensitive on purpose: "Nice" the city, not "nice" the adjective.
const PLACES: [RegExp, string][] = Object.entries(PLACE_TABLE).flatMap(([country, terms]) =>
  terms.map((t): [RegExp, string] => [new RegExp(`(?<!\\p{L})${esc(t)}(?!\\p{L})`, "gu"), country]),
);

// Every country mentioned, most-mentioned first. The primary country is the
// most-mentioned one that isn't a home country; home countries (where the
// subject comes from) show up in background copy and win only when nothing
// else is named.
export function countries(text: string, home: Set<string> = new Set()): { all: string[]; primary: string } {
  const counts = new Map<string, number>();
  for (const [re, country] of PLACES) {
    const n = text.match(re)?.length ?? 0;
    if (n) counts.set(country, (counts.get(country) ?? 0) + n);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const primary = ranked.find(([c]) => !home.has(c))?.[0] ?? ranked[0]?.[0] ?? "";
  return { all: ranked.map(([c]) => c), primary };
}

const MULT: [RegExp, number][] = [
  [/^(bn|billion|billions|milliards?|milliarden)$/i, 1e9],
  [/^(m|mn|mio\.?|million|millions|millionen|milioni|millones|miljoen)$/i, 1e6],
];
const MULT_WORDS = "bn|billion|billions|milliards?|Milliarden|mn|Mio\\.?|million|millions|Millionen|milioni|millones|miljoen";

const CUR: [RegExp, string][] = [
  [/^(€|eur|euros?|d'euros|dollari)$/i, "EUR"],
  [/^(£|gbp|pounds?|sterling)$/i, "GBP"],
  [/^(us\$|\$|usd|dollars?)$/i, "USD"],
  [/^(chf|francs?|swiss francs)$/i, "CHF"],
  [/^(¥|yen|円)$/i, "JPY"],
];

const NUM = "\\d{1,3}(?:[,.\\s]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?";
const AMOUNT_BEFORE = new RegExp(`(US\\$|€|£|\\$|¥|CHF|EUR|USD|GBP)\\s?(${NUM})(?:\\s?(${MULT_WORDS}|m)(?!\\p{L}))?`, "giu");
const AMOUNT_AFTER = new RegExp(`(${NUM})\\s?(${MULT_WORDS})?\\s(?:of\\s|d')?(euros?|EUR|Euro|dollars|USD|pounds|sterling|GBP|Swiss francs|francs|CHF|yen|dollari)(?!\\p{L})`, "giu");

function toNumber(raw: string, mult: string | undefined): number {
  const m = mult ? (MULT.find(([re]) => re.test(mult))?.[1] ?? 1) : 1;
  if (m > 1) return parseFloat(raw.replace(/\s/g, "").replace(",", ".")) * m;
  return parseFloat(raw.replace(/[,.\s](?=\d{3}(?:\D|$))/g, "").replace(",", "."));
}

const currency = (s: string) => CUR.find(([re]) => re.test(s.trim()))?.[1] ?? "";

export interface Amount { value: number; currency: string; raw: string }

// The largest money figure in the text, ignoring anything under 10,000.
// Currencies are not converted, so "largest" is only a rough cut.
export function amount(text: string): Amount | null {
  const found: Amount[] = [];
  for (const m of text.matchAll(AMOUNT_BEFORE)) {
    found.push({ value: toNumber(m[2]!, m[3]), currency: currency(m[1]!), raw: m[0].trim() });
  }
  for (const m of text.matchAll(AMOUNT_AFTER)) {
    found.push({ value: toNumber(m[1]!, m[2]), currency: currency(m[3]!), raw: m[0].trim() });
  }
  const real = found.filter((a) => Number.isFinite(a.value) && a.value >= 10_000);
  return real.sort((a, b) => b.value - a.value)[0] ?? null;
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12,
  januar: 1, februar: 2, märz: 3, juni: 6, juli: 7, oktober: 10, dezember: 12,
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, dicembre: 12,
  enero: 1, febrero: 2, abril: 4, mayo: 5, junio: 6, julio: 7, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
const MONTH_ALT = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DATE_DMY = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th|er)?\\.?\\s+(${MONTH_ALT})\\s+(\\d{4})`, "giu");
const DATE_MDY = new RegExp(`(?<!\\p{L})(${MONTH_ALT})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, "giu");
const DATE_JA = /(\d{4})年(\d{1,2})月(\d{1,2})日/g;

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// First full date in the text that falls inside the window.
export function eventDate(text: string, from: number, to: number): string {
  const hits: { at: number; date: string }[] = [];
  const push = (at: number, y: number, m: number | undefined, d: number) => {
    if (m && y >= from && y <= to && d >= 1 && d <= 31) hits.push({ at, date: iso(y, m, d) });
  };
  for (const m of text.matchAll(DATE_DMY)) push(m.index!, +m[3]!, MONTHS[m[2]!.toLowerCase()], +m[1]!);
  for (const m of text.matchAll(DATE_MDY)) push(m.index!, +m[3]!, MONTHS[m[1]!.toLowerCase()], +m[2]!);
  for (const m of text.matchAll(DATE_JA)) push(m.index!, +m[1]!, +m[2]!, +m[3]!);
  return hits.sort((a, b) => a.at - b.at)[0]?.date ?? "";
}

export type Confidence = "named" | "pattern" | "weak";

export interface Fields {
  countries: string[];
  primaryCountry: string;
  eventDate: string;
  amount: Amount | null;
  tags: string[];
  confidence: Confidence;
  relevant: boolean;
}

// Builds the reader for one topic: what counts as naming the subject, what
// counts as its pattern, and which hits are worth keeping at all.
export function reader(topic: Topic) {
  const m = topic.match;
  const { from, to } = topic.window;

  const confidence = (text: string): Confidence => {
    if (m.named.test(text)) return "named";
    return m.pattern.length && m.pattern.filter((re) => re.test(text)).length >= m.patternMin ? "pattern" : "weak";
  };

  const analyze = (text: string): Fields => {
    const c = countries(text, m.homeCountries);
    return {
      countries: c.all,
      primaryCountry: c.primary,
      eventDate: eventDate(text, from, to),
      amount: amount(text),
      tags: m.tags.filter(([re]) => re.test(text)).map(([, name]) => name),
      confidence: confidence(text),
      relevant: m.relevant.test(text),
    };
  };

  // Whether a hit is worth keeping: it must be relevant, carry a tag, or name
  // the subject in a sentence about the subject itself. Noise (a same-named
  // film, band or product) is dropped unless it is also relevant.
  const keep = (text: string, f: Fields): boolean => {
    if (m.noise?.test(text) && !f.relevant) return false;
    return f.relevant || f.tags.length > 0 || (f.confidence === "named" && (m.subject?.test(text) ?? true));
  };

  return { analyze, keep };
}
