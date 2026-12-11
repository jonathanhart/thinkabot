# thinkabot

thinkabot rebuilds a record of events from public news reporting. You describe what you're looking for in a topic file. thinkabot searches news archives and Wikipedia's source lists year by year, in many languages, and reads every result for the country, date and money involved. It saves everything with links back to the originals, so each record can be checked.

It can also turn the results into a map puzzle that asks "What do these countries have in common?" The map lights up every country involved, and the answer is locked so that viewing the page's source doesn't give it away.

The code knows nothing about any subject. Everything specific lives in the topic file, and topic files and results stay on your machine. They're gitignored.

## Run

```sh
bun thinkabot.ts run    --topic topics/mine.json   # search, fetch, extract (resumable)
bun thinkabot.ts stats  --topic topics/mine.json   # what's been collected so far
bun thinkabot.ts export --topic topics/mine.json   # rewrite the CSV and JSON from the database
bun map/build.ts        --topic topics/mine.json   # build the puzzle map
bun map/shot.ts         --topic topics/mine.json   # take its link-preview picture
bun test
```

Run flags: `--sources wiki,gnews,brave` (default: all three), `--delay 4000` (average ms between searches, jittered), `--limit N` (cap for test runs), `--fresh` (throw away earlier results and start clean). Without `--topic`, thinkabot uses `$THINKABOT_TOPIC`, then `topic.json` in the current directory.

Each topic writes to its own folder, `out/<topic name>/`. Stop a run any time with ctrl-c: finished searches and fetched links are recorded, so the next run picks up where it left off.

Environment (put it in `.env`, which Bun loads automatically):

| Variable | Purpose |
|---|---|
| `SCRAPER_CONTACT` | An email or URL added to the user-agent, so site operators can reach you. Wikimedia asks for this. |
| `BRAVE_API_KEY` | Enables the Brave source (free tier at brave.com/search/api). |
| `HOST_GAP_MS` | Minimum gap between two requests to the same site (default 3000). |
| `THINKABOT_TOPIC` | Topic file to use when `--topic` isn't given. |

## Sources

| Source | What you get | Key |
|---|---|---|
| `wiki` | Full articles from the reference lists of the Wikipedia pages in your topic. Dead links fall back to the Wayback Machine. | none |
| `gnews` | Google News search, one query per year of the window, in each query's language. **Headline, outlet and date only**: the links are Google redirect tokens, so there's no article text. | none |
| `brave` | Brave Search results, with each page fetched in full. | `BRAVE_API_KEY` |

## Topic files

A topic file is JSON. It names the topic, sets the year window, lists the searches, and says how to read the results. Here's a made-up example about a fictional circus:

```json
{
  "name": "copper-moths",
  "window": { "from": 1999, "to": 2016 },
  "queries": [
    { "q": "\"Copper Moths\" circus", "lang": "en", "kind": "named" },
    { "q": "\"Copper Moths\" cirque", "lang": "fr", "kind": "named" },
    { "q": "travelling circus overnight big top", "lang": "en", "kind": "pattern" }
  ],
  "wikipedia": [["en", "Copper_Moths"]],
  "match": {
    "named": "copper\\s?moths?",
    "pattern": ["big top|tent", "acrobat|trapeze", "overnight|one night only"],
    "patternMin": 2,
    "relevant": "perform|show|circus",
    "noise": "moth repellent|wool",
    "subject": "troupe|circus",
    "tags": { "aerial": "trapeze|aerial", "animals": "elephant|horse" },
    "homeCountries": ["Portugal"]
  }
}
```

| Field | Meaning |
|---|---|
| `name` | Lowercase letters, digits and dashes. Names the `out/` folder. |
| `window` | First and last year to search. |
| `queries` | Searches. `lang` is one of en, fr, de, it, es, pt, nl, sv, pl, ru, sr, hr, el, tr, ar, ja, zh, ko. `kind` is `named` (searches by name) or `pattern` (searches by how it happens). |
| `wikipedia` | `[language, page title]` pairs whose reference lists are fetched in full. |
| `match.named` | Regex for naming the subject. A match makes a record `named`, the most trustworthy confidence level. |
| `match.pattern` | Regexes for the subject's typical traits. Matching at least `patternMin` of them (default 2) makes a record `pattern`; everything else is `weak`. |
| `match.relevant` | Regex for text that's about the kind of event you're tracking. Headlines must be relevant, carry a tag, or name the subject alongside `match.subject` to be kept. |
| `match.noise` | Regex for same-name noise (a film, a product). Dropped unless also relevant. |
| `match.subject` | Regex for text about the subject itself, used with `named` to keep headlines that don't match `relevant`. |
| `match.tags` | Named regexes. Each record lists the tags its text matches. |
| `match.homeCountries` | Countries that turn up in background copy (where the subject comes from). A record's country is the most-mentioned other country. |

All regexes are case-insensitive. Remember to double the backslashes in JSON.

## Output

Every output file is in `out/<topic name>/`:

