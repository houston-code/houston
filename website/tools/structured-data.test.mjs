import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

// Google's rich-result checks reject a VideoObject `uploadDate` that is a bare date
// ("2026-11-30") or a datetime without a timezone, and Search Console flags the page.
// Every JSON-LD block on the site must parse, and every datetime-typed property in it
// must carry a full ISO 8601 datetime with a `Z` or `±hh:mm` offset.

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..", "public");

/** Every .html file under the published site. */
function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(path);
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

/** The parsed JSON-LD blocks of one page. */
function jsonLd(html) {
  const blocks = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) blocks.push(JSON.parse(m[1]));
  return blocks;
}

/** [key, value] for every property anywhere in a JSON-LD value. */
function properties(value) {
  if (Array.isArray(value)) return value.flatMap(properties);
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => [[k, v], ...properties(v)]);
  }
  return [];
}

// schema.org properties Google validates as DateTime (it accepts a bare Date for
// datePublished/dateModified, but warns; the video ones must be full datetimes).
const DATETIME_KEYS = new Set(["uploadDate", "datePublished", "dateModified", "expires"]);
const DATETIME_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const pages = htmlFiles(site)
  .map((path) => ({ name: relative(site, path), blocks: jsonLd(readFileSync(path, "utf8")) }))
  .filter((page) => page.blocks.length > 0);

describe("site structured data", () => {
  it("finds JSON-LD on the homepage", () => {
    expect(pages.map((p) => p.name)).toContain("index.html");
  });

  it("gives the homepage demo video a datetime uploadDate with a timezone", () => {
    const home = pages.find((p) => p.name === "index.html");
    const video = properties(home.blocks).find(
      ([k, v]) => k === "@type" && v === "VideoObject"
    );
    expect(video).toBeDefined();
    const uploads = properties(home.blocks).filter(([k]) => k === "uploadDate");
    expect(uploads.length).toBeGreaterThan(0);
    for (const [, v] of uploads) {
      expect(v).toMatch(DATETIME_WITH_ZONE);
      expect(Number.isNaN(Date.parse(v))).toBe(false);
    }
  });

  it.each(pages.map((p) => [p.name, p]))("%s: datetime properties carry a timezone", (_, page) => {
    for (const [k, v] of properties(page.blocks)) {
      if (!DATETIME_KEYS.has(k) || typeof v !== "string") continue;
      // A bare date is allowed for article dates; anything with a time needs a zone.
      if (k !== "uploadDate" && /^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
      expect(v, `${page.name} ${k}`).toMatch(DATETIME_WITH_ZONE);
      expect(Number.isNaN(Date.parse(v)), `${page.name} ${k}`).toBe(false);
    }
  });
});
