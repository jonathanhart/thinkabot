import { describe, expect, test } from "bun:test";
import { amount, countries, eventDate, reader } from "./extract";
import { compileTopic, type TopicFile } from "./topic";

// A made-up topic: a fictional travelling circus, the Copper Moths.
const FIXTURE: TopicFile = {
  name: "copper-moths",
  window: { from: 1999, to: 2016 },
  queries: [{ q: '"Copper Moths" circus', lang: "en", kind: "named" }],
  match: {
    named: "copper\\s?moths?",
    pattern: ["big top|tent", "acrobat|trapeze", "overnight|one night only"],
    patternMin: 2,
    relevant: "perform|show|circus",
    noise: "moth repellent|wool",
    subject: "troupe|circus",
    tags: { aerial: "trapeze|aerial", animals: "elephant|horse" },
    homeCountries: ["Portugal"],
  },
};
const topic = compileTopic(FIXTURE);
const { analyze, keep } = reader(topic);

describe("reader", () => {
  test("a named article", () => {
    const f = analyze("The Copper Moths circus performs in Paris on 4 December 2008, takings of €85 million, trapeze act");
    expect(f.primaryCountry).toBe("France");
    expect(f.eventDate).toBe("2008-12-04");
    expect(f.amount?.value).toBe(85_000_000);
    expect(f.confidence).toBe("named");
    expect(f.tags).toEqual(["aerial"]);
    expect(f.relevant).toBe(true);
  });

  test("pattern confidence needs patternMin pattern matches", () => {
    expect(analyze("An overnight show under a big top").confidence).toBe("pattern");
    expect(analyze("A show under a big top").confidence).toBe("weak");
  });

  test("noise is dropped unless relevant; subject news is kept", () => {
    const noise = "Copper moths ruin wool sweaters, says moth repellent maker";
    const subject = "The Copper Moths troupe announces a new season";
    expect(keep(noise, analyze(noise))).toBe(false);
    expect(keep(subject, analyze(subject))).toBe(true);
  });

  test("home countries lose to the event location", () => {
    expect(analyze("Portuguese troupe from Lisbon, Portugal, opens in Vaduz").primaryCountry).toBe("Liechtenstein");
  });
});

describe("extraction", () => {
  test("lowercase 'nice' is not the city", () => {
    expect(countries("a nice evening").all).toEqual([]);
  });

  test("amounts in several formats", () => {
    expect(amount("worth 3.5 million euros")?.value).toBe(3_500_000);
    expect(amount("un total de 2,5 millions d'euros")?.value).toBe(2_500_000);
    expect(amount("£23m in takings")?.value).toBe(23_000_000);
    expect(amount("US$1,200,000 raised")?.value).toBe(1_200_000);
    expect(amount("paid $40 for parking")).toBeNull();
  });

  test("dates in English, French, German and Japanese", () => {
    expect(eventDate("on March 5, 2004, in Tokyo", 1999, 2016)).toBe("2004-03-05");
    expect(eventDate("le 4 décembre 2008 à Paris", 1999, 2016)).toBe("2008-12-04");
    expect(eventDate("am 12. Februar 2009 in Wien", 1999, 2016)).toBe("2009-02-12");
    expect(eventDate("2004年3月5日", 1999, 2016)).toBe("2004-03-05");
    expect(eventDate("on 1 January 1990", 1999, 2016)).toBe("");
  });
});

describe("topic validation", () => {
  const bad = (patch: Partial<TopicFile>) => () => compileTopic({ ...FIXTURE, ...patch } as TopicFile);
  test("rejects a bad name, window, language and regex", () => {
    expect(bad({ name: "Has Spaces" })).toThrow(/name/);
    expect(bad({ window: { from: 2010, to: 2000 } })).toThrow(/window/);
    expect(bad({ queries: [{ q: "x", lang: "xx" as any, kind: "named" }] })).toThrow(/lang/);
    expect(bad({ match: { ...FIXTURE.match, named: "(" } })).toThrow(/match.named/);
  });
  test("a map section needs answers", () => {
    expect(bad({ map: { answers: [], reveal: { title: "x", paragraphs: [] } } })).toThrow(/answers/);
  });
});
