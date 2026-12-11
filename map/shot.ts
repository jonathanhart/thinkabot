#!/usr/bin/env bun
// Takes the share-preview picture for a built map: a 1200×630 screenshot of
// out/<topic>/map.html, the size link previews use.
//   bun map/shot.ts --topic <file>
// Needs Chrome or Chromium installed. Set CHROME to its path if it isn't in
// the usual place.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTopic, topicPath } from "../src/topic";

const ROOT = join(import.meta.dir, "..");
const CANDIDATES = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean) as string[];

const topic = await loadTopic(topicPath(Bun.argv.slice(2))).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
const page = join(ROOT, "out", topic.name, "map.html");
if (!(await Bun.file(page).exists())) {
  console.error(`no out/${topic.name}/map.html yet. Run \`bun map/build.ts --topic …\` first.`);
  process.exit(1);
}
let chrome = "";
for (const c of CANDIDATES) if (await Bun.file(c).exists()) { chrome = c; break; }
if (!chrome) {
  console.error("Chrome not found. Install it, or set CHROME to its path.");
  process.exit(1);
}

const out = join(ROOT, "out", topic.name, "og.png");
// A throwaway profile, so the screenshot never touches your own browser, and
// it is always removed afterwards.
const profile = await mkdtemp(join(tmpdir(), "thinkabot-shot-"));
try {
  const proc = Bun.spawn([
    chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
    `--user-data-dir=${profile}`, "--window-size=1200,630", "--force-device-scale-factor=1",
    // Time for the fonts and the map to draw before the picture is taken.
    "--virtual-time-budget=10000", `--screenshot=${out}`, `file://${page}#share`,
  ], { stdout: "ignore", stderr: "ignore" });
  const timer = setTimeout(() => proc.kill(), 60_000);
  const code = await proc.exited;
  clearTimeout(timer);
  if (code !== 0 || !(await Bun.file(out).exists())) throw new Error(`Chrome exited with ${code} and no screenshot`);
} finally {
  await rm(profile, { recursive: true, force: true });
}
console.log(`wrote out/${topic.name}/og.png (1200×630). Host it next to the page and set map.share.image to its full URL.`);