- **`articles.csv` and `articles.json`:** one record per article.
  - `confidence`: `named`, `pattern` or `weak`.
  - `country`: the main country in the article.
  - `date`: the event date found in the text, or else the publication date.
  - `amount`: the largest money figure in the text.
  - `tags`: which of your topic's tags the text matches.
  - Links: `article_url`; `archive_url` (the Wayback snapshot, if the text came from one); `find_url` (for headline-only rows, a search for the exact headline on the outlet's site); `outlet_url`.
  - In the JSON, empty values are `null`, lists are arrays, and the amount and links are nested objects.
- **`by_country_year.csv` and `.json`:** record counts per country and year.
- **`thinkabot.sqlite`:** everything collected, plus the resume log.

## The puzzle map

Add a `map` section to the topic, then run `bun map/build.ts --topic …`. It writes `out/<topic name>/map.html`: one self-contained page, world map included.

```json
"map": {
  "title": "What do these countries have in common?",
  "lede": "Every lit country is a clue. The brighter it glows, the more happened there around the year in focus. The warmer it burns, the more recent it was.",
  "colors": { "old": "#6f9fb6", "mid": "#a17fe2", "fresh": "#ff58a6" },
  "answers": ["Copper Moths", "the copper moth circus"],
  "giveaways": ["circus", "acrobat", "trapeze"],
  "clues": [],
  "excludeCountries": ["Portugal"],
  "knownEvents": [{ "country": "France", "year": 2006, "label": "Lyon, opening night", "source": "festival archive" }],
  "knownEventWeight": 3,
  "share": { "url": "https://example.org/puzzle/", "image": "https://example.org/puzzle/og.png" },
  "source": { "href": "https://github.com/you/your-repo", "text": "Source code on GitHub", "note": "Open source, MIT." },
  "reveal": {
    "title": "The Copper Moths.",
    "paragraphs": ["Every lit country hosted the Copper Moths."],
    "link": { "text": "You win. Here's how it was made →", "href": "https://github.com/you/your-repo" }
  }
}
```

How the map works:

- **Colour** is the average year of a country's records, running from the `old` colour to `fresh`.
- **Brightness** weighs each record by its distance from a focus year (Gaussian, σ = 1.6 years: half weight at 2 years, almost none at 4). It's measured against the busiest any country gets anywhere on the timeline, so quiet years go nearly dark and busy ones blaze. Colours also lose saturation as they dim. The focus starts at the year of peak activity, dragging the timeline strip moves it smoothly, and the timeline bars dim and brighten with the same window. A link ending in `#2004` opens the map focused on 2004.
- **What counts:** only `named` records count. `knownEvents` adds events you know about from other sources, each counted as `knownEventWeight` records (default 1), so documented events can outweigh passing mentions. An event's own `weight` overrides that, for example a lower weight for an event that is only suspected. Extra fields on an event, such as `label` and `source`, are your own notes and never reach the page. `excludeCountries` (default: `match.homeCountries`) stays dark.

**Link previews:** every map carries link-preview tags (title, lede, a large image card). Run `bun map/shot.ts --topic …` to take the preview picture, a 1200×630 screenshot of the map in its share layout (open any map with `#share` to see it), saved as `out/<topic name>/og.png`. It needs Chrome or Chromium (set `CHROME` if it is somewhere unusual). Host the picture next to the page and set `share.url` and `share.image` to their full URLs.

**The answer is not in the page:**

- **It's encrypted.** The reveal is locked with AES-GCM, using a key stretched from the answer with PBKDF2 (600,000 rounds), one lock per accepted spelling. Only a right guess unlocks it.
- **Guesses are forgiving.** They're normalised to lowercase letters, with a leading "the" and a trailing "s" ignored.
- **The page gives nothing else away.** All comments are stripped, and the page data is only country, year and count. Viewing the source or the network tab shows map shapes, numbers and ciphertext.
- **The build refuses to leak.** It fails if any readable part of the page contains:
  - a `giveaways` regex,
  - a word from an `answers` entry,
  - or text matching `match.named`.

  Words in `clues` are deliberate hints and are allowed.
- **The limit:** someone can still script guesses, at about 40 ms each, so a short list of likely answers would fall quickly. Only an answer kept on a server is fully guess-proof.
- **`source` is shown before anyone guesses.** It puts a visible source-code link at the bottom of the page. Point it at the tool, never at anything that names the answer; the build scans it like the rest of the page.
- **Watch the address too.** Host the page somewhere whose URL doesn't name the answer.

## Built to run slowly

- **Polite by default.** Searches are about 4 seconds apart with random jitter, and no site gets more than one request every 3 seconds.
- **Never skips on a rate limit.** A "too many requests" or server error waits and retries the same search. The wait grows by a minute each time (1, 2, 3… up to 30 minutes), or follows the server's `Retry-After`. Other errors are logged and skipped.
- **Resumable.** A crash, ctrl-c or reboot loses nothing.

## Caveats

- **Articles are not events.** One event gets many articles, and one feature article covers many events. Group and check by hand before counting.
- **Background pieces report totals.** In a feature article, `amount` is often a running total, not a single event.
- **Search coverage before about 2005 is thin.** Google News has indexed little from those years. Wikipedia's source lists and Brave fill some of the gap; newspaper archives such as Factiva or LexisNexis fill more.
- **Extraction is regex, not reading.** Country is the most-mentioned place (not counting home countries), date is the first full date in the window, and currencies are not converted.

## Responsible use

News coverage often names people who were later acquitted, never charged, or misidentified. Treat every record as a lead to verify, not a finding. Check the original source before publishing a name, and follow your newsroom's standards on naming people. Respect each site's terms and robots rules, keep the default delays, and set `SCRAPER_CONTACT` so operators can reach you.

## Little extras

`bun thinkabot.ts think`, and on any puzzle map, type "lights".

## License

MIT. See [LICENSE](LICENSE).

The map geometry is [world-atlas](https://github.com/topojson/world-atlas) (ISC), derived from [Natural Earth](https://www.naturalearthdata.com/) (public domain).
