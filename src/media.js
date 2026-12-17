import { readFileSync } from "node:fs";
import { NUM_VERSES } from "@hebcal/leyning";

const offline = JSON.parse(readFileSync(new URL("../data/passages.json",import.meta.url)));

// Cache requests in flight too. Only server-selected URLs are fetched.
const cache = new Map();
async function cached(key, load) {
  if (cache.get(key)?.expires > Date.now()) return cache.get(key).promise;
  if (cache.size >= 512) cache.delete(cache.keys().next().value);
  const promise = load().catch(err => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { promise, expires: Date.now() + 12 * 3600000 });
  return promise;
}

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error("Upstream " + response.status);
  return response.json();
}

export const nameOf = ref => ref.book.replaceAll(" ", "_") + "." + ref.numbers.replaceAll(":", ".");

export function hebrewText(ref) {
  if (!ref) return "";
  const edition = offline[nameOf(ref)]?.find(v => v.actualLanguage === "he");
  return [edition?.text].flat(Infinity).join(" ");
}

export async function loadVersions(name) {
  const url = new URL("https://www.sefaria.org/api/v3/texts/" + name);
  url.searchParams.append("version", "hebrew|Tanach_with_Nikkud");
  url.searchParams.append("version", "german");
  url.searchParams.append("version", "english|The_Holy_Scriptures:_A_New_Translation_(JPS_1917)");
  url.searchParams.set("return_format", "text_only");
  url.searchParams.set("fill_in_missing_segments", "0");
  const data = await json(url);
  return data.versions.map(({ actualLanguage, text, versionTitle, license }) =>
    ({ actualLanguage, text, versionTitle, license }));
}

export async function passage(ref, lang) {
  const name = nameOf(ref);
  const copy = offline[name] || [];
  const ready = ["he",lang].every(code => copy.some(v => v.actualLanguage === code));
  const versions = ready ? copy : await cached(name, () => loadVersions(name)).catch(() => copy);
  const version = code => versions.find(v => v.actualLanguage === code);
  const he = version("he");
  const translation = lang !== "he" && version(lang);
  const texts = v => [v?.text].flat(Infinity).map(s => String(s || "").replace(/<[^>]*>/g, "").trim());
  const original = texts(he);
  const translated = texts(translation);
  if (!original[0] || original.length !== ref.count) throw new Error("Incomplete passage");
  const verses = original.map((text, i) => {
    const n = ref.first + i;
    const last = NUM_VERSES[ref.book]?.[ref.chapter];
    const number = n > last ? ref.lastChapter + ":" + (n - last) : String(n);
    return { number, text, translation: translated[i] || "" };
  });
  return {
    verses, url: "https://www.sefaria.org/" + name,
    credits: [he, translation].filter(Boolean).map(v => v.versionTitle + " · " + v.license)
  };
}

export function spotifyCover(id) {
  return cached("cover-" + id, async () => {
    const result = await json("https://open.spotify.com/oembed?url=https://open.spotify.com/track/" + id);
    if (!/^https:\/\/(?:i\.scdn\.co|[\w-]+\.spotifycdn\.com)\/image\/[\w-]+$/.test(result.thumbnail_url)) {
      throw new Error("No cover");
    }
    return result.thumbnail_url;
  });
}
